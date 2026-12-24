import type { Membership } from "../../api/identity-response";
import type {
  Reservation,
  ReservationRoute,
  ReservationSnapshot,
  ReservationStatus,
} from "../../api/reservations-api";
import { hasCapability } from "../../app/navigation";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import {
  ApiRequestError,
  isReservationLifecycleConflictError,
  type ReservationRateConflictCode,
} from "../../lib/server-errors";
import {
  buildReservationConflictComparison,
  excursionSnapshotFields,
  formatPassengersCompact,
  formatReservationRateChoiceLabel,
  type ReservationConflictComparisonResolvers,
  type ReservationRevisionBody,
  reservationToFormValues,
} from "./reservation-helpers";
import {
  extractSantoDomingoDateTime,
  formatSantoDomingoDateTime,
  todayInSantoDomingo,
} from "./santo-domingo-time";

const copy = es.reservations.lifecycle;
const restoreCopy = es.reservations.restore;

/** Provisional pending owner decision on who restores versions and when a reason is required. */
export const RESTORE_REASON_REQUIRED = false;

/** Validity changes confirmed in a dialog. Reactivating goes through the edit form instead. */
export type ReservationStatusAction = "suspend" | "cancel";

export function canRestoreReservations(membership: Membership): boolean {
  return hasCapability(membership, "reservations.write");
}

export function statusActionApplies(
  action: ReservationStatusAction,
  status: ReservationStatus,
): boolean {
  return action === "suspend" ? status === "active" : status !== "cancelled";
}

export function canReactivateReservations(membership: Membership): boolean {
  return (
    hasCapability(membership, "reservations.suspend") &&
    hasCapability(membership, "reservations.write")
  );
}

export function availableStatusActions(membership: Membership, status: ReservationStatus) {
  return {
    suspend:
      statusActionApplies("suspend", status) && hasCapability(membership, "reservations.suspend"),
    reactivate: status === "suspended" && canReactivateReservations(membership),
    cancel:
      statusActionApplies("cancel", status) && hasCapability(membership, "reservations.cancel"),
  };
}

export function statusActionErrorMessage(
  action: ReservationStatusAction,
  error: ApiRequestError,
): string | null {
  if (error.status !== 409) return null;
  if (error.code === "service_in_progress") {
    return action === "suspend"
      ? copy.conflicts.suspend_in_progress
      : copy.conflicts.cancel_in_progress;
  }
  if (error.code === "reservation_cancelled" || error.code === "invalid_status_change") {
    return copy.conflicts[error.code];
  }
  return null;
}

/** Explains a lifecycle rejection of the form, next to the affected date whenever it is known. */
export function lifecycleFormError(
  error: unknown,
  body: ReservationRevisionBody,
): ApiRequestError | null {
  if (!isReservationLifecycleConflictError(error)) return null;
  const dates =
    body.type === "excursion"
      ? [{ field: "excursion.service_date", date: body.excursion.service_date }]
      : body.routes.map((route, index) => ({
          field: `routes.${index}.date`,
          date: extractSantoDomingoDateTime(route.scheduled_at)?.date ?? "",
        }));
  let message: string;
  let fields: string[] = [];
  if (error.code === "reschedule_required") {
    message = copy.conflicts.reschedule_required[body.type];
    // With several routes any of them can change, so no single field is at fault.
    if (dates.length === 1) fields = [dates[0].field];
  } else if (error.code === "service_date_past") {
    const today = todayInSantoDomingo();
    fields = dates.filter(({ date }) => date < today).map(({ field }) => field);
    message = fields.length ? copy.conflicts.service_date_past : copy.conflicts.service_dates_past;
  } else {
    message = copy.conflicts[error.code];
  }
  return new ApiRequestError(409, error.code, message, {
    uncertain: false,
    fieldErrors: fields.length
      ? Object.fromEntries(fields.map((field) => [field, message]))
      : undefined,
  });
}

/** Routes whose rate choice the server may have rejected. Reactivating re-selects kept rates. */
export function routesWithRejectedRate(
  code: Exclude<ReservationRateConflictCode, "service_in_progress">,
  routes: readonly { id?: string; rate: { choice: string } }[],
  savedRoutes: ReadonlyMap<string, ReservationRoute>,
  reactivate: boolean,
): number[] {
  const rejected = {
    rate_available: "pending",
    rate_changed: "authorized",
    rate_selection_required: "keep",
  }[code];
  return routes.flatMap((route, index) => {
    const saved = route.id ? savedRoutes.get(route.id) : undefined;
    const reselected =
      reactivate && route.rate.choice === "keep" && (saved?.rate ? "authorized" : "pending");
    return route.rate.choice === rejected || reselected === rejected ? [index] : [];
  });
}

export function statusComparison(
  server: Reservation,
  previous: Reservation,
): ConflictFieldComparison[] {
  return server.status === previous.status
    ? []
    : [
        {
          label: es.reservations.statusLabel,
          serverValue: es.reservations.statusNames[server.status],
          draftValue: es.reservations.statusNames[previous.status],
        },
      ];
}

function serviceSummary(reservation: Reservation): string {
  if (reservation.type === "excursion") {
    const { excursion_name, service_date, shift_name, shift_time } = reservation.excursion;
    return `${excursion_name} · ${formatCalendarDate(service_date)} · ${shift_name} · ${shift_time}`;
  }
  const unavailable = es.reservations.unavailableLabel;
  return reservation.routes
    .map(
      (route) =>
        `${route.origin_name ?? unavailable} → ${route.destination_name ?? unavailable} · ${formatSantoDomingoDateTime(route.scheduled_at)}`,
    )
    .join("; ");
}

/** What changed since the dialog opened, limited to what matters for the decision. */
export function reservationSummaryComparison(
  server: Reservation,
  previous: Reservation,
): ConflictFieldComparison[] {
  const values = (reservation: Reservation) => [
    reservation.holder_name,
    formatPassengersCompact(reservation.adults, reservation.children, reservation.infants),
    serviceSummary(reservation),
  ];
  const before = values(previous);
  const after = values(server);
  const labels = [
    es.reservations.columns.holder,
    es.reservations.columns.passengers,
    es.reservations.columns.service,
  ];
  return [
    ...statusComparison(server, previous),
    ...labels.flatMap((label, index) =>
      before[index] === after[index]
        ? []
        : [{ label, serverValue: after[index], draftValue: before[index] }],
    ),
  ];
}

export function buildReservationRestoreComparison(
  current: Reservation,
  target: ReservationSnapshot,
  resolvers: ReservationConflictComparisonResolvers,
): readonly ConflictFieldComparison[] {
  const draft = reservationToFormValues(target as Reservation);
  if (target.type === "excursion") {
    return buildReservationConflictComparison(draft, current, resolvers, {
      excursionFields: new Map(excursionSnapshotFields(target.excursion, resolvers)),
    });
  }
  return buildReservationConflictComparison(draft, current, resolvers, {
    draftRateLabels: target.routes.map((route) => formatReservationRateChoiceLabel(route.rate)),
  });
}

export function restoreActionErrorMessage(error: ApiRequestError): {
  message: string;
  offerEdit: boolean;
  terminal: boolean;
} | null {
  if (error.status === 409) {
    if (error.code === "reservation_cancelled" || error.code === "invalid_restore_source") {
      return {
        message: restoreCopy.errors[error.code],
        offerEdit: false,
        terminal: true,
      };
    }
    if (
      error.code === "rate_changed" ||
      error.code === "rate_available" ||
      error.code === "rate_selection_required" ||
      error.code === "excursion_unavailable" ||
      error.code === "service_in_progress"
    ) {
      return {
        message: restoreCopy.errors[error.code],
        offerEdit: true,
        terminal: false,
      };
    }
    return null;
  }
  if (error.status === 422) {
    const fields = error.fieldErrors ?? {};
    if (Object.keys(fields).length === 1 && "reason" in fields) {
      return null;
    }
    if ("excursion.shift_id" in fields) {
      return { message: restoreCopy.errors.shiftInvalid, offerEdit: true, terminal: false };
    }
    if ("excursion.lodging_id" in fields) {
      return { message: restoreCopy.errors.lodgingInvalid, offerEdit: true, terminal: false };
    }
    if ("excursion.supplier_id" in fields) {
      return { message: restoreCopy.errors.supplierInvalid, offerEdit: true, terminal: false };
    }
    if ("email" in fields) {
      return { message: restoreCopy.errors.contactInvalid, offerEdit: true, terminal: false };
    }
    return { message: restoreCopy.errors.invalidReference, offerEdit: true, terminal: false };
  }
  return null;
}
