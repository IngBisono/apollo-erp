import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { type CatalogApi, loadOriginsDirectory, loadZonesDirectory } from "../../api/catalog-api";
import { type ExcursionsApi, loadExcursionsDirectory } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import {
  loadSuppliersDirectory,
  type PartiesApi,
  type PartySupplierRead,
} from "../../api/parties-api";
import type { SupplierRateKind } from "../../api/supplier-rates-api";
import { scopedQueryKey } from "../../app/query-client";
import { es } from "../../i18n/es";
import { createExcursionNameResolvers } from "../catalog/excursion-rates-helpers";
import type { SupplierRateNames } from "./supplier-rate-model";

const copy = es.catalog.supplierRates;

/** Same rule as the server: only a current supplier of the service agrees new prices. */
export function offersService(supplier: PartySupplierRead, kind: SupplierRateKind): boolean {
  return (
    supplier.available &&
    supplier.services.includes(kind === "transfer" ? "transport" : "excursion")
  );
}

/** Names and choices of the rates of one kind; nothing of the other kind is requested. */
export function useSupplierRateDirectories(
  apis: { partiesApi: PartiesApi; catalogApi: CatalogApi; excursionsApi: ExcursionsApi },
  membership: Membership,
  kind: SupplierRateKind,
) {
  const { partiesApi, catalogApi, excursionsApi } = apis;
  const suppliers = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "suppliers-directory"),
    queryFn: ({ signal }) => loadSuppliersDirectory(partiesApi, membership, signal),
  });
  const origins = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "origins-directory"),
    queryFn: ({ signal }) => loadOriginsDirectory(catalogApi, membership, signal),
    enabled: kind === "transfer",
  });
  const zones = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zones-directory"),
    queryFn: ({ signal }) => loadZonesDirectory(catalogApi, membership, signal),
    enabled: kind === "transfer",
  });
  const excursions = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "excursions-directory"),
    queryFn: ({ signal }) => loadExcursionsDirectory(excursionsApi, membership, signal),
    enabled: kind === "excursion",
  });

  const names = useMemo<SupplierRateNames>(() => {
    const missing = (loading: boolean) =>
      loading ? es.catalog.rates.directoryLoadingLabel : es.catalog.rates.directoryUnavailableName;
    const excursionNames = createExcursionNameResolvers(excursions.data, excursions.isPending);
    return {
      supplier(id) {
        const supplier = suppliers.data?.byId.get(id);
        if (!supplier) return missing(suppliers.isPending);
        const name = supplier.name ?? es.catalog.rates.directoryUnavailableName;
        return supplier.available ? name : copy.supplierUnavailable(name);
      },
      origin(id) {
        const origin = origins.data?.byId.get(id);
        if (!origin) return missing(origins.isPending);
        return origin.active ? origin.name : `${origin.name} (${es.catalog.places.statusInactive})`;
      },
      zone(id) {
        const zone = zones.data?.byId.get(id);
        if (!zone) return missing(zones.isPending);
        const label = `${zone.code} · ${zone.name}`;
        return zone.active ? label : `${label} (${es.catalog.zones.statusInactive})`;
      },
      excursion: excursionNames.resolveExcursionName,
      shift: (excursionId, shiftId) =>
        excursionNames.resolveShiftName(excursionId, shiftId || null),
    };
  }, [
    excursions.data,
    excursions.isPending,
    origins.data,
    origins.isPending,
    suppliers.data,
    suppliers.isPending,
    zones.data,
    zones.isPending,
  ]);

  const active =
    kind === "transfer" ? [suppliers, origins, zones] : ([suppliers, excursions] as const);
  return {
    names,
    suppliers: suppliers.data,
    origins: origins.data,
    zones: zones.data,
    excursions: excursions.data,
    loading: active.some((query) => query.isPending),
    failed: active.some((query) => query.isError),
    truncated: active.some((query) => query.data?.truncated),
    retry: () => {
      for (const query of active) if (query.isError) void query.refetch();
    },
  };
}

export type SupplierRateDirectories = ReturnType<typeof useSupplierRateDirectories>;
