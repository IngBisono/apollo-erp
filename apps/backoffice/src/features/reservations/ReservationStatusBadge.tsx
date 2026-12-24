import type { Reservation } from "../../api/reservations-api";
import { es } from "../../i18n/es";

export function ReservationStatusBadge({ status }: { status: Reservation["status"] }) {
  return (
    <span className={`badge ${status === "active" ? "badge-active" : "badge-inactive"}`}>
      {es.reservations.statusNames[status]}
    </span>
  );
}
