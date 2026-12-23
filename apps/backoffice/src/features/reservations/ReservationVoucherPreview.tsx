import { useId } from "react";
import type { ReservationVoucher } from "../../api/reservations-api";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import { ReservationStatusBadge } from "./ReservationStatusBadge";
import { reservationRouteScheduleLabel } from "./reservation-helpers";
import { formatSantoDomingoDateTime } from "./santo-domingo-time";

/**
 * Pure client-facing voucher presentation strictly powered by `ReservationVoucher`
 * (`GET /reservations/{id}/voucher`). Never accepts internal notes, totals, or pricing.
 */
export function ReservationVoucherPreview({ voucher }: { voucher: ReservationVoucher }) {
  const headingId = useId();
  const seenRouteKeys = new Map<string, number>();
  return (
    <article className="editor voucher-card print-voucher-only" aria-labelledby={headingId}>
      <div className="voucher-header">
        <div>
          <p className="eyebrow">
            {voucher.type === "excursion"
              ? es.reservations.excursion.label
              : es.reservations.voucher.transferLabel}
          </p>
          <h2 id={headingId}>{voucher.code}</h2>
          <p className="help">{es.reservations.voucher.subtitle}</p>
        </div>
        <div className="voucher-badges">
          {voucher.status !== "active" && <ReservationStatusBadge status={voucher.status} />}
          <span className="badge badge-active">
            {es.reservations.detail.revisionLabel(voucher.revision)}
          </span>
        </div>
      </div>

      <dl className="context-details voucher-details">
        <dt>{es.reservations.columns.holder}</dt>
        <dd>{voucher.holder_name}</dd>

        <dt>{es.reservations.columns.passengers}</dt>
        <dd>
          {es.reservations.voucher.passengersSummary(
            voucher.adults,
            voucher.children,
            voucher.infants,
          )}
        </dd>

        {voucher.members.length > 0 && (
          <>
            <dt>{es.reservations.voucher.companionsLabel}</dt>
            <dd>{voucher.members.join(", ")}</dd>
          </>
        )}

        {voucher.agency_name && (
          <>
            <dt>{es.reservations.voucher.agencyLabel}</dt>
            <dd>{voucher.agency_name}</dd>
          </>
        )}

        {voucher.agency_reference && (
          <>
            <dt>{es.reservations.voucher.referenceLabel}</dt>
            <dd>{voucher.agency_reference}</dd>
          </>
        )}
      </dl>

      <div className="voucher-routes">
        {voucher.type === "excursion" ? (
          <div className="voucher-route-card">
            <p className="state-title">{voucher.excursion.excursion_name}</p>
            <dl className="context-details">
              <dt>{es.reservations.columns.scheduledAt}</dt>
              <dd>
                {formatCalendarDate(voucher.excursion.service_date)} ·{" "}
                {voucher.excursion.shift_name} · {voucher.excursion.shift_time}
              </dd>
              <dt>{es.reservations.excursion.pickup}</dt>
              <dd>
                {voucher.excursion.pickup.pending && es.reservations.excursion.pickupPending}
                {voucher.excursion.pickup.time && <div>{voucher.excursion.pickup.time}</div>}
                {voucher.excursion.pickup.location && (
                  <div>{voucher.excursion.pickup.location}</div>
                )}
                {voucher.excursion.pickup.instructions && (
                  <div>{voucher.excursion.pickup.instructions}</div>
                )}
              </dd>
            </dl>
          </div>
        ) : (
          voucher.routes.map((route) => {
            const baseKey = `${route.scheduled_at}:${route.mode}:${route.origin_name ?? ""}:${route.destination_name ?? ""}`;
            const occurrence = seenRouteKeys.get(baseKey) ?? 0;
            seenRouteKeys.set(baseKey, occurrence + 1);
            return (
              <div key={`${baseKey}#${occurrence}`} className="voucher-route-card">
                <p className="state-title">
                  {route.origin_name ?? es.catalog.rates.directoryUnavailableName} →{" "}
                  {route.destination_name ?? es.catalog.rates.directoryUnavailableName}
                </p>
                <dl className="context-details">
                  <dt>{reservationRouteScheduleLabel(route.kind)}</dt>
                  <dd>{formatSantoDomingoDateTime(route.scheduled_at)}</dd>
                  <dt>{es.reservations.routes.type}</dt>
                  <dd>{es.reservations.routes.kinds[route.kind]}</dd>
                  <dt>{es.reservations.columns.mode}</dt>
                  <dd>{formatTransferModeLabel(route.mode)}</dd>
                  {route.flight && (
                    <>
                      <dt>{es.reservations.voucher.flightLabel}</dt>
                      <dd>{route.flight}</dd>
                    </>
                  )}
                </dl>
              </div>
            );
          })
        )}
      </div>

      {voucher.public_notes && (
        <div className="voucher-public-notes">
          <h3>{es.reservations.voucher.publicNotesLabel}</h3>
          <p>{voucher.public_notes}</p>
        </div>
      )}
    </article>
  );
}
