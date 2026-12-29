import { Link } from "@tanstack/react-router";
import type { FinanceTreasuryRequest } from "../../api/finance-api";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";

const copy = es.finance.request;

/** Who asked for something, why, who decided it and the entry that it posted. */
export function RequestDetails({
  request,
  entryLabel = copy.entry,
}: {
  request: Omit<FinanceTreasuryRequest, "status" | "approval_id" | "approval_revision">;
  entryLabel?: string;
}) {
  return (
    <dl className="context-details">
      <dt>{es.finance.reason.label}</dt>
      <dd>{request.reason}</dd>
      <dt>{copy.requestedBy}</dt>
      <dd>
        {formatCatalogActorLabel(request.requested_by_user_id, request.requested_by_name)},{" "}
        {formatCatalogInstant(request.requested_at)}
      </dd>
      {request.decided_by_user_id !== null && request.decided_at !== null && (
        <>
          <dt>{copy.decidedBy}</dt>
          <dd>
            {formatCatalogActorLabel(request.decided_by_user_id, request.decided_by_name)},{" "}
            {formatCatalogInstant(request.decided_at)}
          </dd>
        </>
      )}
      {request.entry_date && (
        <>
          <dt>{copy.date}</dt>
          <dd>{formatCalendarDate(request.entry_date)}</dd>
        </>
      )}
      {request.entry_id && (
        <>
          <dt>{entryLabel}</dt>
          <dd>
            <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: request.entry_id }}>
              {request.number}
            </Link>
          </dd>
        </>
      )}
    </dl>
  );
}
