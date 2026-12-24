import { useMemo, useSyncExternalStore } from "react";
import { createOperationsApi } from "../../api/operations-api";
import { StatePanel } from "../../components/StatePanel";
import { DriversSection } from "../../features/operations/DriversSection";
import { OperationDetailView } from "../../features/operations/OperationDetailView";
import { OperationsListView } from "../../features/operations/OperationsListView";
import { VehiclesSection } from "../../features/operations/VehiclesSection";
import { es } from "../../i18n/es";
import type { FleetUrlSearch, OperationsUrlSearch } from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasCapability } from "../navigation";

export type OperationsPageView =
  | {
      kind: "list";
      search: OperationsUrlSearch;
      onNavigateSearch: (next: OperationsUrlSearch) => void;
    }
  | { kind: "detail"; serviceId: string }
  | {
      kind: "drivers";
      search: FleetUrlSearch;
      onNavigateSearch: (next: FleetUrlSearch) => void;
    }
  | {
      kind: "vehicles";
      search: FleetUrlSearch;
      onNavigateSearch: (next: FleetUrlSearch) => void;
    };

export function OperationsPage({
  authGateway,
  view,
}: {
  authGateway: AuthGateway;
  view: OperationsPageView;
}) {
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const authorized =
    snapshot.status === "ready" && hasCapability(snapshot.membership, "operations.view");
  const authorizedTitle =
    view.kind === "drivers"
      ? es.routes.operations.driversTitle
      : view.kind === "vehicles"
        ? es.routes.operations.vehiclesTitle
        : es.routes.operations.title;
  const headingRef = useRouteMetadata(authorized ? authorizedTitle : es.routes.forbidden.title);

  const operationsApi = useMemo(() => createOperationsApi(), []);

  if (snapshot.status !== "ready") return null;

  const { membership, csrfToken } = snapshot;

  if (!hasCapability(membership, "operations.view")) {
    return (
      <div className="business-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">{es.operations.eyebrow}</p>
            <h1 ref={headingRef} tabIndex={-1}>
              {es.routes.forbidden.heading}
            </h1>
          </div>
        </div>
        <StatePanel
          kind="error"
          title={es.operations.accessDeniedTitle}
          description={es.operations.accessDeniedDescription}
        />
      </div>
    );
  }

  return (
    <div className="reservations-route-root">
      {view.kind === "list" && (
        <OperationsListView
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
          headingRef={headingRef}
        />
      )}
      {view.kind === "detail" && (
        <OperationDetailView
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          serviceId={view.serviceId}
          headingRef={headingRef}
        />
      )}
      {view.kind === "drivers" && (
        <DriversSection
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
          headingRef={headingRef}
        />
      )}
      {view.kind === "vehicles" && (
        <VehiclesSection
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
          headingRef={headingRef}
        />
      )}
    </div>
  );
}
