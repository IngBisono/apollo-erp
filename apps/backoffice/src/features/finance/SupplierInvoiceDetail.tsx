import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { useApprovalDecision } from "./approval-decision";
import { formatAmount, formatExchangeRate } from "./finance-helpers";
import { PagedTable } from "./finance-shared";
import { ReasonDialog } from "./ReasonDialog";
import { RequestDetails } from "./RequestDetails";
import {
  difference,
  invoiceStatus,
  SupplierFrame,
  type SupplierProps,
  serviceCell,
} from "./supplier-shared";
import { useDetailAction } from "./treasury-shared";

const copy = es.finance.suppliers;

export function SupplierInvoiceDetail({
  invoiceId,
  ...props
}: SupplierProps & { invoiceId: string; userId: number }) {
  const { financeApi, membership, headingRef, csrfToken } = props;
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-invoice", invoiceId),
    queryFn: ({ signal }) => financeApi.getSupplierInvoice(membership, invoiceId, signal),
  });
  const action = useDetailAction<"void">(membership, headingRef);
  const decision = useApprovalDecision({ ...props, conflictMessage: copy.decisionConflict });
  const invoice = query.data;
  const missing = query.error instanceof ApiRequestError && [404, 422].includes(query.error.status);
  if (!invoice || query.isError)
    return (
      <SupplierFrame {...props} section="supplierInvoices" title={copy.detail}>
        <StatePanel
          kind={query.isPending ? "loading" : missing ? "empty" : "error"}
          title={
            query.isPending ? copy.loading : missing ? copy.missingInvoice : es.finance.errors.read
          }
          onRetry={() => void query.refetch()}
        />
      </SupplierFrame>
    );
  const { currency, approval, obstacles } = invoice;
  const title = `${invoice.supplier.name} · ${invoice.number ?? copy.undocumented}`;
  const money = (amount: string) => formatAmount(amount, currency);
  const canVoid =
    invoice.status === "registered" &&
    invoice.void?.status !== "pending" &&
    hasCapability(membership, "finance.payable");
  return (
    <SupplierFrame {...props} section="supplierInvoices" title={title}>
      {action.notice}
      {decision.feedback}
      <section className="editor" aria-label={copy.detail}>
        <dl className="context-details">
          <dt>{es.patterns.filters.statusLabel}</dt>
          <dd>
            <strong>{invoiceStatus(invoice)}</strong>
          </dd>
          <dt>{copy.date}</dt>
          <dd>{formatCalendarDate(invoice.invoice_date)}</dd>
          <dt>{copy.committed}</dt>
          <dd>{money(invoice.committed_amount)}</dd>
          <dt>{copy.exempt}</dt>
          <dd>{money(invoice.base_amount)}</dd>
          <dt>{copy.tax}</dt>
          <dd>{money(invoice.tax_amount)}</dd>
          <dt>{copy.total}</dt>
          <dd>
            <strong>{money(invoice.total_amount)}</strong>
          </dd>
          {currency === "USD" && invoice.rate && (
            <>
              <dt>{es.finance.entries.rate}</dt>
              <dd>{formatExchangeRate(invoice.rate)}</dd>
            </>
          )}
          <dt>{copy.recordedBy}</dt>
          <dd>
            {formatCatalogActorLabel(invoice.registered_by_user_id, invoice.registered_by_name)} ·{" "}
            {formatCatalogInstant(invoice.registered_at)}
          </dd>
          {invoice.entry_id && !approval && (
            <>
              <dt>{es.finance.request.entry}</dt>
              <dd>
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: invoice.entry_id }}>
                  {invoice.entry_number}
                </Link>
              </dd>
            </>
          )}
        </dl>
        {invoice.status === "pending" && <p>{copy.needsApproval}</p>}
      </section>
      <PagedTable
        rows={invoice.lines}
        title={es.finance.invoices.services}
        caption={es.finance.invoices.servicesCaption}
        getRowKey={(s) => s.service_id}
        status="ready"
        emptyTitle={copy.empty}
        columns={[
          { key: "service", header: copy.service, isRowHeader: true, render: serviceCell },
          { key: "agreed", header: copy.committed, render: (s) => money(s.committed_amount) },
          {
            key: "total",
            header: copy.charged,
            render: (s) => (
              <div className="place-name-cell">
                <strong>{money(s.total_amount)}</strong>
                <span className="help">
                  {copy.exempt} · {money(s.base_amount)}
                </span>
                <span className="help">
                  {copy.tax} · {money(s.tax_amount)}
                </span>
              </div>
            ),
          },
          {
            key: "difference",
            header: copy.difference,
            render: (s) => difference(s.total_amount, s.committed_amount, currency),
          },
          {
            key: "changes",
            header: copy.sections.supplierChanges,
            render: (s) => s.changes.map((key) => copy.changes[key]).join(" ") || copy.unchanged,
          },
        ]}
      />
      {(["approval", "void"] as const).map((kind) => {
        const request = invoice[kind];
        if (!request) return null;
        const label = kind === "approval" ? copy.approval : copy.cancellation;
        const what = [label, title, money(invoice.total_amount)].join(" · ");
        return (
          <section key={kind} className="editor" aria-label={label}>
            <h2>
              {label} · {es.finance.approvals.statuses[request.status]}
            </h2>
            <RequestDetails
              request={request}
              entryLabel={kind === "void" ? copy.voidEntry : undefined}
            />
            {kind === "void" && request.status === "pending" && <p>{copy.voidHint}</p>}
            {obstacles.length > 0 && (
              <div role="status">
                <p>{copy.approvalBlocked}</p>
                <ul>
                  {obstacles.map((key) => (
                    <li key={key}>{es.finance.billing.preview.obstacles[key]}</li>
                  ))}
                </ul>
                <Button onClick={action.refresh}>{es.finance.posting.checkAgain}</Button>
              </div>
            )}
            {decision.controls(
              { ...request, id: request.approval_id, revision: request.approval_revision, what },
              { blocked: obstacles.length > 0 },
            )}
          </section>
        );
      })}
      {canVoid && (
        <div className="actions">
          <Button onClick={(e) => action.open("void", e.currentTarget)}>{copy.requestVoid}</Button>
        </div>
      )}
      {action.asking && (
        <ReasonDialog
          title={`${copy.requestVoid} · ${title}`}
          description={copy.voidHint}
          submitLabel={copy.requestVoid}
          missingMessage={copy.voidReason}
          conflictMessage={copy.voidConflict}
          run={(reason, operation_id) =>
            financeApi.requestSupplierInvoiceVoid(membership, csrfToken, invoice.id, {
              operation_id,
              expected_revision: invoice.revision,
              reason,
            })
          }
          onDone={() => action.done(copy.voidRequested)}
          onStale={action.refresh}
          onClose={action.close}
        >
          <p>
            {copy.total} · {money(invoice.total_amount)}
          </p>
        </ReasonDialog>
      )}
      {decision.dialog}
    </SupplierFrame>
  );
}
