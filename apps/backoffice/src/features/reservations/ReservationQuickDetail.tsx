import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Eye, Pencil } from "lucide-react";
import type { ReactNode } from "react";
import type { Membership } from "../../api/identity-response";
import type { ReservationCalendarService, ReservationsApi } from "../../api/reservations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import {
  CalendarOperationalState,
  CalendarRateStatus,
  CalendarServiceSummary,
} from "./ReservationCalendarService";
import { type RequestStatusAction, ReservationStatusActions } from "./ReservationStatusActions";
import { ReservationStatusBadge } from "./ReservationStatusBadge";
import { ReservationVoucherDownload } from "./ReservationVoucherDownload";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";
import { formatReservationChannelAgency, formatReservationTotal } from "./reservation-helpers";

const copy = es.reservations.quickDetail;

export function ReservationQuickDetail({
  reservationId,
  code,
  date,
  service,
  reservationsApi,
  membership,
  csrfToken,
  notice,
  onRequestStatus,
  onClose,
  onCloseAutoFocus,
}: {
  reservationId: string;
  code: string;
  date: string;
  /** Current calendar entry; absent once the day no longer lists it. */
  service: ReservationCalendarService | undefined;
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
  notice: ReactNode;
  onRequestStatus: RequestStatusAction;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const detailQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "detail", reservationId),
    queryFn: ({ signal }) => reservationsApi.getReservation(membership, reservationId, signal),
  });
  const voucherQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "voucher", reservationId),
    queryFn: ({ signal }) =>
      reservationsApi.getReservationVoucher(membership, reservationId, signal),
  });
  const reservation = detailQuery.data;
  const total =
    reservation?.type === "transfer" ? formatReservationTotal(reservation.routes) : null;

  return (
    <FormDialog
      open
      wide
      role="dialog"
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={copy.title(code)}
      description={copy.description}
      // The content is long: start reading from the top instead of jumping to a control.
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div className="quick-detail">
        {notice}

        {detailQuery.isPending && <StatePanel kind="loading" title={copy.loading} />}
        {detailQuery.isError && (
          <StatePanel
            kind="error"
            title={es.reservations.errors.loadDetailFailed}
            description={detailQuery.error.message}
            onRetry={() => void detailQuery.refetch()}
          />
        )}

        <div className="actions quick-detail-actions">
          <Link
            to="/app/reservaciones/$reservationId"
            params={{ reservationId }}
            className="button-link"
          >
            <Eye aria-hidden="true" />
            {copy.open}
          </Link>
          {reservation &&
            hasCapability(membership, "reservations.write") &&
            reservation.status !== "cancelled" && (
              <Link
                to="/app/reservaciones/$reservationId/editar"
                params={{ reservationId }}
                className="button-link"
              >
                <Pencil aria-hidden="true" />
                {es.reservations.actions.edit}
              </Link>
            )}
          {voucherQuery.data && (
            <ReservationVoucherDownload
              reservationsApi={reservationsApi}
              membership={membership}
              csrfToken={csrfToken}
              reservationId={reservationId}
              voucher={voucherQuery.data}
            />
          )}
          {reservation && (
            <ReservationStatusActions
              reservation={reservation}
              membership={membership}
              onRequest={onRequestStatus}
            />
          )}
        </div>

        {reservation && (
          <section aria-label={copy.internalData}>
            <h3>{copy.internalData}</h3>
            <dl className="context-details">
              <dt>{es.reservations.statusLabel}</dt>
              <dd>
                <ReservationStatusBadge status={reservation.status} />
              </dd>
              {reservation.status_reason && (
                <>
                  <dt>{es.reservations.statusReason}</dt>
                  <dd>{reservation.status_reason}</dd>
                </>
              )}
              {service && (
                <>
                  <dt>{copy.chosenService}</dt>
                  <dd>
                    {formatCalendarDate(date)} · {service.time}
                    <CalendarServiceSummary service={service} />
                  </dd>
                  <dt>{es.reservations.calendar.columns.operational}</dt>
                  <dd>
                    <CalendarOperationalState state={service.operational} />
                  </dd>
                  <dt>{es.reservations.calendar.columns.rate}</dt>
                  <dd>
                    <CalendarRateStatus status={service.rate_status} />
                  </dd>
                </>
              )}
              {total && (
                <>
                  <dt>{es.reservations.routes.grandTotal}</dt>
                  <dd>{total}</dd>
                </>
              )}
              <dt>{es.reservations.columns.channelAgency}</dt>
              <dd>{formatReservationChannelAgency(reservation)}</dd>
              <dt>{copy.contact}</dt>
              <dd>
                {[reservation.phone, reservation.email].filter(Boolean).join(" · ") ||
                  es.catalog.history.valueEmpty}
              </dd>
            </dl>
          </section>
        )}

        {voucherQuery.isPending && (
          <StatePanel kind="loading" title={es.reservations.voucher.loading} />
        )}
        {voucherQuery.isError && (
          <StatePanel
            kind="error"
            title={es.reservations.voucher.error}
            description={voucherQuery.error.message}
            onRetry={() => void voucherQuery.refetch()}
          />
        )}
        {voucherQuery.data && <ReservationVoucherPreview voucher={voucherQuery.data} />}

        <div className="actions dialog-actions">
          <Button onClick={onClose}>{copy.close}</Button>
        </div>
      </div>
    </FormDialog>
  );
}
