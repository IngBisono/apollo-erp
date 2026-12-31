import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Undo2 } from "lucide-react";
import { useState } from "react";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { DECIDE, useApprovalDecision } from "./approval-decision";
import {
  canChangeFinance,
  formatAmount,
  formatExchangeRate,
  subtractAmount,
  sumAmounts,
} from "./finance-helpers";
import { PagedTable } from "./finance-shared";
import { usePostingObstacles } from "./posting-obstacles";
import { ReasonDialog } from "./ReasonDialog";
import { RequestDetails } from "./RequestDetails";
import { SupplierApplications, useSupplierApplicationsQuery } from "./SupplierApplications";
import {
  AffectedApplications,
  InvoiceLink,
  paymentStatus,
  SupplierFrame,
  type SupplierProps,
  SupplierStatementLink,
} from "./supplier-shared";
import { useDetailAction } from "./treasury-shared";

const suppliersCopy = es.finance.suppliers;
const copy = suppliersCopy.payments;

export function SupplierPaymentDetail({
  paymentId,
  userId,
  ...props
}: SupplierProps & { paymentId: string; userId: number }) {
  const { financeApi, membership, headingRef, csrfToken } = props;
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-payment", paymentId),
    queryFn: ({ signal }) => financeApi.getSupplierPayment(membership, paymentId, signal),
    staleTime: 0,
  });
  const action = useDetailAction<"reversal">(membership, headingRef);
  const [appPage, setAppPage] = useState(1);
  const decision = useApprovalDecision({
    ...props,
    userId,
    conflictMessage: copy.approval.conflict,
  });
  const payment = query.data;
  const hasApplicationsTable = payment?.status === "posted" || payment?.status === "reversed";
  const applicationsQuery = useSupplierApplicationsQuery({
    financeApi,
    membership,
    kind: "payment",
    id: paymentId,
    page: appPage,
    enabled: Boolean(hasApplicationsTable),
  });
  const missing = query.error instanceof ApiRequestError && [404, 422].includes(query.error.status);

  const canDecidePending =
    Boolean(payment && payment.status === "pending") &&
    canChangeFinance(membership, ...DECIDE) &&
    payment?.approval.requested_by_user_id !== userId;
  const obstaclesQuery = usePostingObstacles({
    financeApi,
    membership,
    posting: {
      day: payment?.payment_date ?? "",
      currency: payment?.currency ?? "",
      ...(payment?.method === "cash" ? { cashBranch: payment.branch_id } : {}),
    },
    enabled: Boolean(canDecidePending && payment),
  });

  if (!payment || query.isError) {
    return (
      <SupplierFrame {...props} section="supplierPayments" title={copy.detailFallback}>
        <StatePanel
          kind={query.isPending ? "loading" : missing ? "empty" : "error"}
          title={
            query.isPending ? copy.loadingDetail : missing ? copy.missing : es.finance.errors.read
          }
          description={missing ? undefined : query.error?.message}
          onRetry={() => void query.refetch()}
        />
      </SupplierFrame>
    );
  }

  const title = copy.detailTitle(payment.supplier.name, formatCalendarDate(payment.payment_date));
  const money = (amount: string) => formatAmount(amount, payment.currency);
  const pendingApplied =
    payment.status === "pending"
      ? sumAmounts(payment.allocations.map((line) => line.amount))
      : null;
  const pendingAdvance =
    pendingApplied !== null ? subtractAmount(payment.amount, pendingApplied) : null;
  const postedRemaining =
    payment.status === "posted" && applicationsQuery.data
      ? applicationsQuery.data.remaining_amount
      : null;
  const appliedTotalText =
    payment.status === "pending" && pendingApplied !== null
      ? money(pendingApplied)
      : payment.status === "posted"
        ? applicationsQuery.isPending
          ? suppliersCopy.applications.loading
          : postedRemaining !== null
            ? money(subtractAmount(payment.amount, postedRemaining))
            : copy.unavailable
        : null;
  const advanceLeftText =
    payment.status === "pending" && pendingAdvance !== null
      ? money(pendingAdvance)
      : payment.status === "posted"
        ? applicationsQuery.isPending
          ? suppliersCopy.applications.loading
          : postedRemaining !== null
            ? money(postedRemaining)
            : copy.unavailable
        : null;
  const canAskReversal =
    payment.status === "posted" &&
    payment.reversal?.status !== "pending" &&
    hasCapability(membership, "finance.treasury");
  const hasObstacles = Boolean(obstaclesQuery.notice);
  const approvalWhat = `${title} · ${money(payment.amount)}`;

  return (
    <SupplierFrame {...props} section="supplierPayments" title={title}>
      <div className="actions">
        <Link to="/app/finanzas/proveedores/pagos" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {action.notice}
      {decision.feedback}

      <section className="editor" aria-label={copy.summary}>
        <dl className="context-details">
          <dt>{copy.columns.status}</dt>
          <dd>
            <strong>{paymentStatus(payment)}</strong>
          </dd>
          <dt>{suppliersCopy.supplier}</dt>
          <dd>{payment.supplier.name}</dd>
          <dt>{copy.branch}</dt>
          <dd>{payment.branch_id}</dd>
          <dt>{copy.method}</dt>
          <dd>{copy.methods[payment.method]}</dd>
          <dt>{copy.reference}</dt>
          <dd>{payment.reference ?? copy.noReference}</dd>
          <dt>{copy.date}</dt>
          <dd>{formatCalendarDate(payment.payment_date)}</dd>
          <dt>{copy.amount}</dt>
          <dd>
            <strong>{money(payment.amount)}</strong>
          </dd>
          {appliedTotalText !== null && advanceLeftText !== null && (
            <>
              <dt>{copy.appliedTotal}</dt>
              <dd>{appliedTotalText}</dd>
              <dt>{payment.status === "pending" ? copy.advanceProposed : copy.advanceLeft}</dt>
              <dd>
                <strong>{advanceLeftText}</strong>
              </dd>
            </>
          )}
          {payment.currency === "USD" && payment.rate && (
            <>
              <dt>{es.finance.entries.rate}</dt>
              <dd>{es.finance.entries.rateOf(formatExchangeRate(payment.rate))}</dd>
            </>
          )}
          <dt>{copy.recordedBy}</dt>
          <dd>
            {formatCatalogActorLabel(payment.registered_by_user_id, payment.registered_by_name)} ·{" "}
            {formatCatalogInstant(payment.registered_at)}
          </dd>
          {payment.approval.decided_by_user_id !== null && payment.approval.decided_at !== null && (
            <>
              <dt>{copy.decidedBy}</dt>
              <dd>
                {formatCatalogActorLabel(
                  payment.approval.decided_by_user_id,
                  payment.approval.decided_by_name,
                )}{" "}
                · {formatCatalogInstant(payment.approval.decided_at)}
              </dd>
            </>
          )}
          {payment.entry_id && (
            <>
              <dt>{copy.entry}</dt>
              <dd>
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: payment.entry_id }}>
                  {payment.entry_number}
                </Link>
              </dd>
            </>
          )}
        </dl>
        {payment.status === "pending" && <p>{copy.pendingNotice}</p>}
        {payment.status === "rejected" && <p>{copy.rejectedNotice}</p>}
        {payment.status === "reversed" && <p>{copy.reversedNotice}</p>}
        <p>
          <SupplierStatementLink supplierId={payment.supplier.id} currency={payment.currency} />
        </p>
      </section>

      {hasApplicationsTable ? (
        <SupplierApplications
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          userId={userId}
          source={{ kind: "payment", payment }}
          controlledApplications={{
            query: applicationsQuery,
            page: appPage,
            onPageChange: setAppPage,
          }}
        />
      ) : (
        <PagedTable
          rows={payment.allocations}
          title={copy.allocations.title}
          caption={copy.allocations.caption}
          getRowKey={(line) => line.invoice_id}
          status="ready"
          emptyTitle={copy.allocations.empty}
          columns={[
            {
              key: "invoice",
              header: copy.allocations.invoice,
              isRowHeader: true,
              render: (line) => {
                const label = `${line.invoice_number ?? suppliersCopy.undocumented} · ${formatCalendarDate(line.invoice_date)}`;
                return (
                  <div className="place-name-cell">
                    <InvoiceLink id={line.invoice_id}>{label}</InvoiceLink>
                    <span className="help">
                      {suppliersCopy.total} · {money(line.invoice_total_amount)}
                    </span>
                  </div>
                );
              },
            },
            {
              key: "settledBefore",
              header: copy.allocations.settledBefore,
              align: "right",
              className: "tabular-amount",
              render: (line) => money(line.settled_before),
            },
            {
              key: "amount",
              header: copy.allocations.amount,
              align: "right",
              className: "tabular-amount",
              render: (line) => <strong>{money(line.amount)}</strong>,
            },
            {
              key: "status",
              header: copy.allocations.status,
              render: (line) => {
                if (!line.entry_id) {
                  return payment.status === "rejected"
                    ? copy.allocations.rejected
                    : copy.allocations.pending;
                }
                return (
                  <div className="place-name-cell">
                    <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: line.entry_id }}>
                      {copy.allocations.applicationEntry}
                    </Link>
                    {line.release_entry_id && (
                      <span className="help">
                        {copy.allocations.withdrawn} ·{" "}
                        <Link
                          to="/app/finanzas/asientos/$entryId"
                          params={{ entryId: line.release_entry_id }}
                        >
                          {copy.allocations.releaseEntry}
                        </Link>
                      </span>
                    )}
                  </div>
                );
              },
            },
          ]}
        />
      )}

      <section className="editor" aria-label={copy.approval.title}>
        <h2>
          {copy.approval.title} · {es.finance.approvals.statuses[payment.approval.status]}
        </h2>
        <RequestDetails request={payment.approval} entryLabel={copy.entry} />
        {obstaclesQuery.notice && (
          <div role="status">
            <p>{copy.approval.blocked}</p>
            {obstaclesQuery.notice}
          </div>
        )}
        <div className="catalog-form-actions">
          {decision.controls(
            {
              ...payment.approval,
              id: payment.approval_id,
              revision: payment.approval.approval_revision,
              what: approvalWhat,
            },
            { blocked: hasObstacles },
          )}
        </div>
      </section>

      {(payment.reversal || canAskReversal) && (
        <section className="editor" aria-label={copy.reversal.title}>
          <h2>
            {copy.reversal.title}
            {payment.reversal && ` · ${es.finance.approvals.statuses[payment.reversal.status]}`}
          </h2>
          {payment.reversal && (
            <>
              {payment.reversal.status === "pending" && (
                <p>
                  {copy.reversal.pendingHelp}{" "}
                  <Link to="/app/finanzas/aprobaciones">
                    {es.finance.receipts.reversal.seeApprovals}
                  </Link>
                </p>
              )}
              {payment.reversal.status === "rejected" && <p>{copy.reversal.rejectedHelp}</p>}
              <RequestDetails request={payment.reversal} entryLabel={copy.reversal.entry} />
              <AffectedApplications
                financeApi={financeApi}
                membership={membership}
                approvalId={payment.reversal.approval_id}
                status={payment.reversal.status}
                kind="payment_reversal"
                currency={payment.currency}
              />
              <div className="catalog-form-actions">
                {decision.controls({
                  ...payment.reversal,
                  id: payment.reversal.approval_id,
                  revision: payment.reversal.approval_revision,
                  what: `${copy.reversal.title} · ${approvalWhat}`,
                })}
              </div>
            </>
          )}
          {canAskReversal && (
            <>
              {!payment.reversal && <p>{copy.reversal.hint}</p>}
              <div className="actions">
                <Button onClick={(event) => action.open("reversal", event.currentTarget)}>
                  <Undo2 aria-hidden="true" />
                  {copy.reversal.ask}
                </Button>
              </div>
            </>
          )}
        </section>
      )}

      {action.asking && (
        <ReasonDialog
          title={copy.reversal.dialogTitle(payment.supplier.name, money(payment.amount))}
          description={copy.reversal.description}
          submitLabel={copy.reversal.ask}
          missingMessage={copy.reversal.reasonMissing}
          conflictMessage={copy.reversal.conflict}
          run={(reason, operationId) =>
            financeApi.requestSupplierPaymentReversal(membership, csrfToken, payment.id, {
              operation_id: operationId,
              expected_revision: payment.revision,
              reason,
            })
          }
          onDone={() => action.done(copy.reversal.requested)}
          onStale={action.refresh}
          onClose={action.close}
        >
          <p>
            {copy.amount} · {money(payment.amount)}
          </p>
        </ReasonDialog>
      )}

      {decision.dialog}
    </SupplierFrame>
  );
}
