import type {
  ReservationCalendarService,
  ReservationServiceOperationalState,
} from "../../api/reservations-api";
import { es } from "../../i18n/es";
import { formatTransferModeLabel } from "../catalog/rates-helpers";

const copy = es.reservations.calendar;

export function calendarServiceKey(service: ReservationCalendarService): string {
  return service.type === "transfer"
    ? `${service.reservation_id}:${service.route_id}`
    : service.reservation_id;
}

export function CalendarServiceSummary({ service }: { service: ReservationCalendarService }) {
  if (service.type === "transfer") {
    const unavailable = es.reservations.unavailableLabel;
    return (
      <div className="place-name-cell">
        <strong>
          {service.origin_name ?? unavailable} → {service.destination_name ?? unavailable}
        </strong>
        <span>
          {es.reservations.routes.kinds[service.kind]} · {formatTransferModeLabel(service.mode)}
        </span>
      </div>
    );
  }
  const { time, location, pending } = service.pickup;
  const pickup = [pending && es.reservations.excursion.pickupPending, time, location]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="place-name-cell">
      <strong>{service.excursion_name}</strong>
      <span>{copy.shift(service.shift_name)}</span>
      <span>{pending ? pickup : copy.pickup(pickup)}</span>
    </div>
  );
}

export function CalendarOperationalState({ state }: { state: ReservationServiceOperationalState }) {
  if (state.mission === "none") return <span className="muted">{copy.noMission}</span>;
  const status = `${es.operations.planningStatuses[state.planning_status]} · ${es.operations.executionStatuses[state.execution_status]}`;
  return state.mission === "open" ? (
    <span>{status}</span>
  ) : (
    <div className="place-name-cell">
      <span>{copy.withdrawn}</span>
      <span className="help">{copy.lastState(status)}</span>
    </div>
  );
}

export function CalendarRateStatus({
  status,
}: {
  status: ReservationCalendarService["rate_status"];
}) {
  return (
    <span className={status === "authorized" ? "badge badge-active" : "badge badge-inactive"}>
      {status === "authorized"
        ? es.reservations.pricing.rateAuthorized
        : es.reservations.pricing.ratePendingBadge}
    </span>
  );
}
