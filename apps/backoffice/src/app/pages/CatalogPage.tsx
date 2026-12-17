import { Building2, MapPin } from "lucide-react";
import { useMemo, useSyncExternalStore } from "react";
import { createCatalogApi } from "../../api/catalog-api";
import { Button } from "../../components/Button";
import { StatePanel } from "../../components/StatePanel";
import { ZonesSection } from "../../features/catalog/ZonesSection";
import { es } from "../../i18n/es";
import {
  type CatalogTab,
  type CatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasSectionAccess } from "../navigation";
import { useUnsavedChangesController } from "../unsaved-changes";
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
  const unsaved = useUnsavedChangesController();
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

  function switchTab(nextTab: CatalogTab) {
    if (nextTab === search.tab) return;
    unsaved.requestLeaveConfirmation(() => {
      updateSearch({
        tab: nextTab,
        q: "",
        status: "all",
        type: "all",
        zone_id: "all",
        page: 1,
      });
    });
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

      <div className="catalog-tabs" role="tablist" aria-label={es.catalog.tabsLabel}>
        <Button
          role="tab"
          aria-selected={search.tab === "zonas"}
          variant={search.tab === "zonas" ? "primary" : "default"}
          onClick={() => switchTab("zonas")}
        >
          <MapPin aria-hidden="true" />
          {es.catalog.tabs.zonas}
        </Button>
        <Button
          role="tab"
          aria-selected={search.tab === "lugares"}
          variant={search.tab === "lugares" ? "primary" : "default"}
          onClick={() => switchTab("lugares")}
        >
          <Building2 aria-hidden="true" />
          {es.catalog.tabs.lugares}
        </Button>
      </div>

      {search.tab === "zonas" ? (
        <div role="tabpanel" className="catalog-tabpanel" aria-label={es.catalog.tabs.zonas}>
          <ZonesSection
            catalogApi={catalogApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </div>
      ) : (
        <div role="tabpanel" className="catalog-tabpanel" aria-label={es.catalog.tabs.lugares}>
          <StatePanel
            kind="empty"
            title={es.catalog.places.pendingContractTitle}
            description={es.catalog.places.pendingContractDescription}
          />
        </div>
      )}
    </div>
  );
}
