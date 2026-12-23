import { Link } from "@tanstack/react-router";
import { Ban, CirclePause, RotateCcw } from "lucide-react";
import type { Membership } from "../../api/identity-response";
import type { Reservation } from "../../api/reservations-api";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { availableStatusActions, type ReservationStatusAction } from "./reservation-lifecycle";

const copy = es.reservations.lifecycle;

export type RequestStatusAction = (
  action: ReservationStatusAction,
  reservation: Reservation,
  trigger: HTMLElement,
) => void;

export function ReservationStatusActions({
  reservation,
  membership,
  onRequest,
  nameWithCode = false,
}: {
  reservation: Reservation;
  membership: Membership;
  onRequest: RequestStatusAction;
  /** Tells repeated controls apart in a table. */
  nameWithCode?: boolean;
}) {
  const available = availableStatusActions(membership, reservation.status);
  const name = (label: string) => (nameWithCode ? `${label} ${reservation.code}` : undefined);
  return (
    <>
      {available.reactivate && (
        <Link
          to="/app/reservaciones/$reservationId/reactivar"
          params={{ reservationId: reservation.id }}
          className="button-link"
          aria-label={name(copy.reactivate)}
        >
          <RotateCcw aria-hidden="true" />
          {copy.reactivate}
        </Link>
      )}
      {available.suspend && (
        <Button
          aria-label={name(copy.suspend)}
          aria-haspopup="dialog"
          onClick={(event) => onRequest("suspend", reservation, event.currentTarget)}
        >
          <CirclePause aria-hidden="true" />
          {copy.suspend}
        </Button>
      )}
      {available.cancel && (
        <Button
          aria-label={name(copy.cancel)}
          aria-haspopup="dialog"
          onClick={(event) => onRequest("cancel", reservation, event.currentTarget)}
        >
          <Ban aria-hidden="true" />
          {copy.cancel}
        </Button>
      )}
    </>
  );
}
