import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { createCatalogApi } from "../../api/catalog-api";
import { createExcursionRatesApi } from "../../api/excursion-rates-api";
import { createExcursionsApi } from "../../api/excursions-api";
import { createPartiesApi } from "../../api/parties-api";
import { createRatesApi } from "../../api/rates-api";
import { createReservationsApi } from "../../api/reservations-api";
import { StatePanel } from "../../components/StatePanel";
import { ReservationCalendarView } from "../../features/reservations/ReservationCalendarView";
import { ReservationDetailView } from "../../features/reservations/ReservationDetailView";
import { ReservationFormView } from "../../features/reservations/ReservationFormView";
import { ReservationsListView } from "../../features/reservations/ReservationsListView";
import { canReactivateReservations } from "../../features/reservations/reservation-lifecycle";
import { es } from "../../i18n/es";
import type { ReservationsCalendarUrlSearch, ReservationsUrlSearch } from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasCapability } from "../navigation";

export type ReservationsPageView =
  | {
      kind: "calendar";
      search: ReservationsCalendarUrlSearch;
      onNavigateSearch: (next: ReservationsCalendarUrlSearch) => void;
      onNavigateList: (next: ReservationsUrlSearch) => void;
    }
  | {
      kind: "list";
      search: ReservationsUrlSearch;
      onNavigateSearch: (next: ReservationsUrlSearch) => void;
    }
  | { kind: "create"; initialType?: "transfer" | "excursion" }
  | { kind: "detail"; reservationId: string }
  | { kind: "edit"; reservationId: string }
  | { kind: "reactivate"; reservationId: string };

export function ReservationsPage({
  authGateway,
  view,
}: {
  authGateway: AuthGateway;
  view: ReservationsPageView;
}) {
  const title =
    view.kind === "create"
      ? es.reservations.form.createHeading
      : view.kind === "reactivate"
        ? es.reservations.lifecycle.reactivateTitle
        : es.routes.reservations.title;
  const headingRef = useRouteMetadata(title);
  // Calendar and list share one path, so changing between them does not count as a route change.
  const shownKind = useRef(view.kind);
  useEffect(() => {
    if (shownKind.current === view.kind) return;
    shownKind.current = view.kind;
    headingRef.current?.focus();
  }, [view.kind, headingRef]);
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );

  const reservationsApi = useMemo(() => createReservationsApi(), []);
  const excursionsApi = useMemo(() => createExcursionsApi(), []);
  const catalogApi = useMemo(() => createCatalogApi(), []);
  const partiesApi = useMemo(() => createPartiesApi(), []);
  const ratesApi = useMemo(() => createRatesApi(), []);
  const excursionRatesApi = useMemo(() => createExcursionRatesApi(), []);

  if (snapshot.status !== "ready") return null;

  const { membership, csrfToken } = snapshot;

  if (!hasCapability(membership, "reservations.view")) {
    return (
      <div className="business-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">{es.reservations.eyebrow}</p>
            <h1 ref={headingRef} tabIndex={-1}>
              {es.routes.forbidden.heading}
            </h1>
          </div>
        </div>
        <StatePanel
          kind="error"
          title={es.reservations.accessDeniedTitle}
          description={es.reservations.accessDeniedDescription}
        />
      </div>
    );
  }

  const reactivateDenied = view.kind === "reactivate" && !canReactivateReservations(membership);
  if (
    reactivateDenied ||
    ((view.kind === "create" || view.kind === "edit") &&
      !hasCapability(membership, "reservations.write"))
  ) {
    return (
      <div className="business-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">{es.reservations.eyebrow}</p>
            <h1 ref={headingRef} tabIndex={-1}>
              {es.routes.forbidden.heading}
            </h1>
          </div>
        </div>
        <StatePanel
          kind="error"
          title={
            reactivateDenied
              ? es.reservations.lifecycle.reactivateDeniedTitle
              : es.reservations.writeDeniedTitle
          }
          description={
            reactivateDenied
              ? es.reservations.lifecycle.reactivateDeniedDescription
              : es.reservations.writeDeniedDescription
          }
        />
      </div>
    );
  }

  return (
    <div className="reservations-route-root">
      {view.kind === "calendar" && (
        <ReservationCalendarView
          reservationsApi={reservationsApi}
          membership={membership}
          csrfToken={csrfToken}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
          onOpenList={view.onNavigateList}
          headingRef={headingRef}
        />
      )}

      {view.kind === "list" && (
        <ReservationsListView
          reservationsApi={reservationsApi}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
          headingRef={headingRef}
        />
      )}

      {view.kind === "create" && (
        <ReservationFormView
          mode="create"
          initialType={view.initialType}
          reservationsApi={reservationsApi}
          catalogApi={catalogApi}
          excursionsApi={excursionsApi}
          partiesApi={partiesApi}
          ratesApi={ratesApi}
          excursionRatesApi={excursionRatesApi}
          membership={membership}
          csrfToken={csrfToken}
          headingRef={headingRef}
        />
      )}

      {view.kind === "detail" && (
        <ReservationDetailView
          reservationsApi={reservationsApi}
          catalogApi={catalogApi}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          reservationId={view.reservationId}
          headingRef={headingRef}
        />
      )}

      {(view.kind === "edit" || view.kind === "reactivate") && (
        <ReservationFormView
          key={view.kind}
          mode="edit"
          reactivate={view.kind === "reactivate"}
          reservationId={view.reservationId}
          reservationsApi={reservationsApi}
          catalogApi={catalogApi}
          excursionsApi={excursionsApi}
          partiesApi={partiesApi}
          ratesApi={ratesApi}
          excursionRatesApi={excursionRatesApi}
          membership={membership}
          csrfToken={csrfToken}
          headingRef={headingRef}
        />
      )}
    </div>
  );
}
