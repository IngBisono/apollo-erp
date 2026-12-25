import { Link } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { type BusinessSectionId, hasSectionAccess } from "../navigation";

const sectionCopy: Record<
  Exclude<BusinessSectionId, "home">,
  {
    title: string;
    eyebrow: string;
    heading: string;
    unavailableTitle: string;
    unavailableDescription: string;
  }
> = {
  catalog: es.routes.catalog,
  reservations: es.routes.reservations,
  operations: es.routes.operations,
  finance: es.routes.finance,
  settings: es.routes.settings,
};

export function SectionUnavailablePage({
  sectionId,
  authGateway,
}: {
  sectionId: Exclude<BusinessSectionId, "home">;
  authGateway: AuthGateway;
}) {
  const copy = sectionCopy[sectionId];
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const authorized =
    snapshot.status === "ready" && hasSectionAccess(snapshot.membership, sectionId);
  const headingRef = useRouteMetadata(authorized ? copy.title : es.routes.forbidden.title);

  if (snapshot.status !== "ready") return null;

  if (!authorized) {
    return (
      <div className="business-page">
        <div className="page-heading">
          <div>
            <p className="eyebrow">{copy.eyebrow}</p>
            <h1 ref={headingRef} tabIndex={-1}>
              {es.routes.forbidden.heading}
            </h1>
          </div>
        </div>
        <div className="list-panel">
          <StatePanel
            kind="error"
            title={es.routes.forbidden.heading}
            description={es.routes.forbidden.description}
          />
          <div className="section-actions-footer">
            <Link to="/app" className="module-link-action">
              {es.routes.forbidden.backHome}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {copy.heading}
          </h1>
          <p className="muted">
            {snapshot.membership.label} ·{" "}
            {snapshot.membership.scope.branch_id ?? es.auth.allOperator}
          </p>
        </div>
      </div>
      <div className="list-panel">
        <StatePanel
          kind="empty"
          title={copy.unavailableTitle}
          description={copy.unavailableDescription}
        />
        <div className="section-actions-footer">
          <Link to="/app" className="module-link-action">
            {es.routes.notFound.backHome}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function BusinessNotFoundPage() {
  const headingRef = useRouteMetadata(es.routes.notFound.title);
  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.routes.home.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.routes.notFound.heading}
          </h1>
        </div>
      </div>
      <div className="list-panel">
        <StatePanel
          kind="empty"
          title={es.routes.notFound.heading}
          description={es.routes.notFound.description}
        />
        <div className="section-actions-footer">
          <Link to="/app" className="module-link-action">
            {es.routes.notFound.backHome}
          </Link>
        </div>
      </div>
    </div>
  );
}
