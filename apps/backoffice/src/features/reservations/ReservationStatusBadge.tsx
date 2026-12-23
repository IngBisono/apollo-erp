import { Ban, CircleCheck, CirclePause } from "lucide-react";
import type { ReservationStatus } from "../../api/reservations-api";
import { es } from "../../i18n/es";

const presentation = {
  active: { Icon: CircleCheck, className: "badge badge-active" },
  suspended: { Icon: CirclePause, className: "badge badge-attention-warn" },
  cancelled: { Icon: Ban, className: "badge badge-attention-danger" },
} as const;

export function ReservationStatusBadge({ status }: { status: ReservationStatus }) {
  const { Icon, className } = presentation[status];
  return (
    <span className={className}>
      <Icon aria-hidden="true" />
      {es.reservations.statusNames[status]}
    </span>
  );
}
