import { Link } from "@tanstack/react-router";
import { ArrowLeft, Ban, CirclePause, RotateCcw } from "lucide-react";
import type { RefObject } from "react";
import type { Reservation } from "../../api/reservations-api";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";

const copy = es.reservations.lifecycle;

function ReactivateLink({ reservationId }: { reservationId: string }) {
  return (
    <Link
      to="/app/reservaciones/$reservationId/reactivar"
      params={{ reservationId }}
      className="button-link"
    >
      <RotateCcw aria-hidden="true" />
      {copy.reactivate}
    </Link>
  );
}

export function ReservationDetailStatusNotice({ status }: Pick<Reservation, "status">) {
  if (status === "active") return null;
  const suspended = status === "suspended";
  const Icon = suspended ? CirclePause : Ban;
  return (
    <div className="status lab-notice">
      <p className="state-title notice-title">
        <Icon aria-hidden="true" />
        {suspended ? copy.suspendedDetailTitle : copy.cancelledDetailTitle}
      </p>
      <p>{suspended ? copy.suspendedDetailDescription : copy.cancelledDetailDescription}</p>
    </div>
  );
}

/** States what saving will do: rescheduling, or editing without reactivating. */
export function ReservationFormStatusNotice({
  reservation,
  reactivate,
  canReactivate,
}: {
  reservation: Reservation | null;
  reactivate: boolean;
  canReactivate: boolean;
}) {
  if (reservation?.status !== "suspended") return null;
  return (
    <div className="status lab-notice">
      <p className="state-title">
        {reactivate ? copy.reactivateNoticeTitle : copy.editSuspendedTitle}
      </p>
      <p>{reactivate ? copy.reactivateNotice[reservation.type] : copy.editSuspendedDescription}</p>
      {!reactivate && canReactivate && <ReactivateLink reservationId={reservation.id} />}
    </div>
  );
}

/** Replaces the form when the current validity does not allow it. */
export function ReservationFormBlocked({
  reservation,
  reactivate,
  headingRef,
}: {
  reservation: Reservation;
  reactivate: boolean;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const cancelled = reservation.status === "cancelled";
  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.reservations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {reactivate
              ? copy.reactivateHeading(reservation.code)
              : es.reservations.form.editHeading(reservation.code)}
          </h1>
        </div>
      </div>
      <StatePanel
        kind="empty"
        title={reactivate ? copy.cannotReactivateTitle : copy.cannotEditTitle}
        description={cancelled ? copy.cannotReactivateCancelled : copy.cannotReactivateActive}
      />
      <div className="actions">
        <Link
          to="/app/reservaciones/$reservationId"
          params={{ reservationId: reservation.id }}
          className="button-link"
        >
          <ArrowLeft aria-hidden="true" />
          {es.reservations.actions.backToDetail}
        </Link>
      </div>
    </div>
  );
}
