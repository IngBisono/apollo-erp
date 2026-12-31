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
import { compareAmounts, formatAmount, formatExchangeRate } from "./finance-helpers";
import { PagedTable } from "./finance-shared";
import { ReasonDialog } from "./ReasonDialog";
import { RequestDetails } from "./RequestDetails";
import { SupplierApplications } from "./SupplierApplications";
import {
  AffectedApplications,
  difference,
  invoiceStatus,
  ownInvoiceRestriction,
  SupplierFrame,
  type SupplierProps,
  SupplierStatementLink,
  serviceCell,
} from "./supplier-shared";
import { useDetailAction } from "./treasury-shared";

const copy = es.finance.suppliers;

export function SupplierInvoiceDetail({
  invoiceId,
  userId,
  ...props
}: SupplierProps & { invoiceId: string; userId: number }) {
  const { financeApi, membership, headingRef, csrfToken } = props;
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-invoice", invoiceId),
    queryFn: ({ signal }) => financeApi.getSupplierInvoice(membership, invoiceId, signal),
  });
  const invoice = query.data;
  const balanceQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-invoice-balance", invoiceId),
    queryFn: async ({ signal }) => {
      const res = await financeApi.listSupplierInvoiceBalances(
        membership,
        { invoice_id: invoiceId },
        signal,
      );
      return res.data[0] ?? null;
    },
    enabled: invoice?.status === "registered",
    staleTime: 0,
  });
  const canPayOpenInvoice =
    Boolean(invoice && invoice.status === "registered" && invoice.void?.status !== "pending") &&
    hasCapability(membership, "finance.treasury") &&
    balanceQuery.data?.status === "open" &&
    ownInvoiceRestriction(balanceQuery.data, userId) === null;
  const statementQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "supplier-advance-availability",
      invoice?.supplier.id,
      invoice?.currency,
    ),
    queryFn: ({ signal }) =>
      financeApi.getSupplierStatement(
        membership,
        { supplier_id: invoice?.supplier.id ?? "", currency: invoice?.currency ?? "DOP" },
        signal,
      ),
    enabled: Boolean(canPayOpenInvoice && invoice),
    staleTime: 0,
  });
  const action = useDetailAction<"void">(membership, headingRef);
  const decision = useApprovalDecision({
    ...props,
    userId,
    conflictMessage: copy.decisionConflict,
  });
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
        <p>
          <SupplierStatementLink supplierId={invoice.supplier.id} currency={invoice.currency} />
        </p>
      </section>
      {invoice.status === "registered" && (
        <section className="editor" aria-label={copy.balanceSection.title}>
          <h2>{copy.balanceSection.title}</h2>
          {balanceQuery.isPending ? (
            <StatePanel kind="loading" title={copy.balanceSection.loading} />
          ) : balanceQuery.isError ? (
            <StatePanel
              kind="error"
              title={copy.balanceSection.error}
              description={balanceQuery.error.message}
              onRetry={() => void balanceQuery.refetch()}
            />
          ) : (
            balanceQuery.data && (
              <>
                <dl className="context-details amounts">
                  <dt>{copy.balanceSection.total}</dt>
                  <dd>{money(balanceQuery.data.total_amount)}</dd>
                  <dt>{copy.balanceSection.paid}</dt>
                  <dd>{money(balanceQuery.data.paid_amount)}</dd>
                  <dt>{copy.balanceSection.pendingDecision}</dt>
                  <dd>{money(balanceQuery.data.pending_amount)}</dd>
                  <dt>{copy.balanceSection.balance}</dt>
                  <dd>
                    <strong>{money(balanceQuery.data.balance)}</strong>
                  </dd>
                </dl>
                {balanceQuery.data.pending_amount !== "0.00" && (
                  <p className="help">{copy.balanceSection.pendingHint}</p>
                )}
                {balanceQuery.data.status === "settled" ? (
                  <p>{copy.balanceSection.settled}</p>
                ) : (
                  hasCapability(membership, "finance.treasury") &&
                  invoice.void?.status !== "pending" &&
                  (() => {
                    const restricted = ownInvoiceRestriction(balanceQuery.data, userId);
                    if (restricted) {
                      return <p className="help">{copy.balanceSection.ownInvoiceBlocked}</p>;
                    }
                    const unappliedAdvance = statementQuery.data?.summary.unapplied ?? "0.00";
                    const hasAdvances = compareAmounts(unappliedAdvance, "0.00") > 0;
                    return (
                      <>
                        {hasAdvances && (
                          <p className="help">
                            {copy.balanceSection.availableAdvance(money(unappliedAdvance))}
                          </p>
                        )}
                        <div className="actions">
                          <Link
                            to="/app/finanzas/proveedores/pagos"
                            search={{
                              status: "all",
                              from: "",
                              to: "",
                              journal: "",
                              page: 1,
                              invoice: invoice.id,
                              supplier: invoice.supplier.id,
                              currency: invoice.currency,
                              ...(invoice.branch_id ? { branch: invoice.branch_id } : {}),
                            }}
                            className="button-link"
                          >
                            {copy.balanceSection.registerPayment}
                          </Link>
                          {hasAdvances && (
                            <>
                              <Link
                                to="/app/finanzas/proveedores/pagos"
                                search={{
                                  status: "posted",
                                  from: "",
                                  to: "",
                                  journal: "",
                                  page: 1,
                                  supplier: invoice.supplier.id,
                                  currency: invoice.currency,
                                }}
                                className="button-link"
                              >
                                {copy.balanceSection.useAdvance}
                              </Link>
                              <span className="help">{copy.balanceSection.useAdvanceHint}</span>
                            </>
                          )}
                        </div>
                      </>
                    );
                  })()
                )}
              </>
            )
          )}
        </section>
      )}
      {(invoice.status === "registered" || invoice.status === "voided") && (
        <SupplierApplications
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          userId={userId}
          source={{ kind: "invoice", invoice }}
        />
      )}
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
            {kind === "void" && (
              <>
                {request.status === "pending" && <p>{copy.voidHint}</p>}
                <AffectedApplications
                  financeApi={financeApi}
                  membership={membership}
                  approvalId={request.approval_id}
                  status={request.status}
                  kind="invoice_void"
                  currency={invoice.currency}
                />
              </>
            )}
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
            <div className="catalog-form-actions">
              {decision.controls(
                { ...request, id: request.approval_id, revision: request.approval_revision, what },
                { blocked: obstacles.length > 0 },
              )}
            </div>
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
