import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, CircleAlert, ReceiptText } from "lucide-react";
import { type RefObject, useState } from "react";
import type {
  FinanceApi,
  FinanceExcludedService,
  FinanceInvoice,
  FinanceInvoiceLine,
  FinanceInvoicePreview,
  FinanceInvoiceRequest,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import type { DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError, isRevisionConflictError } from "../../lib/server-errors";
import { describeQuantity, type InvoiceSelection } from "./billing-helpers";
import { formatAmount, formatExchangeRate, formatFortnight } from "./finance-helpers";
import { FinanceDateFilter, PagedTable, ReservationCode, useFinanceAction } from "./finance-shared";

const copy = es.finance.billing.preview;
const list = es.finance.billing.list;

type Draft = { selection: InvoiceSelection; date: string };
type Obstacle = FinanceInvoicePreview["obstacles"][number];
/** What the person saw when confirming, and nothing read later. */
type Attempt = {
  id: string;
  request: FinanceInvoiceRequest;
  customer: string;
  total: string;
};

/** Columns that a service shows in a preview and in an issued invoice. */
export function invoiceLineColumns(
  membership: Membership,
  currency: string,
): readonly DataTableColumn<FinanceInvoiceLine>[] {
  return [
    {
      key: "reservation",
      header: list.reservation,
      isRowHeader: true,
      render: (line) => (
        <div className="place-name-cell">
          <ReservationCode
            membership={membership}
            id={line.reservation_id}
            code={line.reservation_code}
          />
          <span className="help">{line.holder_name}</span>
          {line.agency_reference && (
            <span className="help">{list.reference(line.agency_reference)}</span>
          )}
        </div>
      ),
    },
    { key: "date", header: list.date, render: (line) => formatCalendarDate(line.service_date) },
    {
      key: "service",
      header: list.service,
      render: (line) => (
        <div className="place-name-cell">
          <span>{line.description}</span>
          <span className="help">{describeQuantity(line)}</span>
        </div>
      ),
    },
    { key: "tax", header: copy.tax, render: () => copy.exempt },
    {
      key: "amount",
      header: list.amount,
      align: "right",
      className: "tabular-amount",
      render: (line) => formatAmount(line.total_amount, currency),
    },
  ];
}

export function InvoicePreview({
  financeApi,
  membership,
  csrfToken,
  draft,
  headingRef,
  onDraftChange,
  onBack,
  onIssued,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  draft: Draft;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onDraftChange: (draft: Draft) => void;
  onBack: () => void;
  onIssued: (invoice: FinanceInvoice) => void;
}) {
  const { selection, date } = draft;
  const request: FinanceInvoiceRequest = { invoice_date: date, ...selection };
  const [rejectedTotal, setRejectedTotal] = useState("");
  const previewQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoice-preview", request),
    queryFn: ({ signal }) => financeApi.previewInvoice(membership, csrfToken, request, signal),
    placeholderData: keepPreviousData,
    staleTime: 0,
    gcTime: 0,
  });
  const preview = previewQuery.data;

  const issue = useFinanceAction<Attempt>({
    membership,
    headingRef,
    run: async (attempt, operationId) => {
      try {
        const invoice = await financeApi.issueInvoice(membership, csrfToken, {
          ...attempt.request,
          operation_id: operationId,
          expected_revision: 0,
          fingerprint: attempt.id,
        });
        onIssued(invoice);
      } catch (error) {
        if (isRevisionConflictError(error)) setRejectedTotal(attempt.total);
        throw error;
      }
    },
    conflictMessage: copy.conflict,
    successNotice: () => "",
  });

  const back = (
    <div className="actions">
      <Button disabled={issue.locked} onClick={onBack}>
        <ArrowLeft aria-hidden="true" />
        {copy.back}
      </Button>
    </div>
  );
  if (!preview || previewQuery.isError) {
    const status =
      previewQuery.error instanceof ApiRequestError ? previewQuery.error.status : undefined;
    return (
      <>
        {back}
        {issue.feedback}
        {previewQuery.isPending ? (
          <StatePanel kind="loading" title={copy.loading} />
        ) : (
          <StatePanel
            kind="error"
            title={copy.errorTitle}
            description={
              status === 422 ? copy.mixed : status === 404 ? copy.gone : previewQuery.error?.message
            }
            onRetry={() => void previewQuery.refetch()}
          />
        )}
      </>
    );
  }

  const updating = previewQuery.isFetching;
  const currency = preview.currency ?? "";
  const money = (amount: string) => formatAmount(amount, currency);
  const total = money(preview.total_amount);
  const customer =
    preview.customer?.type === "holder"
      ? copy.direct(preview.customer.name ?? "")
      : (preview.customer?.name ?? copy.noCustomer);
  const byFortnight = "agency_id" in selection ? selection : null;
  const noShowIds = byFortnight?.no_show_ids ?? [];
  const select = (next: InvoiceSelection) => onDraftChange({ ...draft, selection: next });

  function setNoShow(serviceId: string, included: boolean) {
    if (!byFortnight) return;
    const others = noShowIds.filter((id) => id !== serviceId);
    select({ ...byFortnight, no_show_ids: included ? [...others, serviceId] : others });
    // The button used moves to the other table.
    headingRef?.current?.focus();
  }

  const step = (obstacle: Obstacle) => {
    switch (obstacle) {
      case "rate_missing":
        return (
          <Link
            to="/app/finanzas"
            search={{ status: "all", from: date, to: date, journal: "", page: 1 }}
          >
            {copy.steps.rate_missing}
          </Link>
        );
      case "period_not_open":
        return <Link to="/app/finanzas/meses">{copy.steps.period_not_open}</Link>;
      case "customer_unavailable":
        return (
          <Link to="/app/catalogo" search={{ tab: "agencias" } as never}>
            {copy.steps.customer_unavailable}
          </Link>
        );
      case "service_not_billable": {
        const blocked = new Set(preview.excluded.map((service) => service.service_id));
        const left =
          "service_ids" in selection ? selection.service_ids.filter((id) => !blocked.has(id)) : [];
        return (
          left.length > 0 && (
            <Button disabled={updating} onClick={() => select({ service_ids: left })}>
              {copy.steps.dropBlocked}
            </Button>
          )
        );
      }
      default:
        return null;
    }
  };

  const lineColumns: readonly DataTableColumn<FinanceInvoiceLine>[] = [
    ...invoiceLineColumns(membership, currency),
    ...(noShowIds.length > 0
      ? [
          {
            key: "actions",
            header: es.finance.actions.column,
            align: "right" as const,
            render: (line: FinanceInvoiceLine) =>
              noShowIds.includes(line.service_id) && (
                <div className="catalog-row-actions">
                  <span className="badge badge-active">{copy.included}</span>
                  <Button
                    disabled={updating || issue.locked}
                    aria-label={copy.excludeOne(line.reservation_code, line.description)}
                    onClick={() => setNoShow(line.service_id, false)}
                  >
                    {copy.exclude}
                  </Button>
                </div>
              ),
          },
        ]
      : []),
  ];

  const excludedColumns: readonly DataTableColumn<FinanceExcludedService>[] = [
    {
      key: "reservation",
      header: list.reservation,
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
      header: list.date,
      render: (service) => formatCalendarDate(service.service_date),
    },
    { key: "service", header: list.service, render: (service) => service.description },
    {
      key: "amount",
      header: list.amount,
      align: "right",
      className: "tabular-amount",
      render: (service) =>
        service.amount !== null && service.currency
          ? formatAmount(service.amount, service.currency)
          : list.noAmount,
    },
    {
      key: "why",
      header: copy.why,
      render: (service) => es.finance.billing.reasons[service.reason],
    },
    {
      key: "actions",
      header: es.finance.actions.column,
      align: "right",
      render: (service) =>
        service.reason === "no_show" && (
          <Button
            disabled={updating || issue.locked}
            aria-label={copy.includeOne(service.reservation_code, service.description)}
            onClick={() => setNoShow(service.service_id, true)}
          >
            {copy.include}
          </Button>
        ),
    },
  ];

  const target = issue.target;
  return (
    <>
      {back}
      {issue.feedback}
      {rejectedTotal && !updating && preview.currency && rejectedTotal !== total && (
        <p className="status lab-notice">{copy.totalChanged(rejectedTotal, total)}</p>
      )}
      <p className="status lab-notice">{preview.notice}</p>
      {updating && <p role="status">{copy.updating}</p>}

      {preview.obstacles.length > 0 && (
        <section className="editor" aria-label={copy.obstaclesTitle}>
          <h2>{copy.obstaclesTitle}</h2>
          <ul className="finance-obstacles">
            {preview.obstacles.map((obstacle) => (
              <li key={obstacle}>
                <CircleAlert aria-hidden="true" />
                <span>{copy.obstacles[obstacle]}</span>
                {step(obstacle)}
              </li>
            ))}
          </ul>
          <p className="help">{copy.keeps}</p>
        </section>
      )}

      <section className="editor" aria-label={copy.summary}>
        <FinanceDateFilter
          label={copy.date}
          value={date}
          disabled={issue.locked}
          onChange={(next) => next && onDraftChange({ ...draft, date: next })}
        />
        <p className="help">{copy.dateHint}</p>
        <dl className="context-details">
          <dt>{copy.customer}</dt>
          <dd>{customer}</dd>
          {preview.due_date && (
            <>
              <dt>{copy.dueDate}</dt>
              <dd>{copy.dueOn(formatCalendarDate(preview.due_date))}</dd>
            </>
          )}
          <dt>{copy.fortnight}</dt>
          <dd>{byFortnight ? formatFortnight(byFortnight.fortnight_start) : copy.chosen}</dd>
          <dt>{copy.branch}</dt>
          <dd>{preview.branch_id ?? copy.severalBranches}</dd>
          <dt>{list.title}</dt>
          <dd>{es.finance.billing.services(preview.lines.length)}</dd>
          <dt>{copy.base}</dt>
          <dd>{money(preview.base_amount)}</dd>
          <dt>{copy.tax}</dt>
          <dd>
            {copy.exempt} ({money(preview.tax_amount)})
          </dd>
          <dt>{copy.total}</dt>
          <dd>
            <strong>{total}</strong>
          </dd>
          {preview.rate && (
            <>
              <dt>{copy.rate}</dt>
              <dd>{es.finance.entries.rateOf(formatExchangeRate(preview.rate))}</dd>
              <dt>{copy.pesos}</dt>
              <dd>{preview.total_pesos && formatAmount(preview.total_pesos, "DOP")}</dd>
            </>
          )}
        </dl>
        {preview.payment_term_missing && (
          <p className="status lab-notice">
            {copy.paymentTermMissingNotice}{" "}
            <Link to="/app/finanzas/por-cobrar/plazos">{copy.paymentTermMissingLink}</Link>
          </p>
        )}
        <div className="actions">
          <Button
            variant="primary"
            disabled={updating || issue.locked || !preview.fingerprint}
            onClick={(event) => {
              setRejectedTotal("");
              issue.request(
                { id: preview.fingerprint ?? "", request, customer, total },
                event.currentTarget,
              );
            }}
          >
            <ReceiptText aria-hidden="true" />
            {copy.issue}
          </Button>
        </div>
      </section>

      <PagedTable
        title={copy.lines}
        icon={<ReceiptText aria-hidden="true" />}
        caption={copy.linesCaption}
        columns={lineColumns}
        rows={preview.lines}
        getRowKey={(line) => line.service_id}
        status="ready"
        emptyTitle={copy.noLines}
      />
      {preview.excluded.length > 0 && (
        <PagedTable
          title={copy.excluded}
          icon={<CircleAlert aria-hidden="true" />}
          caption={copy.excludedCaption}
          columns={excludedColumns}
          rows={preview.excluded}
          getRowKey={(service) => service.service_id}
          status="ready"
          emptyTitle={copy.noLines}
        />
      )}

      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) issue.cancel();
          }}
          title={copy.confirmTitle}
          description={copy.confirm(
            target.customer,
            target.total,
            formatCalendarDate(target.request.invoice_date),
          )}
          confirmLabel={copy.issue}
          pending={issue.pending}
          onConfirm={issue.confirm}
        />
      )}
    </>
  );
}
