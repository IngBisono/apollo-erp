import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ListChecks, ReceiptText, Users } from "lucide-react";
import { type RefObject, useEffect, useId, useMemo, useState } from "react";
import type { FinanceApi, FinanceBillableService, FinanceInvoice } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { createPartiesApi, loadAgenciesDirectory } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import type { DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { useBusinessToday } from "../reservations/useBusinessToday";
import {
  type BillingGroup,
  customerKey,
  customerName,
  describeQuantity,
  groupServices,
  type InvoiceSelection,
  situationOf,
} from "./billing-helpers";
import {
  formatAmount,
  fortnightEnd,
  fortnightOf,
  nextFortnight,
  readPages,
  sumAmounts,
} from "./finance-helpers";
import { FinancePageFrame, PagedTable, ReservationCode } from "./finance-shared";
import { InvoicePreview } from "./InvoicePreview";

const copy = es.finance.billing;
/** As many as one invoice admits: 2000 services, 25 per page. */
const MAX_SERVICES = 2000;
const MAX_PAGES = MAX_SERVICES / 25;
const FORTNIGHTS_BACK = 24;

type Search = FinanceUrlSearch<"billing">;
type Work = {
  chosen: readonly FinanceBillableService[];
  /** The invoice being prepared, if any. */
  draft: { selection: InvoiceSelection; date: string } | null;
};
const NO_WORK: Work = { chosen: [], draft: null };

/**
 * Work kept while the person goes to open a month or approve a rate. It lives in the query cache, which belongs to
 * one membership and is cleared when the session ends.
 */
function useBillingWork(membership: Membership) {
  const queryClient = useQueryClient();
  const key = scopedQueryKey(membership, "billing-work");
  const { data } = useQuery<Work>({
    queryKey: key,
    queryFn: () => NO_WORK,
    initialData: NO_WORK,
    enabled: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });
  const update = (change: (work: Work) => Work) =>
    queryClient.setQueryData<Work>(key, (work = NO_WORK) => change(work));
  return [data, update] as const;
}

function fortnightOptions(today: string, selected: string) {
  let start = nextFortnight(fortnightOf(today), 1);
  const starts = [start];
  for (let index = 0; index <= FORTNIGHTS_BACK; index += 1) {
    start = nextFortnight(start, -1);
    starts.push(start);
  }
  if (!starts.includes(selected)) starts.push(selected);
  return starts
    .sort((one, other) => other.localeCompare(one))
    .map((value) => ({
      value,
      label: copy.shortFortnight(Number(value.slice(8)), formatCalendarDate(fortnightEnd(value))),
    }));
}

function IssuedInvoice({
  invoice,
  headingRef,
  onMore,
}: {
  invoice: FinanceInvoice;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onMore: () => void;
}) {
  useEffect(() => headingRef?.current?.focus(), [headingRef]);
  return (
    <section className="editor" aria-label={copy.issued.title}>
      <p role="status">
        {copy.issued.text(
          invoice.number,
          invoice.customer.name,
          formatAmount(invoice.total_amount, invoice.currency),
        )}{" "}
        {invoice.notice}
      </p>
      <div className="actions">
        <Link
          to="/app/finanzas/asientos/$entryId"
          params={{ entryId: invoice.entry_id }}
          className="button-link"
        >
          {copy.issued.entry}
        </Link>
        <Button variant="primary" onClick={onMore}>
          {copy.issued.more}
        </Button>
      </div>
    </section>
  );
}

export function BillingView({
  financeApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
  headingRef,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  search: Search;
  onSearchChange: (next: Search) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  // Unlike the other finance changes, a member of one branch may invoice its services.
  const canInvoice = hasCapability(membership, "finance.invoice");
  const queryClient = useQueryClient();
  const [today] = useBusinessToday();
  const [work, updateWork] = useBillingWork(membership);
  const [issued, setIssued] = useState<FinanceInvoice | null>(null);
  const [readCount, setReadCount] = useState(0);
  const hintId = useId();
  const partiesApi = useMemo(() => createPartiesApi(), []);

  const lastEnded = nextFortnight(fortnightOf(today), -1);
  const fortnight = search.from || lastEnded;
  const listing = !issued && !(canInvoice && work.draft);

  const servicesKey = scopedQueryKey(membership, "finance", "billable");
  const servicesQuery = useQuery({
    queryKey: [...servicesKey, fortnight, search.agency],
    enabled: listing,
    queryFn: async ({ signal }) => {
      let count = 0;
      setReadCount(0);
      const rows = await readPages(
        async (page) => {
          const result = await financeApi.listBillableServices(
            membership,
            {
              fortnight_start: fortnight,
              ...(search.agency === "direct"
                ? { customer: "direct" as const }
                : { agency_id: search.agency }),
              page,
            },
            signal,
          );
          count += result.data.length;
          setReadCount(count);
          return result;
        },
        undefined,
        MAX_PAGES,
      );
      // A service added meanwhile moves the pages and repeats a row.
      return [...new Map(rows.map((service) => [service.service_id, service])).values()];
    },
  });
  const agenciesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance-agencies"),
    enabled: listing,
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
  });

  const frame = { current: "billing", membership, headingRef } as const;
  if (issued) {
    return (
      <FinancePageFrame {...frame} title={copy.issued.title} subtitle={copy.issued.subtitle}>
        <IssuedInvoice
          headingRef={headingRef}
          invoice={issued}
          onMore={() => {
            setIssued(null);
            window.setTimeout(() => headingRef?.current?.focus(), 0);
          }}
        />
      </FinancePageFrame>
    );
  }
  if (canInvoice && work.draft) {
    return (
      <FinancePageFrame {...frame} title={copy.preview.title} subtitle={copy.preview.subtitle}>
        <InvoicePreview
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          draft={work.draft}
          headingRef={headingRef}
          onDraftChange={(draft) => updateWork((current) => ({ ...current, draft }))}
          onBack={() => {
            updateWork((current) => ({ ...current, draft: null }));
            window.setTimeout(() => headingRef?.current?.focus(), 0);
          }}
          onIssued={(invoice) => {
            updateWork(() => NO_WORK);
            // What was just invoiced must not show up again as pending, not even for a moment.
            queryClient.removeQueries({ queryKey: servicesKey });
            setIssued(invoice);
          }}
        />
      </FinancePageFrame>
    );
  }

  const read = servicesQuery.data ?? [];
  const branches = [
    ...new Set([...read.map((service) => service.branch_id), search.branch ?? null]),
  ]
    .filter((branch) => branch !== null)
    .sort();
  const services = read.filter(
    (service) =>
      (!search.branch || service.branch_id === search.branch) &&
      // A service without a price has no currency yet, so it shows under any of them.
      (!search.currency || [null, search.currency].includes(service.currency as "DOP" | null)),
  );
  const shown = services.filter(
    (service) => search.status === "all" || situationOf(service) === search.status,
  );
  const count = (situation: string) =>
    services.filter((service) => situationOf(service) === situation).length;

  const { chosen } = work;
  const chosenIds = new Set(chosen.map((service) => service.service_id));
  const fits = (service: FinanceBillableService, first = chosen[0]) =>
    service.reason === null &&
    (!first ||
      (customerKey(first) === customerKey(service) && first.currency === service.currency));
  const toggle = (service: FinanceBillableService) =>
    updateWork((current) => ({
      ...current,
      chosen: chosenIds.has(service.service_id)
        ? current.chosen.filter((item) => item.service_id !== service.service_id)
        : [...current.chosen, service],
    }));
  const full = chosen.length >= MAX_SERVICES;

  function prepare(selection: InvoiceSelection) {
    updateWork((current) => ({ ...current, draft: { selection, date: today } }));
    window.setTimeout(() => headingRef?.current?.focus(), 0);
  }

  function prepareGroup(group: BillingGroup) {
    const { agency_id } = group.services[0];
    prepare(
      agency_id
        ? {
            agency_id,
            currency: group.currency as "DOP" | "USD",
            fortnight_start: fortnight,
            ...(search.branch ? { branch_id: search.branch } : {}),
          }
        : { service_ids: group.ready.map((service) => service.service_id) },
    );
  }

  const groupColumns: readonly DataTableColumn<BillingGroup>[] = [
    {
      key: "customer",
      header: copy.groups.customer,
      isRowHeader: true,
      render: ({ services: [first] }) => (
        <div className="place-name-cell">
          <span>{customerName(first)}</span>
          {first.agency_id === null && (
            <span className="help">
              {copy.groups.direct} ·{" "}
              <ReservationCode
                membership={membership}
                id={first.reservation_id}
                code={first.reservation_code}
              />
            </span>
          )}
        </div>
      ),
    },
    {
      key: "ready",
      header: copy.groups.ready,
      render: ({ ready, currency }) =>
        ready.length > 0 && currency ? (
          <div className="place-name-cell">
            <strong>
              {formatAmount(sumAmounts(ready.map((service) => service.amount ?? "0.00")), currency)}
            </strong>
            <span className="help">{copy.services(ready.length)}</span>
          </div>
        ) : (
          copy.groups.none
        ),
    },
    {
      key: "noShow",
      header: copy.groups.noShow,
      render: ({ noShows }) => (noShows ? copy.services(noShows) : copy.groups.none),
    },
    {
      key: "blocked",
      header: copy.groups.blocked,
      render: ({ blocked, currency }) =>
        blocked ? (
          <div className="place-name-cell">
            <span>{copy.services(blocked)}</span>
            {!currency && <span className="help">{copy.groups.noCurrency}</span>}
          </div>
        ) : (
          copy.groups.none
        ),
    },
    {
      key: "actions",
      header: es.finance.actions.column,
      align: "right",
      render: (group) => {
        const [first] = group.services;
        const name = customerName(first);
        const { agency_id } = first;
        return (
          <div className="catalog-row-actions">
            {agency_id && search.agency !== agency_id && (
              <Button
                aria-label={copy.groups.seeServicesOf(name)}
                onClick={() => onSearchChange({ ...search, agency: agency_id, page: 1 })}
              >
                {copy.groups.seeServices}
              </Button>
            )}
            {canInvoice &&
              group.currency &&
              (group.ready.length > 0 || (agency_id !== null && group.noShows > 0)) && (
                <Button
                  variant="primary"
                  aria-label={copy.groups.prepareFor(
                    name,
                    copy.currencies[group.currency as "DOP" | "USD"],
                  )}
                  onClick={() => prepareGroup(group)}
                >
                  {copy.groups.prepare}
                </Button>
              )}
          </div>
        );
      },
    },
  ];

  const serviceColumns: readonly DataTableColumn<FinanceBillableService>[] = [
    ...(canInvoice
      ? [
          {
            key: "choose",
            header: copy.list.choose,
            render: (service: FinanceBillableService) =>
              service.reason === null ? (
                <span className="catalog-checkbox">
                  <input
                    type="checkbox"
                    aria-label={copy.list.chooseOne(
                      service.reservation_code,
                      formatCalendarDate(service.service_date),
                      service.description,
                    )}
                    aria-describedby={hintId}
                    checked={chosenIds.has(service.service_id)}
                    disabled={!chosenIds.has(service.service_id) && (full || !fits(service))}
                    onChange={() => toggle(service)}
                  />
                </span>
              ) : (
                copy.groups.none
              ),
          },
        ]
      : []),
    {
      key: "reservation",
      header: copy.list.reservation,
      isRowHeader: true,
      render: (service) => (
        <div className="place-name-cell">
          <ReservationCode
            membership={membership}
            id={service.reservation_id}
            code={service.reservation_code}
          />
          <span className="help">{service.holder_name}</span>
        </div>
      ),
    },
    {
      key: "date",
      header: copy.list.date,
      render: (service) => formatCalendarDate(service.service_date),
    },
    {
      key: "customer",
      header: copy.list.customer,
      render: (service) => (
        <div className="place-name-cell">
          <span>{service.agency_id ? customerName(service) : copy.groups.direct}</span>
          {service.agency_reference && (
            <span className="help">{copy.list.reference(service.agency_reference)}</span>
          )}
        </div>
      ),
    },
    {
      key: "service",
      header: copy.list.service,
      render: (service) => (
        <div className="place-name-cell">
          <span>{service.description}</span>
          <span className="help">{describeQuantity(service)}</span>
        </div>
      ),
    },
    {
      key: "amount",
      header: copy.list.amount,
      align: "right",
      className: "tabular-amount",
      render: (service) =>
        service.amount !== null && service.currency
          ? formatAmount(service.amount, service.currency)
          : copy.list.noAmount,
    },
    {
      key: "situation",
      header: copy.list.situation,
      render: (service) =>
        service.reason ? copy.reasons[service.reason] : service.no_show ? copy.noShow : copy.ready,
    },
  ];

  const status = servicesQuery.isPending ? "loading" : servicesQuery.isError ? "error" : "ready";
  const errorDescription =
    servicesQuery.error instanceof ApiRequestError || search.agency
      ? servicesQuery.error?.message
      : `${servicesQuery.error?.message} ${copy.tooMany}`;
  const table = {
    status,
    loadingTitle: readCount > 0 ? copy.loadingCount(readCount) : copy.loading,
    emptyTitle: read.length > 0 ? es.finance.filters.emptyTitle : copy.emptyTitle,
    errorDescription,
    onRetry: () => void servicesQuery.refetch(),
  } as const;
  const agencies = agenciesQuery.data?.agencies ?? [];
  const agencyKnown =
    !search.agency ||
    search.agency === "direct" ||
    agencies.some((agency) => agency.id === search.agency);

  return (
    <FinancePageFrame {...frame}>
      {!canInvoice && <p className="status lab-notice">{copy.readOnlyNotice}</p>}

      <FilterBar
        hideSearch
        statusLabel={copy.filters.situation}
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={FINANCE_STATUSES.billing.map((value) => ({
          value,
          label: copy.situations[value],
        }))}
        extraSelects={[
          {
            key: "fortnight",
            label: copy.filters.fortnight,
            value: fortnight,
            defaultValue: lastEnded,
            options: fortnightOptions(today, fortnight),
            onChange: (from) => onSearchChange({ ...search, from, page: 1 }),
          },
          {
            key: "customer",
            label: copy.filters.customer,
            value: search.agency ?? "all",
            options: [
              { value: "all", label: copy.filters.allCustomers },
              { value: "direct", label: copy.filters.direct },
              ...(agencyKnown
                ? []
                : [
                    {
                      value: search.agency ?? "",
                      label: read[0]?.agency_name ?? copy.filters.selectedAgency,
                    },
                  ]),
              ...agencies.map((agency) => ({
                value: agency.id,
                label: agency.name ?? es.catalog.rates.directoryUnavailableName,
              })),
            ],
            onChange: (agency) =>
              onSearchChange({
                ...search,
                agency: agency === "all" ? undefined : agency,
                page: 1,
              }),
          },
          {
            key: "currency",
            label: copy.filters.currency,
            value: search.currency ?? "all",
            options: [
              { value: "all", label: copy.situations.all },
              { value: "DOP", label: copy.currencies.DOP },
              { value: "USD", label: copy.currencies.USD },
            ],
            onChange: (currency) =>
              onSearchChange({
                ...search,
                currency: currency === "all" ? undefined : (currency as "DOP" | "USD"),
                page: 1,
              }),
          },
          ...(membership.scope.branch_id === null
            ? [
                {
                  key: "branch",
                  label: copy.filters.branch,
                  value: search.branch ?? "all",
                  options: [
                    { value: "all", label: copy.situations.all },
                    ...branches.map((branch) => ({ value: branch, label: branch })),
                  ],
                  onChange: (branch: string) =>
                    onSearchChange({
                      ...search,
                      branch: branch === "all" ? undefined : branch,
                      page: 1,
                    }),
                },
              ]
            : []),
        ]}
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({ ...search, status: next.status as Search["status"], page: next.page })
        }
        onClearAll={() => onSearchChange({ status: "all", from: "", to: "", journal: "", page: 1 })}
      />
      {agenciesQuery.isError && <p className="help">{copy.filters.agenciesError}</p>}

      {status === "ready" && services.length > 0 && (
        <section aria-label={copy.summaryLabel}>
          <dl className="context-details">
            {(["ready", "no_show", "blocked"] as const).map((situation) => (
              <div key={situation} className="finance-count">
                <dt>{copy.situations[situation]}</dt>
                <dd>{copy.services(count(situation))}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      {servicesQuery.isRefetching && <p role="status">{copy.updating}</p>}

      <PagedTable
        {...table}
        title={copy.groups.title}
        icon={<Users aria-hidden="true" />}
        caption={copy.groups.caption}
        columns={groupColumns}
        rows={groupServices(services)}
        getRowKey={(group) => group.key}
      />

      {canInvoice && (
        <section className="editor" aria-label={copy.selection.label}>
          {chosen.length === 0 ? (
            <p id={hintId}>{copy.selection.hint}</p>
          ) : (
            <>
              <p role="status">
                <strong>
                  {copy.selection.chosen(
                    chosen.length,
                    customerName(chosen[0]),
                    formatAmount(
                      sumAmounts(chosen.map((service) => service.amount ?? "0.00")),
                      chosen[0].currency ?? "",
                    ),
                  )}
                </strong>
              </p>
              <p id={hintId}>{full ? copy.selection.full : copy.selection.others}</p>
              <div className="actions">
                <Button
                  variant="primary"
                  onClick={() =>
                    prepare({ service_ids: chosen.map((service) => service.service_id) })
                  }
                >
                  <ReceiptText aria-hidden="true" />
                  {copy.selection.prepare}
                </Button>
                <Button onClick={() => updateWork((current) => ({ ...current, chosen: [] }))}>
                  {copy.selection.clear}
                </Button>
              </div>
            </>
          )}
        </section>
      )}

      <PagedTable
        {...table}
        title={copy.list.title}
        icon={<ListChecks aria-hidden="true" />}
        caption={copy.list.caption}
        columns={serviceColumns}
        rows={shown}
        getRowKey={(service) => service.service_id}
        page={search.page}
        onPageChange={(page) => onSearchChange({ ...search, page })}
        toolbar={(visible) => {
          // A no-show is only charged when a person decides it, one by one.
          const candidates = visible.filter(
            (service) => !service.no_show && !chosenIds.has(service.service_id),
          );
          const first = chosen[0] ?? candidates.find((service) => fits(service));
          const added = candidates
            .filter((service) => fits(service, first))
            .slice(0, MAX_SERVICES - chosen.length);
          return (
            canInvoice &&
            added.length > 0 && (
              <Button
                onClick={() =>
                  updateWork((current) => ({ ...current, chosen: [...current.chosen, ...added] }))
                }
              >
                {copy.list.choosePage}
              </Button>
            )
          );
        }}
      />
    </FinancePageFrame>
  );
}
