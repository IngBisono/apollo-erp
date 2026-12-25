import { useQuery } from "@tanstack/react-query";
import { Check, ClipboardCheck, X } from "lucide-react";
import type { RefObject } from "react";
import type { FinanceApi, FinanceApprovalListItem } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { canChangeFinance, describeApproval } from "./finance-helpers";
import { FinancePageFrame, useFinanceAction } from "./finance-shared";

const copy = es.finance.approvals;
const DECIDE = ["finance.refund", "approvals.manager"] as const;

type Search = FinanceUrlSearch<"approvals">;
type Decision = {
  id: string;
  request: FinanceApprovalListItem;
  decision: "approved" | "rejected";
};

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
  const canDecide = canChangeFinance(membership, ...DECIDE);
  const status = search.status === "all" ? undefined : search.status;
  const approvalsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "approvals", search.status, search.page),
    queryFn: ({ signal }) =>
      financeApi.listApprovals(membership, { status, page: search.page }, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });

  const action = useFinanceAction<Decision>({
    membership,
    headingRef,
    run: ({ request, decision }, operationId) =>
      financeApi.decideApproval(membership, csrfToken, request.id, {
        operation_id: operationId,
        expected_revision: request.revision,
        decision,
      }),
    conflictMessage: copy.conflict,
    successNotice: ({ request, decision }) => copy.decided[decision](describeApproval(request)),
  });

  const actionCell = (request: FinanceApprovalListItem) => {
    if (request.status !== "pending") return null;
    // The server recognizes the person, not the membership: whoever asked can never decide.
    if (request.requested_by_user_id === userId) {
      return <span className="help">{copy.ownRequest}</span>;
    }
    if (!canDecide) return <span className="help">{copy.waiting}</span>;
    return (
      <div className="catalog-row-actions">
        {(["approved", "rejected"] as const).map((decision) => (
          <Button
            key={decision}
            disabled={action.locked}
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

  const target = action.target;
  return (
    <FinancePageFrame
      current="approvals"
      membership={membership}
      writeCapabilities={DECIDE}
      readOnlyNotice={copy.readOnlyNotice}
      headingRef={headingRef}
    >
      {action.feedback}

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

      {target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) action.cancel();
          }}
          title={copy.confirmTitle[target.decision](describeApproval(target.request))}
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
      )}
    </FinancePageFrame>
  );
}
