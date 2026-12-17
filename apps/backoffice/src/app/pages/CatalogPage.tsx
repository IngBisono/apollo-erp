import { Link } from "@tanstack/react-router";
import { Building2, MapPin } from "lucide-react";
import { useMemo, useSyncExternalStore } from "react";
import { createCatalogApi } from "../../api/catalog-api";
import { PlacesSection } from "../../features/catalog/PlacesSection";
import { ZonesSection } from "../../features/catalog/ZonesSection";
import { es } from "../../i18n/es";
import { type CatalogUrlSearch, serializeCatalogUrlSearch } from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasSectionAccess } from "../navigation";
import { SectionUnavailablePage } from "./SectionUnavailablePage";

export function CatalogPage({
  authGateway,
  search,
  onNavigateSearch,
}: {
  authGateway: AuthGateway;
  search: CatalogUrlSearch;
  onNavigateSearch: (next: Partial<Record<keyof CatalogUrlSearch, string | number>>) => void;
}) {
  const headingRef = useRouteMetadata(es.routes.catalog.title);
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const catalogApi = useMemo(() => createCatalogApi(), []);

  if (snapshot.status !== "ready") {
    return null;
  }

  const { membership, csrfToken } = snapshot;

  if (!hasSectionAccess(membership, "catalog")) {
    return <SectionUnavailablePage sectionId="catalog" authGateway={authGateway} />;
  }

  function updateSearch(next: CatalogUrlSearch) {
    onNavigateSearch(serializeCatalogUrlSearch(next));
  }

  return (
    <div className="business-page catalog-page">
      <div className="section-heading">
        <p className="eyebrow">{es.catalog.eyebrow}</p>
        <h1 ref={headingRef} tabIndex={-1}>
          {es.catalog.heading}
        </h1>
        <p className="muted">{es.catalog.subtitle}</p>
      </div>

      <nav className="catalog-subnav" aria-label={es.catalog.tabsLabel}>
        <Link
          to="/app/catalogo"
          search={serializeCatalogUrlSearch({
            tab: "zonas",
            q: "",
            status: "all",
            type: "all",
            zone_id: "all",
            page: 1,
          })}
          className="catalog-subnav-link"
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={search.tab === "zonas" ? "page" : undefined}
        >
          <MapPin aria-hidden="true" />
          <span>{es.catalog.tabs.zonas}</span>
        </Link>
        <Link
          to="/app/catalogo"
          search={serializeCatalogUrlSearch({
            tab: "lugares",
            q: "",
            status: "all",
            type: "all",
            zone_id: "all",
            page: 1,
          })}
          className="catalog-subnav-link"
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={search.tab === "lugares" ? "page" : undefined}
        >
          <Building2 aria-hidden="true" />
          <span>{es.catalog.tabs.lugares}</span>
        </Link>
      </nav>

      {search.tab === "zonas" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.zonas}>
          <ZonesSection
            catalogApi={catalogApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.lugares}>
          <PlacesSection
            catalogApi={catalogApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      )}
    </div>
  );
}
