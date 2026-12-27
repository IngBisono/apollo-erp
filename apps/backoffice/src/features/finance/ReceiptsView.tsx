import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, HandCoins, Plus, Undo2 } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { FinanceApi, FinanceReceipt } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { Applications } from "./Applications";
import { formatAmount, formatExchangeRate, subtractAmount } from "./finance-helpers";
import {
  FinanceDateRange,
  FinancePageFrame,
  StatementLink,
  useAgencyOptions,
  useFinanceBlocker,
} from "./finance-shared";
import { ReasonDialog } from "./ReasonDialog";
import { ReceiptForm } from "./ReceiptForm";
import { receiptBox, receiptState } from "./receipt-helpers";

const copy = es.finance.receipts;
const billing = es.finance.billing;
const NO_FILTERS = { status: "all", from: "", to: "", journal: "", page: 1 } as const;
/** Marks the reservation of a direct sale among the agencies of the customer filter. */
const HOLDER = "reservation:";

type Search = FinanceUrlSearch<"receipts">;
type SavedReceipt = Pick<FinanceReceipt, "id" | "number" | "amount" | "currency">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const customerOf = ({ customer }: FinanceReceipt) =>
  customer.type === "holder" ? billing.preview.direct(customer.name) : customer.name;

const columns: readonly DataTableColumn<FinanceReceipt>[] = [
  {
    key: "number",
    header: copy.columns.number,
    isRowHeader: true,
    render: (receipt) => (
      <Link to="/app/finanzas/cobros/$receiptId" params={{ receiptId: receipt.id }}>
        {receipt.number}
      </Link>
    ),
  },
  { key: "status", header: copy.columns.status, render: receiptState },
  {
    key: "date",
    header: copy.columns.date,
    render: (receipt) => formatCalendarDate(receipt.receipt_date),
  },
  { key: "customer", header: copy.columns.customer, render: customerOf },
  {
    key: "method",
    header: copy.columns.method,
    render: (receipt) => (
      <div className="place-name-cell">
        <span>{copy.methods[receipt.method]}</span>
        {receipt.reference && <span className="help">{receipt.reference}</span>}
      </div>
    ),
  },
  {
    key: "amount",
    header: copy.columns.amount,
    align: "right",
    className: "tabular-amount",
    render: (receipt) => formatAmount(receipt.amount, receipt.currency),
  },
  {
    key: "unapplied",
    header: copy.columns.unapplied,
    align: "right",
    className: "tabular-amount",
    render: (receipt) => formatAmount(receipt.unapplied_amount, receipt.currency),
  },
];

/** The branches of the filter, with the chosen one even when they could not be read. */
const branchNames = (branches: readonly { branch_id: string }[] = [], chosen = "") => [
  ...new Set([...(chosen ? [chosen] : []), ...branches.map(({ branch_id }) => branch_id)]),
];

export function ReceiptsView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & {
  csrfToken: string;
  search: Search;
  onSearchChange: (next: Search) => void;
}) {
  const queryClient = useQueryClient();
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [registering, setRegistering] = useState(false);
  const [saved, setSaved] = useState<SavedReceipt | null>(null);
  const canRegister = hasCapability(membership, "finance.treasury");
  useEffect(() => {
    if (saved) noticeRef.current?.focus();
  }, [saved]);
  const branchesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const filters = {
    from: search.from,
    to: search.to,
    agency_id: search.agency,
    reservation_id: search.reservation,
    branch_id: search.branch,
    method: search.method,
    unapplied: search.unapplied,
    currency: search.currency,
    status: search.status === "all" ? undefined : search.status,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const receiptsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipts", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listReceipts(membership, { ...filters, page: search.page }, signal),
    // Another person may have registered, applied or decided meanwhile.
    staleTime: 0,
  });
  const firstCustomer = receiptsQuery.data?.data[0]?.customer.name;
  const agencies = useAgencyOptions(membership, search.agency, { selectedName: firstCustomer });
  const change = (patch: Partial<Search>) => onSearchChange({ ...search, ...patch, page: 1 });
  const chosen = <T extends string>(value: string) => (value === "all" ? undefined : (value as T));

  return (
    <FinancePageFrame current="receipts" membership={membership} headingRef={headingRef}>
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{copy.branchNotice}</p>
      )}
      {saved && (
        <div ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {copy.savedNotice(saved.number, formatAmount(saved.amount, saved.currency))}{" "}
          <Link to="/app/finanzas/cobros/$receiptId" params={{ receiptId: saved.id }}>
            {copy.seeSaved}
          </Link>
        </div>
      )}
      {registering && canRegister && (
        <ReceiptForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          onSaved={(receipt) => {
            setRegistering(false);
            setSaved(receipt);
            refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setRegistering(false);
              // An unconfirmed attempt may have been registered.
              refresh();
              window.setTimeout(() => triggerRef.current?.focus(), 0);
            })
          }
        />
      )}
      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={FINANCE_STATUSES.receipts.map((value) => ({
          value,
          label: value === "all" ? es.finance.filters.all : copy.statuses[value],
        }))}
        extraSelects={[
          {
            key: "customer",
            label: copy.filters.customer,
            value: search.reservation ? HOLDER + search.reservation : (search.agency ?? "all"),
            options: [
              { value: "all", label: copy.filters.allCustomers },
              ...(search.reservation
                ? [
                    {
                      value: HOLDER + search.reservation,
                      label: firstCustomer
                        ? billing.preview.direct(firstCustomer)
                        : copy.filters.selectedHolder,
                    },
                  ]
                : []),
              ...agencies.options,
            ],
            onChange: (value) =>
              value.startsWith(HOLDER)
                ? undefined
                : change({ agency: chosen(value), reservation: undefined }),
          },
          {
            key: "unapplied",
            label: copy.filters.unapplied,
            value: search.unapplied ?? "all",
            options: [
              { value: "all", label: es.finance.filters.all },
              { value: "true", label: copy.filters.withUnapplied },
              { value: "false", label: copy.filters.withoutUnapplied },
            ],
            onChange: (value) => change({ unapplied: chosen(value) }),
          },
          // Whoever has a single branch only ever sees its own.
          ...(membership.scope.branch_id === null
            ? [
                {
                  key: "branch",
                  label: copy.filters.branch,
                  value: search.branch ?? "all",
                  options: [
                    { value: "all", label: copy.filters.allBranches },
                    ...branchNames(branchesQuery.data, search.branch).map((value) => ({
                      value,
                      label: value,
                    })),
                  ],
                  onChange: (value: string) => change({ branch: chosen(value) }),
                },
              ]
            : []),
          {
            key: "method",
            label: copy.filters.method,
            value: search.method ?? "all",
            options: [
              { value: "all", label: es.finance.filters.all },
              ...(["cash", "transfer", "terminal"] as const).map((value) => ({
                value,
                label: copy.methods[value],
              })),
            ],
            onChange: (value) => change({ method: chosen(value) }),
          },
          {
            key: "currency",
            label: billing.filters.currency,
            value: search.currency ?? "all",
            options: [
              { value: "all", label: billing.situations.all },
              { value: "DOP", label: billing.currencies.DOP },
              { value: "USD", label: billing.currencies.USD },
            ],
            onChange: (value) => change({ currency: chosen(value) }),
          },
        ]}
        extraActiveCount={Number(Boolean(search.from)) + Number(Boolean(search.to))}
        extraFields={<FinanceDateRange from={search.from} to={search.to} onChange={change} />}
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({ ...search, status: next.status as Search["status"], page: next.page })
        }
        onClearAll={() => onSearchChange(NO_FILTERS)}
      />
      {agencies.notice}
      <DataTable
        title={copy.tableTitle}
        icon={<HandCoins aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={receiptsQuery.data?.data ?? []}
        getRowKey={(receipt) => receipt.id}
        status={receiptsQuery.isPending ? "loading" : receiptsQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription}
        errorDescription={receiptsQuery.error?.message}
        onRetry={() => void receiptsQuery.refetch()}
        toolbarActions={
          canRegister ? (
            <Button
              ref={triggerRef}
              variant="primary"
              disabled={registering}
              onClick={() => {
                setSaved(null);
                setRegistering(true);
              }}
            >
              <Plus aria-hidden="true" />
              {copy.register}
            </Button>
          ) : undefined
        }
        pagination={
          receiptsQuery.data
            ? {
                page: receiptsQuery.data.page,
                hasMore: receiptsQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: receiptsQuery.isFetching,
              }
            : undefined
        }
      />
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </FinancePageFrame>
  );
}

export function ReceiptDetailView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  receiptId,
}: ViewProps & { csrfToken: string; receiptId: string }) {
  const queryClient = useQueryClient();
  const triggerRef = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [asking, setAsking] = useState(false);
  const [notice, setNotice] = useState("");
  const receiptQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt", receiptId),
    queryFn: ({ signal }) => financeApi.getReceipt(membership, receiptId, signal),
    // Another person may have decided or applied it meanwhile.
    staleTime: 0,
  });
  const receipt = receiptQuery.data;
  const missing =
    receiptQuery.error instanceof ApiRequestError && [404, 422].includes(receiptQuery.error.status);
  const money = (amount: string) => formatAmount(amount, receipt?.currency ?? "");
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  // The button that asked for it is gone, so the focus goes to what happened.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const reversal = receipt?.reversal;
  const canAsk =
    receipt?.status === "registered" && !reversal && hasCapability(membership, "finance.treasury");
  const applied = receipt ? subtractAmount(receipt.amount, receipt.unapplied_amount) : "0.00";

  return (
    <FinancePageFrame
      current="receipts"
      title={receipt ? copy.detailTitle(receipt.number) : copy.detailFallback}
      membership={membership}
      headingRef={headingRef}
    >
      <div className="actions">
        <Link to="/app/finanzas/cobros" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {notice && (
        <p ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {notice}
        </p>
      )}
      {receiptQuery.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !receipt ? (
        <StatePanel
          kind={missing ? "empty" : "error"}
          title={missing ? copy.missingTitle : es.finance.errors.read}
          description={missing ? copy.missingDescription : receiptQuery.error?.message}
          onRetry={() => void receiptQuery.refetch()}
        />
      ) : (
        <>
          <section className="editor" aria-label={copy.summary}>
            <dl className="context-details">
              <dt>{copy.columns.status}</dt>
              <dd>{receiptState(receipt)}</dd>
              <dt>{copy.columns.customer}</dt>
              <dd>{customerOf(receipt)}</dd>
              <dt>{copy.columns.date}</dt>
              <dd>{formatCalendarDate(receipt.receipt_date)}</dd>
              <dt>{copy.columns.method}</dt>
              <dd>{copy.methods[receipt.method]}</dd>
              <dt>{copy.box}</dt>
              <dd>{receiptBox(receipt)}</dd>
              <dt>{copy.reference}</dt>
              <dd>{receipt.reference ?? copy.noReference}</dd>
              <dt>{copy.registered}</dt>
              <dd>
                {formatCatalogActorLabel(receipt.registered_by_user_id, receipt.registered_by_name)}
                , {formatCatalogInstant(receipt.registered_at)}
              </dd>
              <dt>{es.finance.invoices.entry}</dt>
              <dd>
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: receipt.entry_id }}>
                  {receipt.number}
                </Link>
              </dd>
              {receipt.rate && (
                <>
                  <dt>{es.finance.entries.rate}</dt>
                  <dd>{es.finance.entries.rateOf(formatExchangeRate(receipt.rate))}</dd>
                </>
              )}
              <dt>{copy.columns.amount}</dt>
              <dd>
                <strong>{money(receipt.amount)}</strong>
              </dd>
              {receipt.status === "registered" && (
                <>
                  <dt>{copy.applied}</dt>
                  <dd>{money(applied)}</dd>
                  <dt>{copy.columns.unapplied}</dt>
                  <dd>
                    <strong>{money(receipt.unapplied_amount)}</strong>
                  </dd>
                </>
              )}
            </dl>
            <p>{receipt.status === "reversed" ? copy.reversedHelp : copy.unappliedHelp}</p>
            <p className="actions">
              <StatementLink customer={receipt.customer} currency={receipt.currency} />
              <Link
                to="/app/finanzas/cobros"
                search={{
                  ...NO_FILTERS,
                  agency: receipt.customer.agency_id ?? undefined,
                  reservation: receipt.customer.reservation_id ?? undefined,
                }}
              >
                {copy.sameCustomer}
              </Link>
            </p>
          </section>
          <Applications
            financeApi={financeApi}
            membership={membership}
            csrfToken={csrfToken}
            source={{ kind: "receipt", receipt }}
          />
          {(reversal || canAsk) && (
            <section className="editor" aria-label={copy.reversal.title}>
              <h2>{copy.reversal.title}</h2>
              {reversal ? (
                <>
                  {reversal.status === "pending" && (
                    <p>
                      {copy.reversal.pendingHelp}{" "}
                      <Link to="/app/finanzas/aprobaciones">{copy.reversal.seeApprovals}</Link>
                    </p>
                  )}
                  <dl className="context-details">
                    <dt>{es.finance.reason.label}</dt>
                    <dd>{reversal.reason}</dd>
                    <dt>{copy.reversal.requestedBy}</dt>
                    <dd>
                      {formatCatalogActorLabel(
                        reversal.requested_by_user_id,
                        reversal.requested_by_name,
                      )}
                      , {formatCatalogInstant(reversal.requested_at)}
                    </dd>
                    {reversal.decided_by_user_id !== null && reversal.decided_at !== null && (
                      <>
                        <dt>{copy.reversal.decidedBy}</dt>
                        <dd>
                          {formatCatalogActorLabel(
                            reversal.decided_by_user_id,
                            reversal.decided_by_name,
                          )}
                          , {formatCatalogInstant(reversal.decided_at)}
                        </dd>
                      </>
                    )}
                    {reversal.reversal_date && (
                      <>
                        <dt>{copy.reversal.date}</dt>
                        <dd>{formatCalendarDate(reversal.reversal_date)}</dd>
                      </>
                    )}
                    {reversal.entry_id && (
                      <>
                        <dt>{copy.reversal.entry}</dt>
                        <dd>
                          <Link
                            to="/app/finanzas/asientos/$entryId"
                            params={{ entryId: reversal.entry_id }}
                          >
                            {reversal.number}
                          </Link>
                        </dd>
                      </>
                    )}
                  </dl>
                </>
              ) : (
                <>
                  <p>{copy.reversal.hint}</p>
                  <div className="actions">
                    <Button
                      onClick={(event) => {
                        triggerRef.current = event.currentTarget;
                        setNotice("");
                        setAsking(true);
                      }}
                    >
                      <Undo2 aria-hidden="true" />
                      {copy.reversal.ask}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
          {asking && (
            <ReasonDialog
              title={copy.reversal.dialogTitle(receipt.number)}
              description={copy.reversal.description}
              submitLabel={copy.reversal.submit}
              missingMessage={copy.reversal.reasonMissing}
              conflictMessage={copy.reversal.conflict}
              run={(reason, operationId) =>
                financeApi.requestReceiptReversal(membership, csrfToken, receipt.id, {
                  operation_id: operationId,
                  expected_revision: receipt.revision,
                  reason,
                })
              }
              onDone={() => {
                setAsking(false);
                setNotice(copy.reversal.requested);
                refresh();
              }}
              onStale={refresh}
              onClose={() => {
                setAsking(false);
                window.setTimeout(() => {
                  const trigger = triggerRef.current;
                  (trigger?.isConnected ? trigger : headingRef?.current)?.focus();
                }, 0);
              }}
            >
              <dl className="context-details">
                <dt>{copy.columns.customer}</dt>
                <dd>{customerOf(receipt)}</dd>
                <dt>{copy.columns.amount}</dt>
                <dd>
                  <strong>{money(receipt.amount)}</strong>
                </dd>
                <dt>{copy.box}</dt>
                <dd>{receiptBox(receipt)}</dd>
              </dl>
              {applied !== "0.00" && <p>{copy.reversal.hintApplied(money(applied))}</p>}
            </ReasonDialog>
          )}
        </>
      )}
    </FinancePageFrame>
  );
}
