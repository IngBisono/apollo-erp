import { Link } from "@tanstack/react-router";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { useSyncExternalStore } from "react";
import { profiles } from "../../features/identity/context-navigation";
import { es } from "../../i18n/es";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { visibleBusinessSections } from "../navigation";

export function HomePage({ authGateway }: { authGateway: AuthGateway }) {
  const headingRef = useRouteMetadata(es.routes.home.title);
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );

  if (snapshot.status !== "ready") return null;

  const { membership } = snapshot;
  const sections = visibleBusinessSections(membership).filter((section) => section.id !== "home");

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.routes.home.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.routes.home.heading}
          </h1>
          <p className="muted">{es.routes.home.subtitle}</p>
        </div>
      </div>

      <section className="editor home-card" aria-labelledby="home-context-heading">
        <h2 id="home-context-heading">
          <ShieldCheck aria-hidden="true" /> {es.routes.home.contextCardTitle}
        </h2>
        <dl className="context-details">
          <dt>{es.shell.profileLabel}</dt>
          <dd>
            {membership.label} ({profiles[membership.profile]})
          </dd>
          <dt>{es.shell.operatorLabel}</dt>
          <dd>{membership.scope.operator_id}</dd>
          <dt>{es.shell.branchLabel}</dt>
          <dd>{membership.scope.branch_id ?? es.auth.allOperator}</dd>
        </dl>
      </section>

      <section className="editor home-sections-card" aria-labelledby="home-modules-heading">
        <h2 id="home-modules-heading">{es.routes.home.modulesTitle}</h2>
        {sections.length === 0 ? (
          <p className="muted">{es.shell.noVisibleSections}</p>
        ) : (
          <ul className="module-links-grid">
            {sections.map((section) => (
              <li key={section.id} className="module-link-item">
                <div>
                  <strong>{section.label}</strong>
                  {!section.hasScreen && (
                    <p className="help">{es.routes.home.inPreparationBadge}</p>
                  )}
                </div>
                {section.hasScreen && (
                  <Link to={section.to} className="module-link-action">
                    <span>{section.label}</span>
                    <ArrowRight aria-hidden="true" />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
