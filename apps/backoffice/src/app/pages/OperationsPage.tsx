import { useMemo, useSyncExternalStore } from "react";
import { createOperationsApi } from "../../api/operations-api";
import { StatePanel } from "../../components/StatePanel";
import { OperationDetailView } from "../../features/operations/OperationDetailView";
import { OperationsListView } from "../../features/operations/OperationsListView";
import { es } from "../../i18n/es";
import type { OperationsUrlSearch } from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasCapability } from "../navigation";

export type OperationsPageView =
  | {
      kind: "list";
      search: OperationsUrlSearch;
      onNavigateSearch: (next: OperationsUrlSearch) => void;
    }
  | { kind: "detail"; serviceId: string };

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
  const headingRef = useRouteMetadata(
    authorized ? es.routes.operations.title : es.routes.forbidden.title,
  );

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
    </div>
  );
}
