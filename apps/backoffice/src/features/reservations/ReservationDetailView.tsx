import { useQueries, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, History, Pencil } from "lucide-react";
import { Fragment, type RefObject, useCallback, useMemo, useState } from "react";
import { type CatalogApi, loadOriginsDirectory, loadZonesDirectory } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { loadAgenciesDirectory, type PartiesApi } from "../../api/parties-api";
import type {
  ReservationChange,
  ReservationRoute,
  ReservationServiceOperationalState,
  ReservationsApi,
} from "../../api/reservations-api";
import { hasCapability, hasCatalogTabAccess } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import { ExcursionQuoteTable } from "../catalog/ExcursionQuoteTable";
import { formatAgeAmount, formatTransferModeLabel } from "../catalog/rates-helpers";
import { CalendarOperationalState } from "./ReservationCalendarService";
import { ReservationDetailStatusNotice } from "./ReservationLifecycleNotices";
import { useReservationRestoreDialog } from "./ReservationRestoreDialog";
import { ReservationStatusActions } from "./ReservationStatusActions";
import { ReservationStatusBadge } from "./ReservationStatusBadge";
import { useReservationStatusDialog } from "./ReservationStatusDialog";
import { ReservationVoucherDownload } from "./ReservationVoucherDownload";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";
import {
  excursionServiceFields,
  formatExcursionRateLabel,
  formatExcursionUnits,
  formatFlightDeparture,
  formatPassengersCompact,
  formatReservationChangeSummary,
  formatReservationChannelAgency,
  formatReservationRateSummary,
  formatReservationRouteTotal,
  formatReservationTotal,
  reservationRouteScheduleLabel,
  routeTravelerLabels,
} from "./reservation-helpers";
import { canRestoreReservations } from "./reservation-lifecycle";
import { formatSantoDomingoDateTime } from "./santo-domingo-time";

function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.code === "not_found");
}

export function ReservationDetailView({
  reservationsApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  reservationId,
  headingRef,
}: {
  reservationsApi: ReservationsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  reservationId: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const canWrite = hasCapability(membership, "reservations.write");
  const canRestore = canRestoreReservations(membership);
  const statusDialog = useReservationStatusDialog({
    reservationsApi,
    membership,
    csrfToken,
    headingRef,
  });
  const restoreDialog = useReservationRestoreDialog({
    reservationsApi,
    membership,
    csrfToken,
    headingRef,
  });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<readonly ReservationChange[]>([]);

  const detailQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "detail", reservationId),
    queryFn: ({ signal }) => reservationsApi.getReservation(membership, reservationId, signal),
  });

  const voucherQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "voucher", reservationId),
    queryFn: ({ signal }) =>
      reservationsApi.getReservationVoucher(membership, reservationId, signal),
  });

  const operationalStatusQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "operational-status", reservationId),
    queryFn: ({ signal }) =>
      reservationsApi.getReservationOperationalStatus(membership, reservationId, signal),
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
  const canReadSuppliers = hasCatalogTabAccess(membership, "proveedores");
  const { lodgingIds, supplierIds } = useMemo(() => {
    const snapshots = [
      reservation,
      ...(historyOpen ? historyEntries.flatMap((entry) => [entry.before, entry.after]) : []),
    ].flatMap((record) => (record?.type === "excursion" ? [record.excursion] : []));
    return {
      lodgingIds: [
        ...new Set(snapshots.flatMap((entry) => (entry.lodging_id ? [entry.lodging_id] : []))),
      ],
      supplierIds: canReadSuppliers
        ? [...new Set(snapshots.flatMap((entry) => (entry.supplier_id ? [entry.supplier_id] : [])))]
        : [],
    };
  }, [reservation, historyEntries, historyOpen, canReadSuppliers]);
  const lodgingQueries = useQueries({
    queries: lodgingIds.map((id) => ({
      queryKey: scopedQueryKey(membership, "catalog", "place-detail", id),
      queryFn: ({ signal }: { signal: AbortSignal }) => catalogApi.getPlace(membership, id, signal),
    })),
  });
  const supplierQueries = useQueries({
    queries: supplierIds.map((id) => ({
      queryKey: scopedQueryKey(membership, "parties", "supplier-detail", id),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        partiesApi.getSupplier(membership, id, signal),
    })),
  });
  const resolveSupplierName = canReadSuppliers
    ? (id: string) =>
        supplierQueries[supplierIds.indexOf(id)]?.data?.name ?? es.reservations.unavailableLabel
    : undefined;

  const representativesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "representatives"),
    queryFn: ({ signal }) => reservationsApi.listRepresentatives(membership, signal),
    enabled: Boolean(reservation?.source === "representative" || historyOpen),
  });

  const contactPairs = useMemo(() => {
    const unique = new Map<string, { agencyId: string; contactId: string }>();
    const addPair = (agencyId: string | null | undefined, contactId: string | null | undefined) => {
      if (agencyId && contactId) {
        unique.set(`${agencyId}:${contactId}`, { agencyId, contactId });
      }
    };
    if (reservation?.source === "agency") {
      addPair(reservation.agency_id, reservation.contact_id);
    }
    if (historyOpen) {
      for (const entry of historyEntries) {
        addPair(entry.before?.agency_id, entry.before?.contact_id);
        addPair(entry.after.agency_id, entry.after.contact_id);
      }
    }
    return [...unique.values()];
  }, [historyEntries, historyOpen, reservation]);

  const contactQueries = useQueries({
    queries: contactPairs.map((pair) => ({
      queryKey: scopedQueryKey(
        membership,
        "parties",
        "contact-detail",
        pair.agencyId,
        pair.contactId,
      ),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        partiesApi.getContact(membership, pair.agencyId, pair.contactId, signal),
    })),
  });

  const handleHistoryEntriesLoaded = useCallback((entries: readonly ReservationChange[]) => {
    setHistoryEntries(entries);
  }, []);

  const historyResolvers = useMemo(() => {
    const knownPlaceNames = new Map<string, string>();
    if (originsDirectoryQuery.data?.places) {
      for (const p of originsDirectoryQuery.data.places) {
        knownPlaceNames.set(p.id, p.name);
      }
    }
    if (reservation) {
      for (const route of reservation.type === "transfer" ? reservation.routes : []) {
        if (route.origin_name) knownPlaceNames.set(route.origin_id, route.origin_name);
        if (route.destination_name)
          knownPlaceNames.set(route.destination_id, route.destination_name);
      }
    }

    const contactStatusByPair = new Map<
      string,
      { isPending: boolean; name: string | null | undefined }
    >();
    contactPairs.forEach((pair, index) => {
      const result = contactQueries[index];
      contactStatusByPair.set(`${pair.agencyId}:${pair.contactId}`, {
        isPending: Boolean(result?.isPending),
        name: result?.data?.name,
      });
    });

    return {
      resolveSupplierName,
      resolvePlaceName: (placeId: string) =>
        lodgingQueries[lodgingIds.indexOf(placeId)]?.data?.name ??
        knownPlaceNames.get(placeId) ??
        (originsDirectoryQuery.isPending
          ? es.catalog.rates.directoryLoadingLabel
          : es.reservations.unavailableLabel),
      resolveAgencyName: (agencyId: string | null) => {
        if (!agencyId) return es.catalog.rates.generalAgency;
        if (reservation?.agency_id === agencyId && reservation.agency_name) {
          return reservation.agency_name;
        }
        const match = agenciesDirectoryQuery.data?.byId.get(agencyId);
        if (match?.name) return match.name;
        return agenciesDirectoryQuery.isPending
          ? es.catalog.rates.directoryLoadingLabel
          : es.reservations.unavailableLabel;
      },
      resolveContactName: (contactId: string | null, agencyId: string | null) => {
        if (!contactId) return es.catalog.history.valueEmpty;
        if (!agencyId) return es.reservations.unavailableLabel;
        const status = contactStatusByPair.get(`${agencyId}:${contactId}`);
        if (status?.name) return status.name;
        if (status?.isPending) return es.catalog.rates.directoryLoadingLabel;
        return es.reservations.unavailableLabel;
      },
      resolveRepresentativeName: (userId: number | null) => {
        if (!userId) return es.catalog.history.valueEmpty;
        const match = representativesQuery.data?.find((rep) => rep.id === userId);
        if (match?.name) return match.name;
        if (representativesQuery.isPending) return es.catalog.rates.directoryLoadingLabel;
        return es.catalog.history.actorUser(userId);
      },
    };
  }, [
    agenciesDirectoryQuery.data?.byId,
    agenciesDirectoryQuery.isPending,
    contactPairs,
    contactQueries,
    resolveSupplierName,
    lodgingQueries,
    lodgingIds,
    originsDirectoryQuery.data?.places,
    originsDirectoryQuery.isPending,
    representativesQuery.data,
    representativesQuery.isPending,
    reservation,
  ]);

  const operationalStatus = operationalStatusQuery.data;
  const operationalByRouteId = useMemo(
    () =>
      operationalStatus?.type === "transfer"
        ? new Map(operationalStatus.routes.map((entry) => [entry.route_id, entry.operational]))
        : null,
    [operationalStatus],
  );
  const excursionOperationalState =
    operationalStatus?.type === "excursion" ? operationalStatus.operational : undefined;

  if (detailQuery.isError && isNotFoundError(detailQuery.error)) {
    return (
      <div className="business-page">
        <StatePanel
          kind="empty"
          pageTitle
          title={es.reservations.notFoundTitle}
          description={es.reservations.notFoundDescription}
        />
        <div className="actions">
          <Link to="/app/reservaciones" search={{ view: "list" } as never} className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.reservations.actions.backToList}
          </Link>
        </div>
      </div>
    );
  }

  if (!reservation) {
    if (detailQuery.isPending) {
      return (
        <div className="business-page">
          <StatePanel kind="loading" title={es.reservations.loadingTitle} />
        </div>
      );
    }
    if (detailQuery.isError) {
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
    return null;
  }

  const routes = reservation.type === "transfer" ? reservation.routes : [];
  const hasMultipleRoutes = routes.length > 1;
  const primaryRoute = routes[0];
  const total = hasMultipleRoutes ? formatReservationTotal(routes) : null;
  const currentZone =
    !hasMultipleRoutes && primaryRoute?.zone_id
      ? zonesDirectoryQuery.data?.byId.get(primaryRoute.zone_id)
      : undefined;

  const renderOperationalValue = (state: ReservationServiceOperationalState | undefined) => {
    if (state) {
      const blockingReason =
        state.mission === "open" &&
        (state.execution_status === "in_progress" ||
          state.execution_status === "completed" ||
          state.execution_status === "no_show")
          ? es.reservations.detail.operationalBlockingReason[state.execution_status]
          : null;
      return (
        <div className="operational-status-cell">
          <CalendarOperationalState state={state} />
          {blockingReason && <p className="help">{blockingReason}</p>}
        </div>
      );
    }
    if (operationalStatusQuery.isError) {
      return <span className="muted">{es.reservations.detail.operationalStatusUnavailable}</span>;
    }
    return <span className="muted">{es.reservations.detail.operationalStatusLoading}</span>;
  };

  const renderRouteRows = (routeItem: ReservationRoute) => (
    <>
      <dt>{es.reservations.columns.route}</dt>
      <dd>
        {routeItem.origin_name ?? es.reservations.unavailableLabel} →{" "}
        {routeItem.destination_name ?? es.reservations.unavailableLabel}
      </dd>
      <dt>{reservationRouteScheduleLabel(routeItem.kind)}</dt>
      <dd>{formatSantoDomingoDateTime(routeItem.scheduled_at)}</dd>
      <dt>{es.reservations.routes.type}</dt>
      <dd>{es.reservations.routes.kinds[routeItem.kind]}</dd>
      <dt>{es.reservations.routes.lead}</dt>
      <dd>{routeTravelerLabels(routeItem).lead}</dd>
      <dt>{es.reservations.columns.passengers}</dt>
      <dd>{routeTravelerLabels(routeItem).passengers}</dd>
      <dt>{es.reservations.columns.mode}</dt>
      <dd>{formatTransferModeLabel(routeItem.mode)}</dd>
      <dt>{es.reservations.voucher.flightLabel}</dt>
      <dd>{routeItem.flight ?? es.catalog.history.valueEmpty}</dd>
      {routeItem.kind === "departure" && (
        <>
          <dt>{es.reservations.routes.flightDeparture}</dt>
          <dd>{formatFlightDeparture(routeItem.flight_departure_at)}</dd>
        </>
      )}
      <dt>{es.reservations.calendar.columns.operational}</dt>
      <dd>{renderOperationalValue(operationalByRouteId?.get(routeItem.id))}</dd>
    </>
  );

  const renderChannelRows = () => (
    <>
      <dt>{es.reservations.columns.channelAgency}</dt>
      <dd>{formatReservationChannelAgency(reservation)}</dd>
      {reservation.source === "agency" && (
        <>
          <dt>{es.reservations.form.fields.contact_id}</dt>
          <dd>
            {reservation.contact_id
              ? historyResolvers.resolveContactName(reservation.contact_id, reservation.agency_id)
              : es.reservations.form.noContactOption}
          </dd>
        </>
      )}
      {reservation.source === "representative" && (
        <>
          <dt>{es.reservations.form.fields.representative_user_id}</dt>
          <dd>{historyResolvers.resolveRepresentativeName(reservation.representative_user_id)}</dd>
        </>
      )}
      {reservation.agency_reference && (
        <>
          <dt>{es.reservations.form.fields.agency_reference}</dt>
          <dd>{reservation.agency_reference}</dd>
        </>
      )}
    </>
  );

  return (
    <div className="business-page">
      <div className="page-heading reservation-detail-heading">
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
          <Link to="/app/reservaciones" search={{ view: "list" } as never} className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.reservations.actions.backToList}
          </Link>
          {canWrite && reservation.status !== "cancelled" && (
            <Link
              to="/app/reservaciones/$reservationId/editar"
              params={{ reservationId }}
              className="button-link"
            >
              <Pencil aria-hidden="true" />
              {es.reservations.actions.edit}
            </Link>
          )}
          <ReservationStatusActions
            reservation={reservation}
            membership={membership}
            onRequest={statusDialog.requestAction}
          />
          <Button onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
          {voucherQuery.data && (
            <ReservationVoucherDownload
              reservationsApi={reservationsApi}
              membership={membership}
              csrfToken={csrfToken}
              reservationId={reservationId}
              voucher={voucherQuery.data}
            />
          )}
        </div>
      </div>

      {statusDialog.notice}
      {restoreDialog.notice}
      <ReservationDetailStatusNotice status={reservation.status} />

      {detailQuery.isError && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <div>
              <p className="state-title">{es.reservations.errors.loadDetailFailed}</p>
              <p>{detailQuery.error.message}</p>
            </div>
          </div>
          <div className="actions">
            <Button pending={detailQuery.isFetching} onClick={() => void detailQuery.refetch()}>
              {es.catalog.actions.retry}
            </Button>
          </div>
        </div>
      )}

      <div className="reservation-detail-grid">
        <section className="editor home-card" aria-labelledby="res-data-heading">
          <h2 id="res-data-heading">{es.reservations.detail.dataHeading}</h2>
          <dl className="context-details">
            <dt>{es.reservations.columns.code}</dt>
            <dd>{reservation.code}</dd>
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
            <dt>{es.reservations.typeLabel}</dt>
            <dd>{es.reservations.typeNames[reservation.type]}</dd>
            <dt>{es.reservations.columns.holder}</dt>
            <dd>{reservation.holder_name}</dd>
            <dt>{es.reservations.excursion.email}</dt>
            <dd>{reservation.email ?? es.catalog.history.valueEmpty}</dd>
            <dt>{es.reservations.excursion.phone}</dt>
            <dd>{reservation.phone ?? es.catalog.history.valueEmpty}</dd>
            <dt>{es.reservations.form.fields.language}</dt>
            <dd>{reservation.language ?? es.catalog.history.valueEmpty}</dd>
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
            {!hasMultipleRoutes && primaryRoute && renderRouteRows(primaryRoute)}
            {reservation.type === "excursion" && (
              <>
                {excursionServiceFields(reservation.excursion, historyResolvers).map(
                  ([label, value]) => (
                    <Fragment key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </Fragment>
                  ),
                )}
                {reservation.excursion.pickup.pending && (
                  <>
                    <dt>{es.reservations.excursion.pickup}</dt>
                    <dd>{es.reservations.excursion.pickupPending}</dd>
                  </>
                )}
                <dt>{es.reservations.calendar.columns.operational}</dt>
                <dd>{renderOperationalValue(excursionOperationalState)}</dd>
              </>
            )}
            {!hasMultipleRoutes && renderChannelRows()}
          </dl>
          {hasMultipleRoutes && (
            <>
              {routes.map((routeItem, index) => (
                <div key={routeItem.id} className="voucher-route-card">
                  <p className="state-title">{es.reservations.routes.title(index + 1)}</p>
                  <dl className="context-details">{renderRouteRows(routeItem)}</dl>
                </div>
              ))}
              <dl className="context-details">{renderChannelRows()}</dl>
            </>
          )}
          {operationalStatusQuery.isError && (
            <div className="status lab-notice operational-status-notice" role="status">
              <p>{es.reservations.errors.loadOperationalStatusFailed}</p>
              <Button
                pending={operationalStatusQuery.isFetching}
                onClick={() => void operationalStatusQuery.refetch()}
              >
                {es.catalog.actions.retry}
              </Button>
            </div>
          )}
        </section>

        <section className="editor home-card" aria-labelledby="res-pricing-heading">
          <h2 id="res-pricing-heading">
            {reservation.type === "excursion"
              ? es.reservations.excursion.rateHeading
              : es.reservations.detail.pricingHeading}
          </h2>
          {total && (
            <p>
              {es.reservations.routes.grandTotal} · <strong>{total}</strong>
            </p>
          )}
          {reservation.type === "excursion" ? (
            <>
              <dl className="context-details">
                <dt>{es.reservations.filters.rateStatus}</dt>
                <dd>
                  <span
                    className={
                      reservation.excursion.rate_status === "authorized"
                        ? "badge badge-active"
                        : "badge badge-inactive"
                    }
                  >
                    {reservation.excursion.rate_status === "authorized"
                      ? es.reservations.pricing.rateAuthorized
                      : es.reservations.pricing.ratePendingBadge}
                  </span>
                </dd>
                <dt>{es.reservations.detail.appliedRateLabel}</dt>
                <dd>{formatExcursionRateLabel(reservation.excursion.rate)}</dd>
                {reservation.excursion.rate?.units && (
                  <>
                    <dt>{es.reservations.excursion.units}</dt>
                    <dd>
                      {formatExcursionUnits(
                        reservation.excursion.rate,
                        reservation.excursion.rate.units,
                      )}
                    </dd>
                  </>
                )}
                <dt>{es.reservations.detail.totalLabel}</dt>
                <dd>
                  <strong>{formatReservationRouteTotal(reservation.excursion)}</strong>
                </dd>
              </dl>
              {reservation.excursion.rate && (
                <ExcursionQuoteTable
                  quote={reservation.excursion}
                  rate={reservation.excursion.rate}
                  aria-label={es.reservations.excursion.breakdown}
                />
              )}
            </>
          ) : routes.length > 0 ? (
            routes.map((routeItem, index) => (
              <div
                key={routeItem.id}
                className={hasMultipleRoutes ? "voucher-route-card" : undefined}
              >
                {hasMultipleRoutes && (
                  <p className="state-title">{es.reservations.routes.title(index + 1)}</p>
                )}
                <dl className="context-details">
                  <dt>{es.reservations.filters.rateStatus}</dt>
                  <dd>
                    <span
                      className={
                        routeItem.rate_status === "authorized"
                          ? "badge badge-active"
                          : "badge badge-inactive"
                      }
                    >
                      {routeItem.rate_status === "authorized"
                        ? es.reservations.pricing.rateAuthorized
                        : es.reservations.pricing.ratePendingBadge}
                    </span>
                  </dd>
                  <dt>{es.reservations.detail.appliedRateLabel}</dt>
                  <dd>
                    {routeItem.rate
                      ? es.reservations.pricing.optionLabel(
                          routeItem.rate.vehicle,
                          routeItem.rate.max_passengers,
                          formatReservationRateSummary(routeItem.rate),
                        )
                      : es.reservations.pricing.ratePendingBadge}
                  </dd>
                  {routeItem.rate?.charge_unit === "person" && (
                    <>
                      <dt>{es.catalog.rates.age.childKind}</dt>
                      <dd>
                        {formatAgeAmount(routeItem.rate.child_amount, routeItem.rate.currency)}
                      </dd>
                      <dt>{es.catalog.rates.age.infantKind}</dt>
                      <dd>
                        {formatAgeAmount(routeItem.rate.infant_amount, routeItem.rate.currency)}
                      </dd>
                    </>
                  )}
                  <dt>{es.reservations.detail.totalLabel}</dt>
                  <dd>
                    <strong>{formatReservationRouteTotal(routeItem)}</strong>
                  </dd>
                  {!hasMultipleRoutes && currentZone && (
                    <>
                      <dt>{es.catalog.places.fields.zone_assignment}</dt>
                      <dd>
                        {currentZone.code} · {currentZone.name}
                      </dd>
                    </>
                  )}
                </dl>
              </div>
            ))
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
        <div>
          <CatalogHistoryPanel<ReservationChange>
            recordName={reservation.code}
            queryKeyPrefix={scopedQueryKey(membership, "reservations", "history", reservation.id)}
            fetchPage={(page, signal) =>
              reservationsApi.getReservationHistory(membership, reservation.id, page, signal)
            }
            formatEntryChanges={(entry) => formatReservationChangeSummary(entry, historyResolvers)}
            renderRowActions={
              canRestore && reservation.status !== "cancelled"
                ? (entry) =>
                    entry.after.revision < reservation.revision ? (
                      <Button
                        aria-label={es.reservations.restore.actionForRevision(entry.after.revision)}
                        aria-haspopup="dialog"
                        onClick={(event) =>
                          restoreDialog.requestRestore(
                            reservation,
                            entry,
                            historyResolvers,
                            event.currentTarget,
                          )
                        }
                      >
                        {es.reservations.restore.action}
                      </Button>
                    ) : (
                      <span className="muted">{es.reservations.restore.currentRevisionBadge}</span>
                    )
                : undefined
            }
            onEntriesLoaded={handleHistoryEntriesLoaded}
            onClose={() => setHistoryOpen(false)}
          />
        </div>
      )}

      <section aria-label={es.reservations.voucher.heading} className="voucher-section">
        <div className="catalog-editor-header">
          <h2>{es.reservations.voucher.heading}</h2>
        </div>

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
      </section>

      {statusDialog.dialog}
      {restoreDialog.dialog}
    </div>
  );
}
