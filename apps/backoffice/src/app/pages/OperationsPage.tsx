import { useMemo, useSyncExternalStore } from "react";
import { createCatalogApi } from "../../api/catalog-api";
import { createOperationsApi } from "../../api/operations-api";
import { StatePanel } from "../../components/StatePanel";
import { OperationDetailView } from "../../features/operations/OperationDetailView";
import { OperationsListView } from "../../features/operations/OperationsListView";
import { UnplannedListView } from "../../features/operations/UnplannedListView";
import { UnplannedRegisterView } from "../../features/operations/UnplannedRegisterView";
import { es } from "../../i18n/es";
import type { OperationsUrlSearch, UnplannedUrlSearch } from "../../lib/url-filters";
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
      kind: "unplanned";
      search: UnplannedUrlSearch;
      onNavigateSearch: (next: UnplannedUrlSearch) => void;
    }
  | { kind: "register" };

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
  const requiredCapability = view.kind === "register" ? "operations.dispatch" : "operations.view";
  const authorized =
    snapshot.status === "ready" && hasCapability(snapshot.membership, requiredCapability);
  const title =
    view.kind === "unplanned"
      ? es.operations.unplanned.list.title
      : view.kind === "register"
        ? es.operations.unplanned.register.title
        : es.routes.operations.title;
  const headingRef = useRouteMetadata(authorized ? title : es.routes.forbidden.title);

  const operationsApi = useMemo(() => createOperationsApi(), []);
  const catalogApi = useMemo(() => createCatalogApi(), []);

  if (snapshot.status !== "ready") return null;

  const { membership, csrfToken } = snapshot;

  if (!hasCapability(membership, requiredCapability)) {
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
          title={
            view.kind === "register"
              ? es.operations.unplanned.register.deniedTitle
              : es.operations.accessDeniedTitle
          }
          description={
            view.kind === "register"
              ? es.operations.unplanned.register.deniedDescription
              : es.operations.accessDeniedDescription
          }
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
      {view.kind === "unplanned" && (
        <UnplannedListView
          operationsApi={operationsApi}
          membership={membership}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
          headingRef={headingRef}
        />
      )}
      {view.kind === "register" && (
        <UnplannedRegisterView
          key={membership.id}
          operationsApi={operationsApi}
          catalogApi={catalogApi}
          membership={membership}
          csrfToken={csrfToken}
          headingRef={headingRef}
        />
      )}
    </div>
  );
}
