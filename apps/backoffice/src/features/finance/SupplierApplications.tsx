import { type UseQueryResult, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileInput, Undo2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type {
  FinanceApi,
  FinanceApprovalListItem,
  FinanceApprovalRequest,
  FinanceSupplierAdvanceItem,
  FinanceSupplierAdvancePage,
  FinanceSupplierInvoiceBalance,
  FinanceSupplierInvoiceDetail,
  FinanceSupplierPaymentDetail,
  FinanceTreasuryRequest,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FormDialog } from "../../components/FormDialog";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import {
  UncertainOperationBanner,
  useServerValidatedForm,
  ValidatedForm,
} from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { isUncertainWriteOutcome, useIdempotentCommand } from "../../lib/idempotency";
import { ApiRequestError } from "../../lib/server-errors";
import { formatCatalogActorLabel } from "../catalog/catalog-format";
import { useErrorFocus } from "../operations/use-error-focus";
import { todayInSantoDomingo } from "../reservations/santo-domingo-time";
import { DECIDE } from "./approval-decision";
import {
  canChangeFinance,
  compareAmounts,
  explainedConflict,
  fieldError,
  formatAmount,
  readAmount,
  subtractAmount,
  sumAmounts,
} from "./finance-helpers";
import { readObstacles } from "./posting-obstacles";
import { ReasonDialog } from "./ReasonDialog";
import { InvoiceLink, ownInvoiceRestriction, PaymentLink } from "./supplier-shared";

const suppliersCopy = es.finance.suppliers;
const copy = suppliersCopy.applications;
const approvalsCopy = es.finance.approvals;
const reviewCopy = approvalsCopy.releaseDialog;

type ActorProps = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  userId: number;
};

type Source =
  | { kind: "payment"; payment: FinanceSupplierPaymentDetail }
  | { kind: "invoice"; invoice: FinanceSupplierInvoiceDetail };

export type ReviewableApproval = Pick<
  FinanceApprovalListItem,
  "id" | "revision" | "status" | "reason" | "requested_by_user_id" | "requested_by_name" | "subject"
>;

export function useSupplierApplicationsQuery({
  financeApi,
  membership,
  kind,
  id,
  page,
  enabled = true,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  kind: "payment" | "invoice";
  id: string;
  page: number;
  enabled?: boolean;
}) {
  return useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-applications-list", kind, id, page),
    queryFn: ({ signal }) =>
      financeApi.listSupplierApplications(membership, { [`${kind}_id`]: id, page }, signal),
    enabled,
    staleTime: 0,
  });
}

function releaseToReviewable(
  application: FinanceSupplierAdvanceItem,
  release: FinanceTreasuryRequest,
  supplierName: string,
): ReviewableApproval {
  return {
    id: release.approval_id,
    revision: release.approval_revision,
    status: release.status,
    reason: release.reason,
    requested_by_user_id: release.requested_by_user_id,
    requested_by_name: release.requested_by_name,
    // The same wording the server gives this request in Approvals.
    subject: copy.releaseSubject(
      `${application.currency} ${application.amount}`,
      application.payment_number,
      application.invoice_number ?? suppliersCopy.undocumented,
      supplierName,
    ),
  };
}

/**
 * Applications of a supplier payment (both original allocations and later advance applications) or of
 * a supplier invoice, with release requests and applying remaining advance to open invoices.
 */
export function SupplierApplications({
  financeApi,
  membership,
  csrfToken,
  userId,
  source,
  controlledApplications,
}: ActorProps & {
  source: Source;
  controlledApplications?: {
    query: UseQueryResult<FinanceSupplierAdvancePage>;
    page: number;
    onPageChange: (page: number) => void;
  };
}) {
  const queryClient = useQueryClient();
  const triggerRef = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [ownPage, setOwnPage] = useState(1);
  const [candidatePage, setCandidatePage] = useState(1);
  const [releasing, setReleasing] = useState<FinanceSupplierAdvanceItem | null>(null);
  const [reviewing, setReviewing] = useState<ReviewableApproval | null>(null);
  const [applying, setApplying] = useState<FinanceSupplierInvoiceBalance | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const { kind } = source;
  const page = controlledApplications?.page ?? ownPage;
  const setPage = controlledApplications?.onPageChange ?? setOwnPage;
  const docId = kind === "payment" ? source.payment.id : source.invoice.id;
  const ownQuery = useSupplierApplicationsQuery({
    financeApi,
    membership,
    kind,
    id: docId,
    page,
    enabled: !controlledApplications,
  });
  const applicationsQuery = controlledApplications?.query ?? ownQuery;
  const applications = applicationsQuery.data?.data ?? [];

  const currency = kind === "payment" ? source.payment.currency : source.invoice.currency;
  const money = (amount: string) => formatAmount(amount, currency);
  const canTreasury = hasCapability(membership, "finance.treasury");
  const canDecide = canChangeFinance(membership, ...DECIDE);

  const paymentDoc = kind === "payment" ? source.payment : null;
  const invoiceDoc = kind === "invoice" ? source.invoice : null;
  const remainingAmount = applicationsQuery.data?.remaining_amount ?? "0.00";
  const documentBlocked =
    paymentDoc !== null
      ? paymentDoc.status !== "posted" || paymentDoc.reversal?.status === "pending"
      : invoiceDoc !== null
        ? invoiceDoc.status !== "registered" || invoiceDoc.void?.status === "pending"
        : true;
  const canApply =
    paymentDoc !== null &&
    canTreasury &&
    !documentBlocked &&
    applicationsQuery.isSuccess &&
    compareAmounts(remainingAmount, "0.00") > 0;

  const candidatesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "supplier-advance-candidates",
      docId,
      candidatePage,
    ),
    queryFn: ({ signal }) =>
      financeApi.listSupplierInvoiceBalances(
        membership,
        {
          supplier_id: paymentDoc?.supplier.id,
          currency: paymentDoc?.currency,
          status: "open",
          page: candidatePage,
        },
        signal,
      ),
    enabled: canApply,
    staleTime: 0,
  });

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const begin = (trigger: HTMLElement) => {
    triggerRef.current = trigger;
    setNotice("");
  };
  const returnFocus = () => window.setTimeout(() => triggerRef.current?.focus(), 0);

  const other = kind === "payment" ? "invoice" : "payment";
  const showActionsColumn =
    (canTreasury && !documentBlocked) ||
    applications.some((item) => item.status === "applied" && item.release?.status === "pending");

  const columns: readonly DataTableColumn<FinanceSupplierAdvanceItem>[] = [
    {
      key: "document",
      header: copy.columns[other],
      isRowHeader: true,
      render: (item) => (
        <div className="place-name-cell">
          {other === "invoice" ? (
            <InvoiceLink id={item.invoice_id}>
              {item.invoice_number ?? suppliersCopy.undocumented} ·{" "}
              {formatCalendarDate(item.invoice_date)}
            </InvoiceLink>
          ) : (
            <PaymentLink id={item.payment_id}>
              {item.payment_number} · {formatCalendarDate(item.payment_date)}
            </PaymentLink>
          )}
          <span className="help">{copy.origins[item.origin]}</span>
        </div>
      ),
    },
    {
      key: "date",
      header: copy.columns.date,
      render: (item) => formatCalendarDate(item.application_date),
    },
    {
      key: "by",
      header: copy.columns.by,
      render: (item) => formatCatalogActorLabel(item.applied_by_user_id, item.applied_by_name),
    },
    {
      key: "amount",
      header: copy.columns.amount,
      align: "right",
      className: "tabular-amount",
      render: (item) => <strong>{money(item.amount)}</strong>,
    },
    {
      key: "entry",
      header: copy.columns.entry,
      render: (item) => (
        <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: item.entry_id }}>
          {item.entry_number}
        </Link>
      ),
    },
    {
      key: "status",
      header: copy.columns.status,
      render: (item) => {
        if (item.status === "released") {
          return (
            <div className="place-name-cell">
              <strong>{copy.released}</strong>
              {item.release_kind && (
                <span className="help">{copy.releaseCauses[item.release_kind]}</span>
              )}
              {item.release?.entry_id && (
                <span className="help">
                  {item.release.entry_date
                    ? `${copy.releaseDetails(formatCalendarDate(item.release.entry_date))} `
                    : ""}
                  <Link
                    to="/app/finanzas/asientos/$entryId"
                    params={{ entryId: item.release.entry_id }}
                  >
                    {item.release.number ?? copy.releaseEntryFallback}
                  </Link>
                </span>
              )}
            </div>
          );
        }
        return (
          <div className="place-name-cell">
            <strong>{copy.applied}</strong>
            {item.release?.status === "pending" && (
              <span className="help">{copy.releasePending}</span>
            )}
            {item.release?.status === "rejected" && (
              <span className="help">{copy.releaseRejected}</span>
            )}
          </div>
        );
      },
    },
    ...(showActionsColumn
      ? [
          {
            key: "actions",
            header: es.finance.actions.column,
            align: "right" as const,
            render: (item: FinanceSupplierAdvanceItem) => {
              if (item.status !== "applied") return null;
              if (item.release?.status === "pending") {
                const pendingRelease = item.release;
                if (canDecide && pendingRelease.requested_by_user_id !== userId) {
                  return (
                    <Button
                      onClick={(event) => {
                        begin(event.currentTarget);
                        const { supplier } =
                          source.kind === "payment" ? source.payment : source.invoice;
                        setReviewing(releaseToReviewable(item, pendingRelease, supplier.name));
                      }}
                    >
                      {approvalsCopy.reviewRelease}
                    </Button>
                  );
                }
                return <Link to="/app/finanzas/aprobaciones">{copy.releasePendingLink}</Link>;
              }
              if (!canTreasury || documentBlocked) return null;
              const docLabel =
                other === "invoice"
                  ? (item.invoice_number ?? suppliersCopy.undocumented)
                  : item.payment_number;
              return (
                <Button
                  aria-label={copy.askReleaseOne(docLabel)}
                  onClick={(event) => {
                    begin(event.currentTarget);
                    setReleasing(item);
                  }}
                >
                  <Undo2 aria-hidden="true" />
                  {copy.askRelease}
                </Button>
              );
            },
          },
        ]
      : []),
  ];

  const candidateColumns: readonly DataTableColumn<FinanceSupplierInvoiceBalance>[] = [
    {
      key: "invoice",
      header: copy.columns.invoice,
      isRowHeader: true,
      render: (inv) => (
        <div className="place-name-cell">
          <span>{inv.number ?? suppliersCopy.undocumented}</span>
          <span className="help">
            {[formatCalendarDate(inv.invoice_date), inv.branch_id].filter(Boolean).join(" · ")}
          </span>
        </div>
      ),
    },
    {
      key: "balance",
      header: copy.columns.balance,
      align: "right",
      render: (inv) => (
        <div className="place-name-cell application-left">
          <strong className="tabular-amount">{money(inv.balance)}</strong>
          {inv.pending_amount !== "0.00" && (
            <span className="help">{copy.candidates.pendingHint(money(inv.pending_amount))}</span>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      header: es.finance.actions.column,
      align: "right",
      render: (inv) => {
        const restricted = ownInvoiceRestriction(inv, userId);
        if (restricted) {
          return <span className="help">{restricted}</span>;
        }
        const label = inv.number ?? suppliersCopy.undocumented;
        return (
          <Button
            aria-label={copy.candidates.applyOne(label)}
            onClick={(event) => {
              begin(event.currentTarget);
              setApplying(inv);
            }}
          >
            <FileInput aria-hidden="true" />
            {copy.candidates.apply}
          </Button>
        );
      },
    },
  ];

  const pagination = <T,>(
    query: UseQueryResult<{ data: readonly T[]; page: number; has_more: boolean }>,
    onPageChange: (next: number) => void,
  ) =>
    query.data && (query.data.has_more || query.data.page > 1)
      ? {
          page: query.data.page,
          hasMore: query.data.has_more,
          onPageChange,
          disabled: query.isFetching,
        }
      : undefined;

  return (
    <>
      {notice && (
        <p ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {notice}
        </p>
      )}
      <DataTable
        title={copy.title[kind]}
        icon={<FileInput aria-hidden="true" />}
        caption={copy.caption[kind]}
        columns={columns}
        rows={applications}
        getRowKey={(item) => item.id}
        status={
          applicationsQuery.isPending ? "loading" : applicationsQuery.isError ? "error" : "ready"
        }
        loadingTitle={copy.loading}
        emptyTitle={copy.empty[kind]}
        errorDescription={applicationsQuery.error?.message}
        onRetry={() => void applicationsQuery.refetch()}
        pagination={pagination(applicationsQuery, setPage)}
      />

      {canApply && (
        <>
          <p className="help">{copy.candidates.help}</p>
          <DataTable
            title={copy.candidates.title}
            icon={<FileInput aria-hidden="true" />}
            caption={copy.candidates.caption}
            columns={candidateColumns}
            rows={candidatesQuery.data?.data ?? []}
            getRowKey={(inv) => inv.invoice_id}
            status={
              candidatesQuery.isPending ? "loading" : candidatesQuery.isError ? "error" : "ready"
            }
            loadingTitle={copy.loading}
            emptyTitle={copy.candidates.empty}
            errorDescription={candidatesQuery.error?.message}
            onRetry={() => void candidatesQuery.refetch()}
            pagination={pagination(candidatesQuery, setCandidatePage)}
          />
        </>
      )}

      {applying && paymentDoc && (
        <ApplySupplierAdvanceDialog
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          payment={paymentDoc}
          paymentLeft={remainingAmount}
          invoice={applying}
          onStale={refresh}
          onApplied={(amount) => {
            const invoiceLabel = applying.number ?? suppliersCopy.undocumented;
            setApplying(null);
            setPage(1);
            setCandidatePage(1);
            setNotice(
              copy.appliedNotice(
                money(amount),
                paymentDoc.entry_number ?? paymentDoc.id,
                invoiceLabel,
              ),
            );
            refresh();
          }}
          onClose={() => {
            setApplying(null);
            returnFocus();
          }}
        />
      )}

      {releasing && (
        <ReasonDialog
          title={copy.releaseTitle(
            releasing.payment_number,
            releasing.invoice_number ?? suppliersCopy.undocumented,
          )}
          description={copy.releaseDescription}
          submitLabel={copy.releaseSubmit}
          missingMessage={copy.releaseReason}
          conflictMessage={copy.releaseConflict}
          run={(reason, operationId) =>
            financeApi.requestSupplierApplicationRelease(membership, csrfToken, releasing.id, {
              operation_id: operationId,
              expected_revision: releasing.revision,
              reason,
            })
          }
          onDone={() => {
            setReleasing(null);
            setNotice(copy.releaseRequested);
            refresh();
          }}
          onStale={refresh}
          onClose={() => {
            setReleasing(null);
            returnFocus();
          }}
        >
          <p>{copy.releaseEffect(money(releasing.amount))}</p>
        </ReasonDialog>
      )}

      {reviewing && (
        <SupplierApplicationReleaseDialog
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          approval={reviewing}
          canDecide={canDecide && reviewing.requested_by_user_id !== userId}
          waitingReason={
            reviewing.requested_by_user_id === userId
              ? approvalsCopy.ownRequest
              : canDecide
                ? null
                : approvalsCopy.waiting
          }
          onStale={refresh}
          onDecided={(message) => {
            setReviewing(null);
            setNotice(message);
            refresh();
          }}
          onClose={() => {
            setReviewing(null);
            returnFocus();
          }}
        />
      )}
    </>
  );
}

const amountField = new Set(["amount"] as const);

/** Apply part or all of a posted supplier payment's unapplied advance to an open invoice. */
function ApplySupplierAdvanceDialog({
  financeApi,
  membership,
  csrfToken,
  payment,
  paymentLeft,
  invoice,
  onApplied,
  onStale,
  onClose,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  payment: FinanceSupplierPaymentDetail;
  paymentLeft: string;
  invoice: FinanceSupplierInvoiceBalance;
  onApplied: (amount: string) => void;
  onStale: () => void;
  onClose: () => void;
}) {
  const text = copy.dialog;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [rejected, setRejected] = useState(false);
  const max = compareAmounts(paymentLeft, invoice.balance) < 0 ? paymentLeft : invoice.balance;
  const paymentLabel = payment.entry_number ?? payment.id;
  const invoiceLabel = invoice.number ?? suppliersCopy.undocumented;
  const money = (amount: string) => formatAmount(amount, payment.currency);

  const mutation = useMutation({
    mutationFn: (vars: { amount: string; operationId: string }) =>
      financeApi.applySupplierAdvance(membership, csrfToken, payment.id, {
        operation_id: vars.operationId,
        expected_revision: 0,
        invoice_id: invoice.invoice_id,
        amount: vars.amount,
      }),
  });

  const controller = useServerValidatedForm<{ amount: string }, { amount: string }, string>({
    defaultValues: { amount: max },
    allowedFields: amountField,
    prepareCommandPayload: ({ amount }) => {
      const read = readAmount(amount);
      if ("error" in read) throw fieldError("amount", read.error);
      if (compareAmounts(read.value, max) > 0) {
        throw fieldError("amount", text.tooMuch(money(max)));
      }
      return read.value;
    },
    onSubmitCommand: async (amount, operationId) => {
      try {
        return await mutation.mutateAsync({ amount, operationId });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 409) throw error;
        if (error.code === "supplier_invoice_registered_by_payer") {
          setRejected(true);
          onStale();
          throw explainedConflict(text.ownInvoice);
        }
        const day =
          [todayInSantoDomingo(), payment.payment_date, invoice.invoice_date].sort().at(-1) ?? "";
        const closed =
          error.code === "period_not_open" ||
          (await readObstacles(financeApi, membership, { day, currency: "DOP" }).catch(() => []))
            .length > 0;
        if (closed) throw explainedConflict(text.periodClosed);
        setRejected(true);
        onStale();
        throw explainedConflict(text.conflict);
      }
    },
    onSuccess: ({ amount }) => onApplied(amount),
  });

  const { errors, submitCount } = controller.form.formState;
  const bodyRef = useErrorFocus<HTMLDivElement>(submitCount);
  const field = controller.form.register("amount");
  const typed = readAmount(controller.form.watch("amount"));
  const amount = "value" in typed && compareAmounts(typed.value, max) <= 0 ? typed.value : null;
  const close = () => {
    if (controller.uncertain) onStale();
    onClose();
  };
  const side = (label: string, left: string): ReactNode => (
    <div>
      <dt>{label}</dt>
      <dd>
        {text.now} <span className="tabular-amount">{money(left)}</span>
      </dd>
      <dd>
        {text.after}{" "}
        <strong className="tabular-amount">
          {amount ? money(subtractAmount(left, amount)) : "—"}
        </strong>
      </dd>
    </div>
  );

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={text.title(paymentLabel, invoiceLabel)}
      description={text.description}
      pending={controller.pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div ref={bodyRef}>
        <ValidatedForm controller={controller} className="story-stack">
          <div className="field">
            <FormField
              label={text.amount}
              required
              inputMode="decimal"
              autoComplete="off"
              className="amount-input"
              disabled={controller.pending || rejected}
              hint={text.hint(money(max))}
              error={errors.amount?.message}
              {...field}
              ref={(node) => {
                field.ref(node);
                inputRef.current = node;
              }}
            />
            <div className="actions">
              <Button
                disabled={controller.pending || rejected}
                onClick={() => {
                  controller.form.setValue("amount", max, { shouldDirty: true });
                  controller.form.clearErrors("amount");
                }}
              >
                {text.useMax(money(max))}
              </Button>
            </div>
          </div>
          <dl className="application-balance" aria-live="polite">
            {side(text.paymentLeft(paymentLabel), paymentLeft)}
            {side(text.invoiceLeft(invoiceLabel), invoice.balance)}
          </dl>
          <div className="actions dialog-actions">
            <Button onClick={close} disabled={controller.pending}>
              {rejected ? es.finance.actions.close : es.catalog.actions.cancelForm}
            </Button>
            {!rejected && (
              <Button
                type="submit"
                variant="primary"
                pending={controller.pending}
                pendingLabel={es.patterns.form.submitting}
              >
                {text.submit}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}

/** Shows payment, invoice, amount, reason, and before/after balances before deciding a release. */
export function SupplierApplicationReleaseDialog({
  financeApi,
  membership,
  csrfToken,
  approval,
  canDecide,
  waitingReason,
  onDecided,
  onStale,
  onClose,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  approval: ReviewableApproval;
  canDecide: boolean;
  waitingReason: string | null;
  onDecided: (message: string) => void;
  onStale: () => void;
  onClose: () => void;
}) {
  const [errorMessage, setErrorMessage] = useState("");
  const detailQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "supplier-application-release-review",
      approval.id,
    ),
    queryFn: async ({ signal }) => {
      const affected = await financeApi.getSupplierApplications(membership, approval.id, signal);
      const item = affected[0];
      if (!item) throw new Error(reviewCopy.error);
      const [payment, applicationsPage, invoiceBalances] = await Promise.all([
        financeApi.getSupplierPayment(membership, item.payment_id, signal),
        financeApi.listSupplierApplications(
          membership,
          { payment_id: item.payment_id, page: 1 },
          signal,
        ),
        financeApi.listSupplierInvoiceBalances(membership, { invoice_id: item.invoice_id }, signal),
      ]);
      const invoice = invoiceBalances.data[0] ?? null;
      return {
        item,
        payment,
        unapplied: applicationsPage.remaining_amount,
        invoiceBalance: invoice ? invoice.balance : null,
        invoiceNumber: item.invoice_number ?? invoice?.number ?? suppliersCopy.undocumented,
        invoiceDate: item.invoice_date,
      };
    },
    staleTime: 0,
  });

  const mutation = useMutation({
    mutationFn: (vars: { decision: "approved" | "rejected"; operationId: string }) =>
      financeApi.decideApproval(membership, csrfToken, approval.id, {
        operation_id: vars.operationId,
        expected_revision: approval.revision,
        decision: vars.decision,
      }),
  });

  const command = useIdempotentCommand<"approved" | "rejected", FinanceApprovalRequest>(
    async (decision, operationId) => {
      try {
        return await mutation.mutateAsync({ decision, operationId });
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 409) {
          onStale();
          throw explainedConflict(approvalsCopy.conflict);
        }
        throw error;
      }
    },
  );

  const runDecision = async (decision: "approved" | "rejected") => {
    setErrorMessage("");
    try {
      const outcome = await command.submit(decision);
      if (outcome.status === "succeeded") {
        onDecided(approvalsCopy.decided[decision](approval.subject));
      }
    } catch (error) {
      if (command.isUncertainFor(decision) && isUncertainWriteOutcome(error)) return;
      setErrorMessage(error instanceof Error ? error.message : approvalsCopy.conflict);
    }
  };

  const retryOriginal = async () => {
    setErrorMessage("");
    const original = command.uncertainOriginalPayload;
    if (!original) return;
    try {
      const outcome = await command.retryOriginal();
      if (outcome?.status === "succeeded") {
        onDecided(approvalsCopy.decided[original](approval.subject));
      }
    } catch (error) {
      if (command.isUncertainFor(original) && isUncertainWriteOutcome(error)) return;
      setErrorMessage(error instanceof Error ? error.message : approvalsCopy.conflict);
    }
  };

  const close = () => {
    if (command.uncertain) onStale();
    onClose();
  };

  const detail = detailQuery.data;
  const currency = detail?.payment.currency ?? "";
  const money = (amount: string) => formatAmount(amount, currency);

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={reviewCopy.title(approval.subject)}
      description={reviewCopy.description}
      pending={command.pending}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div className="story-stack">
        {command.uncertain && (
          <UncertainOperationBanner
            blockedByEdit={command.blockedByUncertain}
            pending={command.pending}
            onRetryOriginal={() => void retryOriginal()}
            onDiscard={() => {
              command.discardUncertain();
              onStale();
            }}
          />
        )}
        {errorMessage && (
          <p className="error" role="alert">
            {errorMessage}
          </p>
        )}
        {detailQuery.isPending ? (
          <StatePanel kind="loading" title={reviewCopy.loading} />
        ) : !detail ? (
          <StatePanel
            kind="error"
            title={reviewCopy.error}
            description={detailQuery.error?.message}
            onRetry={() => void detailQuery.refetch()}
          />
        ) : (
          <>
            <dl className="context-details">
              <dt>{reviewCopy.payment}</dt>
              <dd>
                <PaymentLink id={detail.payment.id}>
                  {detail.payment.entry_number ?? detail.payment.id} ·{" "}
                  {formatCalendarDate(detail.payment.payment_date)}
                </PaymentLink>{" "}
                · {detail.payment.supplier.name}
              </dd>
              <dt>{reviewCopy.invoice}</dt>
              <dd>
                <InvoiceLink id={detail.item.invoice_id}>
                  {detail.invoiceNumber} · {formatCalendarDate(detail.invoiceDate)}
                </InvoiceLink>
              </dd>
              <dt>{reviewCopy.amount}</dt>
              <dd>
                <strong>{money(detail.item.amount)}</strong>
              </dd>
              <dt>{reviewCopy.requestedBy}</dt>
              <dd>
                {formatCatalogActorLabel(approval.requested_by_user_id, approval.requested_by_name)}
              </dd>
              <dt>{reviewCopy.reason}</dt>
              <dd>{approval.reason}</dd>
            </dl>

            <section className="editor" aria-label={reviewCopy.balancesTitle}>
              <h3>{reviewCopy.balancesTitle}</h3>
              <dl className="application-balance">
                <div>
                  <dt>{reviewCopy.paymentBalance}</dt>
                  <dd>
                    {reviewCopy.now}{" "}
                    <span className="tabular-amount">{money(detail.unapplied)}</span>
                  </dd>
                  {approval.status === "pending" && (
                    <dd>
                      {reviewCopy.ifApproved}{" "}
                      <strong className="tabular-amount">
                        {money(sumAmounts([detail.unapplied, detail.item.amount]))}
                      </strong>
                    </dd>
                  )}
                </div>
                <div>
                  <dt>{reviewCopy.invoiceBalance}</dt>
                  <dd>
                    {reviewCopy.now}{" "}
                    <span className="tabular-amount">
                      {detail.invoiceBalance !== null
                        ? money(detail.invoiceBalance)
                        : reviewCopy.unavailable}
                    </span>
                  </dd>
                  {approval.status === "pending" && (
                    <dd>
                      {reviewCopy.ifApproved}{" "}
                      <strong className="tabular-amount">
                        {detail.invoiceBalance !== null
                          ? money(sumAmounts([detail.invoiceBalance, detail.item.amount]))
                          : reviewCopy.unavailable}
                      </strong>
                    </dd>
                  )}
                </div>
              </dl>
              {approval.status === "pending" && detail.invoiceBalance === null && (
                <p className="help">{reviewCopy.invoiceBalanceMissing}</p>
              )}
              {approval.status === "pending" && <p className="help">{reviewCopy.ifRejected}</p>}
            </section>
          </>
        )}
        <div className="actions dialog-actions">
          <Button onClick={close} disabled={command.pending}>
            {es.finance.actions.close}
          </Button>
          {approval.status === "pending" &&
            (canDecide ? (
              <>
                <Button
                  disabled={command.pending || command.uncertain || !detail}
                  onClick={() => void runDecision("rejected")}
                >
                  {approvalsCopy.actions.rejected}
                </Button>
                <Button
                  variant="primary"
                  pending={command.pending}
                  disabled={command.uncertain || !detail || detail.invoiceBalance === null}
                  onClick={() => void runDecision("approved")}
                >
                  {approvalsCopy.actions.approved}
                </Button>
              </>
            ) : (
              waitingReason && <span className="help">{waitingReason}</span>
            ))}
        </div>
      </div>
    </FormDialog>
  );
}
