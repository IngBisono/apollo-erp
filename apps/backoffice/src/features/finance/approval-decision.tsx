import { Check, X } from "lucide-react";
import type { RefObject } from "react";
import type { FinanceApi, FinanceApprovalListItem } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { es } from "../../i18n/es";
import { formatCatalogActorLabel } from "../catalog/catalog-format";
import { canChangeFinance } from "./finance-helpers";
import { useFinanceAction } from "./finance-shared";

const copy = es.finance.approvals;
export const DECIDE = ["finance.refund", "approvals.manager"] as const;

type Request = Pick<
  FinanceApprovalListItem,
  "id" | "revision" | "status" | "reason" | "requested_by_user_id" | "requested_by_name"
> & { what: string };
type Decision = { id: string; request: Request; decision: "approved" | "rejected" };

/** Approving or rejecting what another person asked for, from the list or from the whole document. */
export function useApprovalDecision({
  financeApi,
  membership,
  csrfToken,
  userId,
  headingRef,
  conflictMessage = copy.conflict,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  userId: number;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  conflictMessage?: string;
}) {
  const canDecide = canChangeFinance(membership, ...DECIDE);
  const action = useFinanceAction<Decision>({
    membership,
    headingRef,
    run: ({ request, decision }, operationId) =>
      financeApi.decideApproval(membership, csrfToken, request.id, {
        operation_id: operationId,
        expected_revision: request.revision,
        decision,
      }),
    conflictMessage,
    successNotice: ({ request, decision }) => copy.decided[decision](request.what),
  });
  const target = action.target;

  /** Why this person cannot decide, or null when they can. */
  const waiting = (request: Pick<Request, "requested_by_user_id">) =>
    // The server recognizes the person, not the membership: whoever asked can never decide.
    request.requested_by_user_id === userId ? copy.ownRequest : canDecide ? null : copy.waiting;

  return {
    waiting,
    feedback: action.feedback,
    controls(request: Request, { blocked = false } = {}) {
      if (request.status !== "pending") return null;
      const reason = waiting(request);
      if (reason) return <span className="help">{reason}</span>;
      return (
        <div className="catalog-row-actions">
          {(["approved", "rejected"] as const).map((decision) => (
            <Button
              key={decision}
              disabled={action.locked || (blocked && decision === "approved")}
              onClick={(event) =>
                action.request({ id: request.id, request, decision }, event.currentTarget)
              }
            >
              {decision === "approved" ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
              {copy.actions[decision]}
            </Button>
          ))}
        </div>
      );
    },
    dialog: target && (
      <ConfirmDialog
        open
        onOpenChange={(open) => {
          if (!open) action.cancel();
        }}
        title={copy.confirmTitle[target.decision](target.request.what)}
        description={copy.confirmDescription[target.decision](
          formatCatalogActorLabel(
            target.request.requested_by_user_id,
            target.request.requested_by_name,
          ),
          target.request.reason,
        )}
        confirmLabel={copy.actions[target.decision]}
        tone={target.decision === "rejected" ? "danger" : "default"}
        pending={action.pending}
        onConfirm={action.confirm}
      />
    ),
  };
}
