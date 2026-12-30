import { Link } from "@tanstack/react-router";
import {
  Banknote,
  Building2,
  Compass,
  HandCoins,
  Handshake,
  MapPin,
  Tickets,
  Truck,
} from "lucide-react";
import { useMemo, useSyncExternalStore } from "react";
import { createCatalogApi } from "../../api/catalog-api";
import { createExcursionRatesApi } from "../../api/excursion-rates-api";
import { createExcursionsApi } from "../../api/excursions-api";
import { createPartiesApi } from "../../api/parties-api";
import { createRatesApi } from "../../api/rates-api";
import { createSupplierRatesApi } from "../../api/supplier-rates-api";
import { StatePanel } from "../../components/StatePanel";
import { AgenciesSection } from "../../features/catalog/AgenciesSection";
import { ExcursionRatesSection } from "../../features/catalog/ExcursionRatesSection";
import { ExcursionsSection } from "../../features/catalog/ExcursionsSection";
import { PlacesSection } from "../../features/catalog/PlacesSection";
import { SuppliersSection } from "../../features/catalog/SuppliersSection";
import { TransferRatesSection } from "../../features/catalog/TransferRatesSection";
import { ZonesSection } from "../../features/catalog/ZonesSection";
import { SupplierRatesSection } from "../../features/supplier-rates/SupplierRatesSection";
import { es } from "../../i18n/es";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasCatalogTabAccess, hasSectionAccess } from "../navigation";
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
  const partiesApi = useMemo(() => createPartiesApi(), []);
  const ratesApi = useMemo(() => createRatesApi(), []);
  const excursionRatesApi = useMemo(() => createExcursionRatesApi(), []);
  const excursionsApi = useMemo(() => createExcursionsApi(), []);
  const supplierRatesApi = useMemo(() => createSupplierRatesApi(), []);

  if (snapshot.status !== "ready") {
    return null;
  }

  const { membership, csrfToken } = snapshot;

  if (!hasSectionAccess(membership, "catalog")) {
    return <SectionUnavailablePage sectionId="catalog" authGateway={authGateway} />;
  }

  const canReadAgencies = hasCatalogTabAccess(membership, "agencias");
  const canReadSuppliers = hasCatalogTabAccess(membership, "proveedores");
  const canReadRates = hasCatalogTabAccess(membership, "tarifas");
  const canReadExcursionRates = hasCatalogTabAccess(membership, "tarifas-excursion");
  const canReadSupplierRates = hasCatalogTabAccess(membership, "tarifas-proveedor");
  const canReadExcursions = hasCatalogTabAccess(membership, "excursiones");
  const canReadActiveTab = hasCatalogTabAccess(membership, search.tab);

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
        <p className="muted">
          {canReadSuppliers ? es.catalog.subtitle : es.catalog.subtitleWithoutSuppliers}
        </p>
      </div>

      <nav className="catalog-subnav" aria-label={es.catalog.tabsLabel}>
        <Link
          to="/app/catalogo"
          search={serializeCatalogUrlSearch({ ...defaultCatalogUrlSearch, tab: "zonas" })}
          className="catalog-subnav-link"
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={search.tab === "zonas" ? "page" : undefined}
        >
          <MapPin aria-hidden="true" />
          <span>{es.catalog.tabs.zonas}</span>
        </Link>
        <Link
          to="/app/catalogo"
          search={serializeCatalogUrlSearch({ ...defaultCatalogUrlSearch, tab: "lugares" })}
          className="catalog-subnav-link"
          activeOptions={{ exact: true, includeSearch: true }}
          aria-current={search.tab === "lugares" ? "page" : undefined}
        >
          <Building2 aria-hidden="true" />
          <span>{es.catalog.tabs.lugares}</span>
        </Link>
        {canReadAgencies && (
          <Link
            to="/app/catalogo"
            search={serializeCatalogUrlSearch({ ...defaultCatalogUrlSearch, tab: "agencias" })}
            className="catalog-subnav-link"
            activeOptions={{ exact: true, includeSearch: true }}
            aria-current={search.tab === "agencias" ? "page" : undefined}
          >
            <Handshake aria-hidden="true" />
            <span>{es.catalog.tabs.agencias}</span>
          </Link>
        )}
        {canReadSuppliers && (
          <Link
            to="/app/catalogo"
            search={serializeCatalogUrlSearch({ ...defaultCatalogUrlSearch, tab: "proveedores" })}
            className="catalog-subnav-link"
            activeOptions={{ exact: true, includeSearch: true }}
            aria-current={search.tab === "proveedores" ? "page" : undefined}
          >
            <Truck aria-hidden="true" />
            <span>{es.catalog.tabs.proveedores}</span>
          </Link>
        )}
        {canReadRates && (
          <Link
            to="/app/catalogo"
            search={serializeCatalogUrlSearch({ ...defaultCatalogUrlSearch, tab: "tarifas" })}
            className="catalog-subnav-link"
            activeOptions={{ exact: true, includeSearch: true }}
            aria-current={search.tab === "tarifas" ? "page" : undefined}
          >
            <Banknote aria-hidden="true" />
            <span>{es.catalog.tabs.tarifas}</span>
          </Link>
        )}
        {canReadExcursionRates && (
          <Link
            to="/app/catalogo"
            search={serializeCatalogUrlSearch({
              ...defaultCatalogUrlSearch,
              tab: "tarifas-excursion",
            })}
            className="catalog-subnav-link"
            activeOptions={{ exact: true, includeSearch: true }}
            aria-current={search.tab === "tarifas-excursion" ? "page" : undefined}
          >
            <Tickets aria-hidden="true" />
            <span>{es.catalog.tabs["tarifas-excursion"]}</span>
          </Link>
        )}
        {canReadSupplierRates && (
          <Link
            to="/app/catalogo"
            search={serializeCatalogUrlSearch({
              ...defaultCatalogUrlSearch,
              tab: "tarifas-proveedor",
            })}
            className="catalog-subnav-link"
            activeOptions={{ exact: true, includeSearch: true }}
            aria-current={search.tab === "tarifas-proveedor" ? "page" : undefined}
          >
            <HandCoins aria-hidden="true" />
            <span>{es.catalog.tabs["tarifas-proveedor"]}</span>
          </Link>
        )}
        {canReadExcursions && (
          <Link
            to="/app/catalogo"
            search={serializeCatalogUrlSearch({ ...defaultCatalogUrlSearch, tab: "excursiones" })}
            className="catalog-subnav-link"
            activeOptions={{ exact: true, includeSearch: true }}
            aria-current={search.tab === "excursiones" ? "page" : undefined}
          >
            <Compass aria-hidden="true" />
            <span>{es.catalog.tabs.excursiones}</span>
          </Link>
        )}
      </nav>

      {!canReadActiveTab ? (
        <StatePanel
          kind="error"
          title={es.catalog.tabAccessDeniedTitle}
          description={es.catalog.tabAccessDeniedDescription}
          secondaryAction={{
            label: es.catalog.actions.goToZones,
            onClick: () => updateSearch({ ...defaultCatalogUrlSearch, tab: "zonas" }),
          }}
        />
      ) : search.tab === "zonas" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.zonas}>
          <ZonesSection
            catalogApi={catalogApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : search.tab === "lugares" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.lugares}>
          <PlacesSection
            catalogApi={catalogApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : search.tab === "agencias" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.agencias}>
          <AgenciesSection
            partiesApi={partiesApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : search.tab === "proveedores" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.proveedores}>
          <SuppliersSection
            partiesApi={partiesApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : search.tab === "tarifas" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.tarifas}>
          <TransferRatesSection
            ratesApi={ratesApi}
            catalogApi={catalogApi}
            partiesApi={partiesApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : search.tab === "tarifas-excursion" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs["tarifas-excursion"]}>
          <ExcursionRatesSection
            ratesApi={excursionRatesApi}
            excursionsApi={excursionsApi}
            partiesApi={partiesApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : search.tab === "tarifas-proveedor" ? (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs["tarifas-proveedor"]}>
          <SupplierRatesSection
            ratesApi={supplierRatesApi}
            catalogApi={catalogApi}
            partiesApi={partiesApi}
            excursionsApi={excursionsApi}
            membership={membership}
            csrfToken={csrfToken}
            search={search}
            onSearchChange={updateSearch}
          />
        </section>
      ) : (
        <section className="catalog-tabpanel" aria-label={es.catalog.tabs.excursiones}>
          <ExcursionsSection
            excursionsApi={excursionsApi}
            catalogApi={catalogApi}
            partiesApi={partiesApi}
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
