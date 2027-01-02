import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, linkOptions } from "@tanstack/react-router";
import { ClipboardCheck } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { FinanceApi, FinanceApprovalListItem } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { DECIDE, useApprovalDecision } from "./approval-decision";
import { ExpenseVoidReviewDialog } from "./ExpenseVoidReviewDialog";
import { canChangeFinance, describeApproval } from "./finance-helpers";
import { FinancePageFrame } from "./finance-shared";
import { type ReviewableApproval, SupplierApplicationReleaseDialog } from "./SupplierApplications";

const copy = es.finance.approvals;
/** Its subject is the note itself. */
const CREDIT_NOTE = "credit_note";
/** Those over one document, which is also where the request is seen whole. */
const sources = {
  receipt_reversal: (receiptId: string) =>
    linkOptions({ to: "/app/finanzas/cobros/$receiptId", params: { receiptId } }),
  deposit_reversal: (depositId: string) =>
    linkOptions({ to: "/app/finanzas/caja/depositos/$depositId", params: { depositId } }),
  cash_difference: (closingId: string) =>
    linkOptions({ to: "/app/finanzas/caja/cierres/$closingId", params: { closingId } }),
  cash_reopening: (closingId: string) =>
    linkOptions({ to: "/app/finanzas/caja/cierres/$closingId", params: { closingId } }),
  bank_reopening: (reconciliationId: string) =>
    linkOptions({
      to: "/app/finanzas/caja/conciliaciones/$reconciliationId",
      params: { reconciliationId },
    }),
};
const hasSource = (kind: string): kind is keyof typeof sources => Object.hasOwn(sources, kind);

type Search = FinanceUrlSearch<"approvals">;

export function ApprovalsView({
  financeApi,
  membership,
  csrfToken,
  userId,
  search,
  onSearchChange,
  headingRef,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  userId: number;
  search: Search;
  onSearchChange: (next: Search) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const status = search.status === "all" ? undefined : search.status;
  const approvalsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "approvals", search.status, search.page),
    queryFn: ({ signal }) =>
      financeApi.listApprovals(membership, { status, page: search.page }, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });

  const decision = useApprovalDecision({
    financeApi,
    membership,
    csrfToken,
    userId,
    headingRef,
  });
  const [reviewingRelease, setReviewingRelease] = useState<ReviewableApproval | null>(null);
  const [reviewingExpenseVoid, setReviewingExpenseVoid] = useState<FinanceApprovalListItem | null>(
    null,
  );
  const [releaseNotice, setReleaseNotice] = useState("");
  const releaseNoticeRef = useRef<HTMLParagraphElement>(null);
  const releaseTriggerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (releaseNotice) releaseNoticeRef.current?.focus();
  }, [releaseNotice]);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const canDecide = canChangeFinance(membership, ...DECIDE);

  const actionCell = (request: FinanceApprovalListItem) => {
    if (request.kind === "expense_void") {
      const pending = request.status === "pending";
      const waiting = pending ? decision.waiting(request) : null;
      const canReview = pending && !waiting;
      const operatorWide = membership.scope.branch_id === null;
      return (
        <div className="catalog-row-actions">
          {waiting && <span className="help">{waiting}</span>}
          {(canReview || operatorWide) && (
            <Button
              onClick={(event) => {
                releaseTriggerRef.current = event.currentTarget;
                setReleaseNotice("");
                setReviewingExpenseVoid(request);
              }}
            >
              {canReview ? copy.reviewExpenseVoid : copy.seeExpenseVoid}
            </Button>
          )}
        </div>
      );
    }
    if (request.kind === "supplier_application_release") {
      const pending = request.status === "pending";
      const waiting = pending ? decision.waiting(request) : null;
      const canReview = pending && !waiting;
      const operatorWide = membership.scope.branch_id === null;
      return (
        <div className="catalog-row-actions">
          {waiting && <span className="help">{waiting}</span>}
          {(canReview || operatorWide) && (
            <Button
              onClick={(event) => {
                releaseTriggerRef.current = event.currentTarget;
                setReleaseNotice("");
                setReviewingRelease(request);
              }}
            >
              {canReview ? copy.reviewRelease : copy.seeRelease}
            </Button>
          )}
        </div>
      );
    }
    if (hasSource(request.kind)) {
      const what = describeApproval(request);
      const label = copy.seeSource[request.kind];
      return (
        <div className="catalog-row-actions">
          {decision.controls({ ...request, what })}
          <Link {...sources[request.kind](request.subject_id)} aria-label={`${label}: ${what}`}>
            {label}
          </Link>
        </div>
      );
    }
    const supplier =
      request.kind === "supplier_invoice" || request.kind === "supplier_invoice_void";
    const supplierPayment =
      request.kind === "supplier_payment" || request.kind === "supplier_payment_reversal";
    if (!supplier && !supplierPayment && request.kind !== CREDIT_NOTE) {
      return decision.controls({ ...request, what: describeApproval(request) });
    }
    // Only decide these requests after seeing the complete document.
    const pending = request.status === "pending";
    const waiting = pending && decision.waiting(request);
    const label = supplier
      ? pending && !waiting
        ? es.finance.suppliers.reviewRequest
        : es.finance.suppliers.see
      : supplierPayment
        ? pending && !waiting
          ? request.kind === "supplier_payment_reversal"
            ? es.finance.suppliers.reviewPaymentReversal
            : es.finance.suppliers.reviewPayment
          : es.finance.suppliers.seePayment
        : pending && !waiting
          ? copy.reviewNote
          : copy.seeNote;
    const source = supplier
      ? linkOptions({
          to: "/app/finanzas/proveedores/facturas/$invoiceId",
          params: { invoiceId: request.subject_id },
        })
      : supplierPayment
        ? linkOptions({
            to: "/app/finanzas/proveedores/pagos/$paymentId",
            params: { paymentId: request.subject_id },
          })
        : linkOptions({
            to: "/app/finanzas/notas/$noteId",
            params: { noteId: request.subject_id },
          });
    return (
      <div className="catalog-row-actions">
        {waiting && <span className="help">{waiting}</span>}
        <Link {...source} aria-label={`${label}: ${request.subject}`}>
          {label}
        </Link>
      </div>
    );
  };

  const person = (id: number, name: string | null, instant: string) => (
    <div className="place-name-cell">
      <span>{formatCatalogActorLabel(id, name)}</span>
      <span className="help">{formatCatalogInstant(instant)}</span>
    </div>
  );

  const columns: readonly DataTableColumn<FinanceApprovalListItem>[] = [
    {
      key: "what",
      header: copy.columns.what,
      isRowHeader: true,
      render: describeApproval,
    },
    { key: "reason", header: copy.columns.reason, render: (request) => request.reason },
    {
      key: "requested",
      header: copy.columns.requested,
      render: (request) =>
        person(request.requested_by_user_id, request.requested_by_name, request.requested_at),
    },
    {
      key: "status",
      header: copy.columns.status,
      render: (request) => (
        <span
          className={request.status === "approved" ? "badge badge-active" : "badge badge-inactive"}
        >
          {copy.statuses[request.status]}
        </span>
      ),
    },
    {
      key: "decided",
      header: copy.columns.decided,
      render: (request) =>
        request.decided_by_user_id !== null && request.decided_at !== null
          ? person(request.decided_by_user_id, request.decided_by_name, request.decided_at)
          : copy.undecided,
    },
    { key: "actions", header: es.finance.actions.column, align: "right", render: actionCell },
  ];

  return (
    <FinancePageFrame
      current="approvals"
      membership={membership}
      writeCapabilities={DECIDE}
      readOnlyNotice={copy.readOnlyNotice}
      headingRef={headingRef}
    >
      {decision.feedback}
      {releaseNotice && (
        <p ref={releaseNoticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {releaseNotice}
        </p>
      )}

      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset would add a form control group to view buttons */}
      <div className="actions" role="group" aria-label={copy.viewLabel}>
        {FINANCE_STATUSES.approvals.map((option) => (
          <Button
            key={option}
            variant={search.status === option ? "primary" : "default"}
            aria-pressed={search.status === option}
            onClick={() => onSearchChange({ ...search, status: option, page: 1 })}
          >
            {copy.views[option]}
          </Button>
        ))}
      </div>

      <DataTable
        title={copy.tableTitle}
        icon={<ClipboardCheck aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={approvalsQuery.data?.data ?? []}
        getRowKey={(request) => request.id}
        status={approvalsQuery.isPending ? "loading" : approvalsQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={copy.empty[search.status]}
        errorDescription={approvalsQuery.error?.message}
        onRetry={() => void approvalsQuery.refetch()}
        pagination={
          approvalsQuery.data
            ? {
                page: approvalsQuery.data.page,
                hasMore: approvalsQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: approvalsQuery.isFetching,
              }
            : undefined
        }
      />

      {decision.dialog}
      {reviewingRelease && (
        <SupplierApplicationReleaseDialog
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          approval={reviewingRelease}
          canDecide={
            reviewingRelease.status === "pending" &&
            canDecide &&
            reviewingRelease.requested_by_user_id !== userId
          }
          waitingReason={
            reviewingRelease.status === "pending" ? decision.waiting(reviewingRelease) : null
          }
          onStale={refresh}
          onDecided={(message) => {
            setReviewingRelease(null);
            setReleaseNotice(message);
            refresh();
          }}
          onClose={() => {
            setReviewingRelease(null);
            window.setTimeout(() => releaseTriggerRef.current?.focus(), 0);
          }}
        />
      )}
      {reviewingExpenseVoid && (
        <ExpenseVoidReviewDialog
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          approval={reviewingExpenseVoid}
          canDecide={
            reviewingExpenseVoid.status === "pending" &&
            canDecide &&
            reviewingExpenseVoid.requested_by_user_id !== userId
          }
          waitingReason={
            reviewingExpenseVoid.status === "pending"
              ? decision.waiting(reviewingExpenseVoid)
              : null
          }
          onStale={refresh}
          onDecided={(message) => {
            setReviewingExpenseVoid(null);
            setReleaseNotice(message);
            refresh();
          }}
          onClose={() => {
            setReviewingExpenseVoid(null);
            window.setTimeout(() => releaseTriggerRef.current?.focus(), 0);
          }}
        />
      )}
    </FinancePageFrame>
  );
}
