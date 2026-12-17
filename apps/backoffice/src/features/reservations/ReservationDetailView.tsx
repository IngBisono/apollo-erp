import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, History, Pencil, Printer } from "lucide-react";
import { type RefObject, useMemo, useState } from "react";
import { type CatalogApi, loadOriginsDirectory, loadZonesDirectory } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { loadAgenciesDirectory, type PartiesApi } from "../../api/parties-api";
import type { ReservationChange, ReservationsApi } from "../../api/reservations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import {
  formatPassengersCompact,
  formatReservationChannelAgency,
  formatReservationRateSummary,
  formatReservationRouteTotal,
} from "./reservation-helpers";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";
import { formatSantoDomingoDateTime } from "./santo-domingo-time";

function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.code === "not_found");
}

export function ReservationDetailView({
  reservationsApi,
  catalogApi,
  partiesApi,
  membership,
  reservationId,
  headingRef,
}: {
  reservationsApi: ReservationsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  reservationId: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const canWrite = hasCapability(membership, "reservations.write");
  const [historyOpen, setHistoryOpen] = useState(false);

  const detailQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "detail", reservationId),
    queryFn: ({ signal }) => reservationsApi.getReservation(membership, reservationId, signal),
  });

  const voucherQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "voucher", reservationId),
    queryFn: ({ signal }) =>
      reservationsApi.getReservationVoucher(membership, reservationId, signal),
  });

  const originsDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "origins-directory"),
    queryFn: ({ signal }) => loadOriginsDirectory(catalogApi, membership, signal),
    enabled: historyOpen,
  });

  const zonesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zones-directory"),
    queryFn: ({ signal }) => loadZonesDirectory(catalogApi, membership, signal),
    enabled: historyOpen,
  });

  const agenciesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agencies-directory"),
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
    enabled: historyOpen,
  });

  const reservation = detailQuery.data;

  const historyResolvers = useMemo(() => {
    const knownPlaceNames = new Map<string, string>();
    if (originsDirectoryQuery.data?.places) {
      for (const p of originsDirectoryQuery.data.places) {
        knownPlaceNames.set(p.id, p.name);
      }
    }
    if (reservation) {
      for (const route of reservation.routes) {
        if (route.origin_name) knownPlaceNames.set(route.origin_id, route.origin_name);
        if (route.destination_name) knownPlaceNames.set(route.destination_id, route.destination_name);
      }
    }

    return {
      resolvePlaceName: (placeId: string) =>
        knownPlaceNames.get(placeId) ??
        (originsDirectoryQuery.isPending
          ? es.catalog.rates.directoryLoadingLabel
          : es.catalog.rates.directoryUnavailableName),
      resolveAgencyName: (agencyId: string | null) => {
        if (!agencyId) return es.catalog.rates.generalAgency;
        if (reservation?.agency_id === agencyId && reservation.agency_name) {
          return reservation.agency_name;
        }
        const match = agenciesDirectoryQuery.data?.byId.get(agencyId);
        if (match?.name) return match.name;
        return agenciesDirectoryQuery.isPending
          ? es.catalog.rates.directoryLoadingLabel
          : es.catalog.rates.directoryUnavailableName;
      },
      resolveRepresentativeName: (userId: number | null) =>
        userId ? es.catalog.history.actorUser(userId) : "—",
    };
  }, [
    agenciesDirectoryQuery.data?.byId,
    agenciesDirectoryQuery.isPending,
    originsDirectoryQuery.data?.places,
    originsDirectoryQuery.isPending,
    reservation,
  ]);

  if (detailQuery.isPending) {
    return (
      <div className="business-page">
        <StatePanel kind="loading" title={es.reservations.loadingTitle} />
      </div>
    );
  }

  if (detailQuery.isError) {
    if (isNotFoundError(detailQuery.error)) {
      return (
        <div className="business-page">
          <StatePanel
            kind="empty"
            title={es.reservations.notFoundTitle}
            description={es.reservations.notFoundDescription}
          />
          <div className="actions">
            <Link to="/app/reservaciones" className="button-link">
              <ArrowLeft aria-hidden="true" />
              {es.reservations.actions.backToList}
            </Link>
          </div>
        </div>
      );
    }
    return (
      <div className="business-page">
        <StatePanel
          kind="error"
          title={es.reservations.errors.loadDetailFailed}
          description={detailQuery.error.message}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  if (!reservation) return null;

  const route = reservation.routes[0];
  const currentZone = route?.zone_id ? zonesDirectoryQuery.data?.byId.get(route.zone_id) : undefined;

  return (
    <div className="business-page">
      <div className="page-heading no-print">
        <div>
          <p className="eyebrow">{es.reservations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.reservations.detail.title(reservation.code)}
          </h1>
          <p className="muted">
            {formatReservationChannelAgency(reservation)} ·{" "}
            {es.reservations.detail.revisionLabel(reservation.revision)}
          </p>
        </div>
        <div className="actions">
          <Link to="/app/reservaciones" className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.reservations.actions.backToList}
          </Link>
          {canWrite && (
            <Link
              to="/app/reservaciones/$reservationId/editar"
              params={{ reservationId: reservation.id }}
              className="button-link primary"
            >
              <Pencil aria-hidden="true" />
              {es.reservations.actions.edit}
            </Link>
          )}
          <Button onClick={() => setHistoryOpen((open) => !open)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
          {voucherQuery.data && (
            <Button onClick={() => window.print()}>
              <Printer aria-hidden="true" />
              {es.reservations.actions.printVoucher}
            </Button>
          )}
        </div>
      </div>

      <div className="reservation-detail-grid no-print">
        <section className="editor home-card" aria-labelledby="res-data-heading">
          <h2 id="res-data-heading">{es.reservations.detail.dataHeading}</h2>
          <dl className="context-details">
            <dt>{es.reservations.columns.code}</dt>
            <dd>{reservation.code}</dd>
            <dt>{es.reservations.columns.holder}</dt>
            <dd>{reservation.holder_name}</dd>
            <dt>{es.reservations.form.fields.email}</dt>
            <dd>{reservation.email ?? es.catalog.history.valueEmpty}</dd>
            <dt>{es.reservations.form.fields.phone}</dt>
            <dd>{reservation.phone ?? es.catalog.history.valueEmpty}</dd>
            <dt>{es.reservations.columns.passengers}</dt>
            <dd>
              {formatPassengersCompact(
                reservation.adults,
                reservation.children,
                reservation.infants,
              )}
            </dd>
            <dt>{es.reservations.form.fields.members}</dt>
            <dd>
              {reservation.members.length > 0
                ? reservation.members.join(", ")
                : es.catalog.history.valueEmpty}
            </dd>
            {route && (
              <>
                <dt>{es.reservations.columns.route}</dt>
                <dd>
                  {(route.origin_name ?? es.catalog.rates.directoryUnavailableName)} →{" "}
                  {route.destination_name ?? es.catalog.rates.directoryUnavailableName}
                </dd>
                <dt>{es.reservations.columns.scheduledAt}</dt>
                <dd>{formatSantoDomingoDateTime(route.scheduled_at)}</dd>
                <dt>{es.reservations.columns.mode}</dt>
                <dd>{formatTransferModeLabel(route.mode)}</dd>
                <dt>{es.reservations.voucher.flightLabel}</dt>
                <dd>{route.flight ?? es.catalog.history.valueEmpty}</dd>
              </>
            )}
            <dt>{es.reservations.columns.channelAgency}</dt>
            <dd>{formatReservationChannelAgency(reservation)}</dd>
            {reservation.agency_reference && (
              <>
                <dt>{es.reservations.form.fields.agency_reference}</dt>
                <dd>{reservation.agency_reference}</dd>
              </>
            )}
          </dl>
        </section>

        <section className="editor home-card" aria-labelledby="res-pricing-heading">
          <h2 id="res-pricing-heading">{es.reservations.detail.pricingHeading}</h2>
          {route ? (
            <dl className="context-details">
              <dt>{es.reservations.filters.rateStatus}</dt>
              <dd>
                <span
                  className={
                    route.rate_status === "authorized"
                      ? "badge badge-active"
                      : "badge badge-inactive"
                  }
                >
                  {route.rate_status === "authorized"
                    ? es.reservations.pricing.rateAuthorized
                    : es.reservations.pricing.ratePendingBadge}
                </span>
              </dd>
              <dt>{es.reservations.detail.appliedRateLabel}</dt>
              <dd>
                {route.rate
                  ? `${route.rate.vehicle} (máx. ${route.rate.max_passengers} pax) · ${formatReservationRateSummary(route.rate)}`
                  : es.reservations.pricing.ratePendingBadge}
              </dd>
              <dt>{es.reservations.detail.totalLabel}</dt>
              <dd>
                <strong>{formatReservationRouteTotal(route)}</strong>
              </dd>
              {currentZone && (
                <>
                  <dt>{es.catalog.places.fields.zone_assignment}</dt>
                  <dd>
                    {currentZone.code} · {currentZone.name}
                  </dd>
                </>
              )}
            </dl>
          ) : (
            <p className="muted">—</p>
          )}
        </section>

        <section className="editor home-card" aria-labelledby="res-notes-heading">
          <h2 id="res-notes-heading">{es.reservations.detail.notesHeading}</h2>
          <dl className="context-details">
            <dt>{es.reservations.detail.publicNotesLabel}</dt>
            <dd>{reservation.public_notes ?? es.reservations.detail.noNotes}</dd>
            <dt>{es.reservations.detail.internalNotesLabel}</dt>
            <dd className="internal-note-box">
              {reservation.internal_notes ?? es.reservations.detail.noNotes}
            </dd>
          </dl>
        </section>
      </div>

      {historyOpen && (
        <div className="no-print">
          <CatalogHistoryPanel<ReservationChange>
            recordName={reservation.code}
            queryKeyPrefix={scopedQueryKey(
              membership,
              "reservations",
              "history",
              reservation.id,
            )}
            fetchPage={(page, signal) =>
              reservationsApi.getReservationHistory(membership, reservation.id, page, signal)
            }
            formatEntryChanges={(entry) =>
              formatReservationChangeSummary(entry, historyResolvers)
            }
            onClose={() => setHistoryOpen(false)}
          />
        </div>
      )}

      <section aria-label={es.reservations.voucher.heading} className="voucher-section">
        <div className="catalog-editor-header no-print">
          <h2>{es.reservations.voucher.heading}</h2>
        </div>

        {voucherQuery.isPending && (
          <div className="no-print">
            <StatePanel kind="loading" title={es.reservations.voucher.loading} />
          </div>
        )}

        {voucherQuery.isError && (
          <div className="no-print">
            <StatePanel
              kind="error"
              title={es.reservations.voucher.error}
              description={voucherQuery.error.message}
              onRetry={() => void voucherQuery.refetch()}
            />
          </div>
        )}

        {voucherQuery.data && <ReservationVoucherPreview voucher={voucherQuery.data} />}
      </section>
    </div>
  );
}
