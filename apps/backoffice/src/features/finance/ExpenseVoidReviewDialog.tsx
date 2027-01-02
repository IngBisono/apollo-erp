import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { FinanceApi, FinanceApprovalListItem } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { StatePanel } from "../../components/StatePanel";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { isUncertainWriteOutcome, useIdempotentCommand } from "../../lib/idempotency";
import { ApiRequestError } from "../../lib/server-errors";
import { formatCatalogActorLabel } from "../catalog/catalog-format";
import { explainedConflict, formatAmount } from "./finance-helpers";
import { ReservationCode } from "./finance-shared";
import { boxName } from "./treasury-shared";

const approvalsCopy = es.finance.approvals;
const dialogCopy = approvalsCopy.expenseVoidDialog;
const expensesCopy = es.finance.expenses;

/** Review dialog in Approvals showing full expense details before approving or rejecting a void request. */
export function ExpenseVoidReviewDialog({
  financeApi,
  membership,
  csrfToken,
  approval,
  canDecide,
  waitingReason,
  onStale,
  onDecided,
  onClose,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  approval: FinanceApprovalListItem;
  canDecide: boolean;
  waitingReason: string | null;
  onStale: () => void;
  onDecided: (message: string) => void;
  onClose: () => void;
}) {
  const [errorMessage, setErrorMessage] = useState("");
  const expenseQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "expense", approval.subject_id),
    queryFn: ({ signal }) => financeApi.getExpense(membership, approval.subject_id, signal),
    staleTime: 0,
  });

  const mutation = useMutation({
    mutationFn: ({
      decision,
      operationId,
    }: {
      decision: "approved" | "rejected";
      operationId: string;
    }) =>
      financeApi.decideApproval(membership, csrfToken, approval.id, {
        operation_id: operationId,
        expected_revision: approval.revision,
        decision,
      }),
  });

  const command = useIdempotentCommand<"approved" | "rejected", unknown>(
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

  const expense = expenseQuery.data;

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={dialogCopy.title(approval.subject)}
      description={dialogCopy.description}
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
        {expenseQuery.isPending ? (
          <StatePanel kind="loading" title={dialogCopy.loading} />
        ) : !expense ? (
          <StatePanel
            kind="error"
            title={dialogCopy.error}
            description={expenseQuery.error?.message}
            onRetry={() => void expenseQuery.refetch()}
          />
        ) : (
          <>
            <dl className="context-details">
              <dt>{expensesCopy.columns.number}</dt>
              <dd>
                <Link to="/app/finanzas/gastos/$expenseId" params={{ expenseId: expense.id }}>
                  {expense.number}
                </Link>
              </dd>
              <dt>{expensesCopy.columns.date}</dt>
              <dd>{formatCalendarDate(expense.expense_date)}</dd>
              <dt>{expensesCopy.columns.category}</dt>
              <dd>{expensesCopy.categories[expense.category]}</dd>
              <dt>{expensesCopy.form.description}</dt>
              <dd>{expense.description ?? expensesCopy.noDescription}</dd>
              <dt>{expensesCopy.columns.recipient}</dt>
              <dd>{expense.recipient}</dd>
              <dt>{expensesCopy.box}</dt>
              <dd>
                {boxName({
                  branch_id: expense.branch_id,
                  type: expense.method === "cash" ? "cash" : "bank",
                  currency: expense.currency,
                })}
              </dd>
              <dt>{expensesCopy.columns.amount}</dt>
              <dd>
                <strong>{formatAmount(expense.amount, expense.currency)}</strong>
              </dd>
              <dt>{expensesCopy.columns.receipt}</dt>
              <dd>
                {expense.without_receipt ? (
                  <div className="place-name-cell">
                    <span className="badge badge-inactive">{expensesCopy.noReceiptBadge}</span>
                    <span>{expense.no_receipt_reason}</span>
                  </div>
                ) : (
                  `${expense.merchant} · ${expense.receipt_number}`
                )}
              </dd>
              {expense.reservation_id && expense.reservation_code && (
                <>
                  <dt>{expensesCopy.reservation}</dt>
                  <dd>
                    <ReservationCode
                      membership={membership}
                      id={expense.reservation_id}
                      code={expense.reservation_code}
                    />
                  </dd>
                </>
              )}
              <dt>{dialogCopy.requestedBy}</dt>
              <dd>
                {formatCatalogActorLabel(approval.requested_by_user_id, approval.requested_by_name)}
              </dd>
              <dt>{dialogCopy.reason}</dt>
              <dd>{approval.reason}</dd>
            </dl>
            {approval.status === "pending" && (
              <>
                <p className="help">{dialogCopy.ifApproved}</p>
                <p className="help">{dialogCopy.ifRejected}</p>
              </>
            )}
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
                  disabled={command.pending || command.uncertain}
                  onClick={() => void runDecision("rejected")}
                >
                  {approvalsCopy.actions.rejected}
                </Button>
                <Button
                  variant="primary"
                  pending={command.pending}
                  disabled={command.uncertain || !expense}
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
