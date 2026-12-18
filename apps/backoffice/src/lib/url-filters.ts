import { isValidCalendarDate } from "../features/catalog/catalog-format";

export type UrlListFilters = {
  q: string;
  status: string;
  page: number;
};

export type CatalogTab =
  | "zonas"
  | "lugares"
  | "agencias"
  | "proveedores"
  | "tarifas"
  | "excursiones";

export type CatalogUrlSearch = {
  tab: CatalogTab;
  q: string;
  status: "all" | "active" | "inactive";
  type: "all" | "airport" | "seaport" | "lodging" | "point_of_interest";
  zone_id: string;
  reference_policy: "all" | "required" | "optional" | "unused";
  service: "all" | "transport" | "excursion";
  origin_id: string;
  mode: "all" | "private" | "shared";
  agency_id: string;
  valid_on: string;
  excursion_id?: string;
  page: number;
};

export const defaultCatalogUrlSearch: CatalogUrlSearch = {
  tab: "zonas",
  q: "",
  status: "all",
  type: "all",
  zone_id: "all",
  reference_policy: "all",
  service: "all",
  origin_id: "all",
  mode: "all",
  agency_id: "all",
  valid_on: "",
  page: 1,
};

const UUID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const CATALOG_PLACE_TYPES = ["airport", "seaport", "lodging", "point_of_interest"] as const;
const PARTY_POLICIES = ["required", "optional", "unused"] as const;
const PARTY_SERVICES = ["transport", "excursion"] as const;
const RATE_MODES = ["private", "shared"] as const;

export const defaultUrlListFilters: UrlListFilters = {
  q: "",
  status: "all",
  page: 1,
};

export function parseUrlListFilters(
  search: URLSearchParams | Record<string, unknown> | string,
  allowedStatuses: readonly string[] = ["all", "active", "inactive"],
): UrlListFilters {
  const get = (key: string): string | null => {
    if (typeof search === "string") {
      return new URLSearchParams(search).get(key);
    }
    if (search instanceof URLSearchParams) {
      return search.get(key);
    }
    const raw = search[key];
    return typeof raw === "string" || typeof raw === "number" ? String(raw) : null;
  };

  const q = (get("q") ?? "").trim().slice(0, 100);
  const rawStatus = (get("status") ?? "").trim();
  const status = allowedStatuses.includes(rawStatus) ? rawStatus : defaultUrlListFilters.status;
  const rawPage = Number(get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;

  return { q, status, page };
}

export function serializeUrlListFilters(filters: UrlListFilters): Record<string, string> {
  const result: Record<string, string> = {};
  const q = filters.q.trim();
  if (q) result.q = q;
  if (filters.status && filters.status !== defaultUrlListFilters.status) {
    result.status = filters.status;
  }
  if (filters.page > 1) {
    result.page = String(filters.page);
  }
  return result;
}

export function parseCatalogUrlSearch(
  search: URLSearchParams | Record<string, unknown> | string,
): CatalogUrlSearch {
  const get = (key: string): string | null => {
    if (typeof search === "string") {
      return new URLSearchParams(search).get(key);
    }
    if (search instanceof URLSearchParams) {
      return search.get(key);
    }
    const raw = search[key];
    return typeof raw === "string" || typeof raw === "number" ? String(raw) : null;
  };

  const base = parseUrlListFilters(search);
  const rawTab = (get("tab") ?? "").trim();
  const tab: CatalogTab =
    rawTab === "lugares" ||
    rawTab === "agencias" ||
    rawTab === "proveedores" ||
    rawTab === "tarifas" ||
    rawTab === "excursiones"
      ? rawTab
      : "zonas";
  const rawType = (get("type") ?? "").trim();
  const type = (CATALOG_PLACE_TYPES as readonly string[]).includes(rawType)
    ? (rawType as CatalogUrlSearch["type"])
    : "all";
  const rawZoneId = (get("zone_id") ?? "").trim();
  const zone_id = UUID_RE.test(rawZoneId) ? rawZoneId : "all";
  const rawPolicy = (get("reference_policy") ?? "").trim();
  const reference_policy = (PARTY_POLICIES as readonly string[]).includes(rawPolicy)
    ? (rawPolicy as CatalogUrlSearch["reference_policy"])
    : "all";
  const rawService = (get("service") ?? "").trim();
  const service = (PARTY_SERVICES as readonly string[]).includes(rawService)
    ? (rawService as CatalogUrlSearch["service"])
    : "all";
  const rawOriginId = (get("origin_id") ?? "").trim();
  const origin_id = UUID_RE.test(rawOriginId) ? rawOriginId : "all";
  const rawMode = (get("mode") ?? "").trim();
  const mode = (RATE_MODES as readonly string[]).includes(rawMode)
    ? (rawMode as CatalogUrlSearch["mode"])
    : "all";
  const rawAgencyId = (get("agency_id") ?? "").trim();
  const agency_id = UUID_RE.test(rawAgencyId) ? rawAgencyId : "all";
  const rawValidOn = (get("valid_on") ?? "").trim();
  const valid_on = isValidCalendarDate(rawValidOn) ? rawValidOn : "";
  const rawExcursionId = (get("excursion_id") ?? "").trim().toLowerCase();
  const excursion_id = UUID_RE.test(rawExcursionId) ? rawExcursionId : "";

  return {
    tab,
    q: base.q,
    status: base.status as CatalogUrlSearch["status"],
    type,
    zone_id,
    reference_policy,
    service,
    origin_id,
    mode,
    agency_id,
    valid_on,
    ...(excursion_id ? { excursion_id } : {}),
    page: base.page,
  };
}

export function serializeCatalogUrlSearch(
  search: CatalogUrlSearch,
): Partial<Record<keyof CatalogUrlSearch, string | number>> {
  const out: Partial<Record<keyof CatalogUrlSearch, string | number>> = {};
  if (search.tab !== "zonas") {
    out.tab = search.tab;
  }
  if (search.q.trim() && search.tab !== "tarifas") {
    out.q = search.q.trim().slice(0, 100);
  }
  if (search.status !== "all") {
    out.status = search.status;
  }
  if (search.tab === "lugares" && search.type !== "all") {
    out.type = search.type;
  }
  if ((search.tab === "lugares" || search.tab === "tarifas") && search.zone_id !== "all") {
    out.zone_id = search.zone_id;
  }
  if (search.tab === "agencias" && search.reference_policy !== "all") {
    out.reference_policy = search.reference_policy;
  }
  if (search.tab === "proveedores" && search.service !== "all") {
    out.service = search.service;
  }
  if (search.tab === "tarifas") {
    if (search.origin_id !== "all") out.origin_id = search.origin_id;
    if (search.mode !== "all") out.mode = search.mode;
    if (search.agency_id !== "all") out.agency_id = search.agency_id;
    if (search.valid_on) out.valid_on = search.valid_on;
  }
  if (search.tab === "excursiones" && search.excursion_id && UUID_RE.test(search.excursion_id)) {
    out.excursion_id = search.excursion_id;
  }
  if (search.page > 1) {
    out.page = search.page;
  }
  return out;
}

export function toUrlQueryString(filters: UrlListFilters): string {
  const params = new URLSearchParams(serializeUrlListFilters(filters));
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

export function countActiveFilters(filters: UrlListFilters): number {
  let count = 0;
  if (filters.q.trim()) count += 1;
  if (filters.status !== defaultUrlListFilters.status) count += 1;
  return count;
}
