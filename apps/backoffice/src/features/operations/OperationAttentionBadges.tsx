import { type AlertCircle, AlertOctagon, AlertTriangle, Clock, UserX } from "lucide-react";
import type { OperationAttentionFlag } from "../../api/operations-api";
import { es } from "../../i18n/es";
import { formatOperationAttentionLabel } from "./operations-helpers";

const attentionIcons: Record<OperationAttentionFlag, typeof AlertCircle> = {
  unassigned: UserX,
  route_changed: AlertTriangle,
  resource_conflict: AlertTriangle,
  unregularized: AlertTriangle,
  next_60: Clock,
  next_120: Clock,
  overdue: AlertOctagon,
};

const attentionClassNames: Record<OperationAttentionFlag, string> = {
  unassigned: "badge badge-inactive",
  route_changed: "badge badge-attention-warn",
  resource_conflict: "badge badge-attention-warn",
  unregularized: "badge badge-attention-warn",
  next_60: "badge badge-attention-warn",
  next_120: "badge",
  overdue: "badge badge-attention-danger",
};

export function OperationAttentionBadges({
  attention,
}: {
  attention: readonly OperationAttentionFlag[];
}) {
  const visibleAttention = attention.includes("overdue")
    ? attention.filter((flag) => flag !== "next_60" && flag !== "next_120")
    : attention;

  if (visibleAttention.length === 0) {
    return <span className="muted">{es.operations.attention.none}</span>;
  }

  return (
    <div className="operation-attention-list">
      {visibleAttention.map((flag) => {
        const Icon = attentionIcons[flag];
        return (
          <span key={flag} className={attentionClassNames[flag]}>
            <Icon aria-hidden="true" />
            <span>{formatOperationAttentionLabel(flag)}</span>
          </span>
        );
      })}
    </div>
  );
}
