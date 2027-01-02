import type { ExcursionChargeUnit, ExcursionRateCurrency } from "../api/excursion-rates-api";
import type { OperationAssignee, OperationIndicator } from "../api/operations-api";
import type { ReservationSearchCriterion } from "../api/reservations-api";
import {
  addCalendarDays,
  addCalendarMonths,
  isValidCalendarDate,
  isValidCalendarMonth,
  todayInSantoDomingo,
} from "./calendar-date";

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
  | "tarifas-excursion"
  | "tarifas-proveedor"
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
  supplier_id?: string;
  valid_on: string;
  excursion_id?: string;
  /** Only meaningful together with `excursion_id`. */
  shift_id?: string;
  charge_unit?: ExcursionChargeUnit;
  currency?: ExcursionRateCurrency;
  /** Service whose cost sent somebody to the supplier rates, to go back to it. */
  return_service?: string;
  /** That service is a departure, which only the rates of both directions cover. */
  return_departure?: 1;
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
export const EXCURSION_CHARGE_UNITS = [
  "person",
  "group",
  "unit",
] as const satisfies readonly ExcursionChargeUnit[];
export const RATE_CURRENCIES = [
  "USD",
  "DOP",
  "EUR",
] as const satisfies readonly ExcursionRateCurrency[];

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
    rawTab === "tarifas-excursion" ||
    rawTab === "tarifas-proveedor" ||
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
  const rawSupplierId = (get("supplier_id") ?? "").trim().toLowerCase();
  const supplier_id = UUID_RE.test(rawSupplierId) ? rawSupplierId : "";
  const rawValidOn = (get("valid_on") ?? "").trim();
  const valid_on = isValidCalendarDate(rawValidOn) ? rawValidOn : "";
  const rawExcursionId = (get("excursion_id") ?? "").trim().toLowerCase();
  const excursion_id = UUID_RE.test(rawExcursionId) ? rawExcursionId : "";
  const rawShiftId = (get("shift_id") ?? "").trim().toLowerCase();
  const shift_id = excursion_id && UUID_RE.test(rawShiftId) ? rawShiftId : "";
  const charge_unit = EXCURSION_CHARGE_UNITS.find((unit) => unit === get("charge_unit"));
  const currency = RATE_CURRENCIES.find((item) => item === get("currency"));
  const rawReturn = tab === "tarifas-proveedor" ? (get("return_service") ?? "") : "";
  const return_service = UUID_RE.test(rawReturn) ? rawReturn : "";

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
    ...(supplier_id ? { supplier_id } : {}),
    valid_on,
    ...(excursion_id ? { excursion_id } : {}),
    ...(shift_id ? { shift_id } : {}),
    ...(charge_unit ? { charge_unit } : {}),
    ...(currency ? { currency } : {}),
    ...(return_service ? { return_service } : {}),
    ...(return_service && get("return_departure") === "1" ? { return_departure: 1 as const } : {}),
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
  const saleRates = search.tab === "tarifas" || search.tab === "tarifas-excursion";
  const supplierRates = search.tab === "tarifas-proveedor";
  const transferRates =
    search.tab === "tarifas" || (supplierRates && search.service !== "excursion");
  const excursionRates =
    search.tab === "tarifas-excursion" || (supplierRates && search.service === "excursion");
  if (search.q.trim() && !saleRates && !supplierRates) {
    out.q = search.q.trim().slice(0, 100);
  }
  if (search.status !== "all") {
    out.status = search.status;
  }
  if (search.tab === "lugares" && search.type !== "all") {
    out.type = search.type;
  }
  if ((search.tab === "lugares" || transferRates) && search.zone_id !== "all") {
    out.zone_id = search.zone_id;
  }
  if (search.tab === "agencias" && search.reference_policy !== "all") {
    out.reference_policy = search.reference_policy;
  }
  if ((search.tab === "proveedores" || supplierRates) && search.service !== "all") {
    out.service = search.service;
  }
  if (transferRates) {
    if (search.origin_id !== "all") out.origin_id = search.origin_id;
    if (search.mode !== "all") out.mode = search.mode;
  }
  if (saleRates && search.agency_id !== "all") out.agency_id = search.agency_id;
  if (supplierRates && search.supplier_id) out.supplier_id = search.supplier_id;
  if (supplierRates && search.return_service) {
    out.return_service = search.return_service;
    if (search.return_departure) out.return_departure = 1;
  }
  if ((saleRates || supplierRates) && search.valid_on) out.valid_on = search.valid_on;
  if (excursionRates) {
    if (search.excursion_id) out.excursion_id = search.excursion_id;
    if (search.excursion_id && search.shift_id) out.shift_id = search.shift_id;
    if (search.charge_unit) out.charge_unit = search.charge_unit;
    if (search.currency) out.currency = search.currency;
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

export function parseReservationType(value: unknown): "transfer" | "excursion" | undefined {
  if (value === "transfer" || value === "traslado") return "transfer";
  if (value === "excursion" || value === "excursión") return "excursion";
}

export type ReservationsUrlSearch = {
  type?: "all" | "transfer" | "excursion";
  status: "all" | "active" | "suspended" | "cancelled";
  date_from: string;
  all_dates: boolean;
  date_to: string;
  /** Empty when there is no search; otherwise its texts are always valid. */
  search_by: ReservationSearchCriterion | "";
  search: string;
  search_destination: string;
  agency_id: string;
  mode: "all" | "private" | "shared";
  rate_status: "all" | "authorized" | "pending";
  page: number;
};

const RATE_STATUSES = ["authorized", "pending"] as const;
const RESERVATION_STATUSES = ["active", "suspended", "cancelled"] as const;

export const RESERVATION_SEARCH_CRITERIA = [
  "code",
  "holder",
  "origin",
  "destination",
  "origin_destination",
  "agency",
  "agency_reference",
  "sales_contact",
] as const satisfies readonly ReservationSearchCriterion[];

/** Criteria whose text names a person: it never reaches the address, the history or `next`. */
export function isPrivateReservationSearch(criterion: string): boolean {
  return criterion === "holder" || criterion === "sales_contact";
}

export const RESERVATION_SEARCH_MAX_LENGTH = 160;

/** Same rule as the API: two characters, not counting spaces or combining marks. */
export function isReservationSearchText(text: string): boolean {
  return (
    text.length <= RESERVATION_SEARCH_MAX_LENGTH &&
    [...text.replace(/[\s\p{Z}\p{M}]+/gu, "")].length >= 2
  );
}

function parseReservationSearch(
  get: (key: string) => string | null,
): Pick<ReservationsUrlSearch, "search_by" | "search" | "search_destination"> {
  const text = (key: string) => (get(key) ?? "").trim();
  // Addresses saved before the search existed carried the code in its own parameter.
  const requested = text("search_by") || (text("code") ? "code" : "");
  const search_by = RESERVATION_SEARCH_CRITERIA.find(
    (criterion) => criterion === requested && !isPrivateReservationSearch(criterion),
  );
  const search = text(text("search_by") ? "search" : "code");
  const search_destination = search_by === "origin_destination" ? text("search_destination") : "";
  return search_by &&
    isReservationSearchText(search) &&
    (search_by !== "origin_destination" || isReservationSearchText(search_destination))
    ? { search_by, search, search_destination }
    : { search_by: "", search: "", search_destination: "" };
}

export function createDefaultReservationsUrlSearch(): ReservationsUrlSearch {
  return {
    date_from: "",
    all_dates: false,
    type: "all",
    status: "all",
    date_to: "",
    search_by: "",
    search: "",
    search_destination: "",
    agency_id: "all",
    mode: "all",
    rate_status: "all",
    page: 1,
  };
}

export function parseReservationsUrlSearch(
  search: URLSearchParams | Record<string, unknown> | string,
): ReservationsUrlSearch {
  const get = (key: string): string | null => {
    if (typeof search === "string") {
      return new URLSearchParams(search).get(key);
    }
    if (search instanceof URLSearchParams) {
      return search.get(key);
    }
    const raw = search[key];
    return typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
      ? String(raw)
      : null;
  };

  const rawAllDates = (get("all_dates") ?? "").trim();
  const rawDateFrom = (get("date_from") ?? "").trim();
  const date_from = isValidCalendarDate(rawDateFrom) ? rawDateFrom : "";
  const all_dates = !date_from && (rawAllDates === "1" || rawAllDates === "true");

  const rawDateTo = (get("date_to") ?? "").trim();
  const date_to = isValidCalendarDate(rawDateTo) ? rawDateTo : "";

  const rawAgencyId = (get("agency_id") ?? "").trim();
  const agency_id = UUID_RE.test(rawAgencyId) ? rawAgencyId : "all";

  const rawMode = (get("mode") ?? "").trim();
  const mode = (RATE_MODES as readonly string[]).includes(rawMode)
    ? (rawMode as ReservationsUrlSearch["mode"])
    : "all";

  const rawStatus = (get("status") ?? "").trim();
  const status = (RESERVATION_STATUSES as readonly string[]).includes(rawStatus)
    ? (rawStatus as ReservationsUrlSearch["status"])
    : "all";

  const rawRateStatus = (get("rate_status") ?? "").trim();
  const rate_status = (RATE_STATUSES as readonly string[]).includes(rawRateStatus)
    ? (rawRateStatus as ReservationsUrlSearch["rate_status"])
    : "all";

  const rawPage = Number(get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;

  return {
    date_from,
    all_dates,
    type: parseReservationType(get("type")) ?? "all",
    status,
    date_to,
    ...parseReservationSearch(get),
    agency_id,
    mode,
    rate_status,
    page,
  };
}

export function serializeReservationsUrlSearch(
  search: ReservationsUrlSearch,
): Partial<Record<keyof ReservationsUrlSearch, string | number>> {
  const out: Partial<Record<keyof ReservationsUrlSearch, string | number>> = {};

  if (search.all_dates && !search.date_from) {
    out.all_dates = "1";
  } else if (search.date_from) {
    out.date_from = search.date_from;
  }

  if (search.type && search.type !== "all") out.type = search.type;
  if (search.status !== "all") out.status = search.status;
  if (search.date_to) out.date_to = search.date_to;
  if (search.search_by && !isPrivateReservationSearch(search.search_by)) {
    out.search_by = search.search_by;
    out.search = search.search;
    if (search.search_destination) out.search_destination = search.search_destination;
  }
  if (search.agency_id !== "all") out.agency_id = search.agency_id;
  if (search.mode !== "all") out.mode = search.mode;
  if (search.rate_status !== "all") out.rate_status = search.rate_status;
  if (search.page > 1) out.page = search.page;

  return out;
}

export type ReservationsCalendarUrlSearch = {
  /** `YYYY-MM`; empty follows the current month in Santo Domingo. */
  month: string;
  /** Open day, always inside `month`; empty when none is open. */
  day: string;
  day_page: number;
  include_cancelled: boolean;
};

export type ReservationsRouteSearch =
  | ({ view: "calendar" } & ReservationsCalendarUrlSearch)
  | ({ view: "list" } & ReservationsUrlSearch);

const RESERVATIONS_LIST_PARAMETERS = [
  ...Object.keys(createDefaultReservationsUrlSearch()),
  "code",
  "holder",
];

/** The calendar is the initial view; any list parameter keeps opening the list. */
export function parseReservationsRouteSearch(
  raw: Record<string, unknown>,
): ReservationsRouteSearch {
  if (raw.view === "list" || RESERVATIONS_LIST_PARAMETERS.some((key) => raw[key] !== undefined)) {
    return { view: "list", ...parseReservationsUrlSearch(raw) };
  }
  const day =
    typeof raw.day === "string" &&
    isValidCalendarDate(raw.day) &&
    isValidCalendarMonth(raw.day.slice(0, 7))
      ? raw.day
      : "";
  const month = typeof raw.month === "string" && isValidCalendarMonth(raw.month) ? raw.month : "";
  const page = Number(raw.day_page ?? 1);
  return {
    view: "calendar",
    month: day ? day.slice(0, 7) : month,
    day,
    day_page: day && Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1,
    include_cancelled: String(raw.include_cancelled) === "true",
  };
}

/** Shortest address of a view: the list only names itself when no filter already implies it. */
export function serializeReservationsRouteSearch(
  search: ReservationsRouteSearch,
): Record<string, string | number | boolean> {
  if (search.view === "list") {
    const filters = serializeReservationsUrlSearch(search);
    return Object.keys(filters).length ? filters : { view: "list" };
  }
  return {
    ...(search.month ? { month: search.month } : {}),
    ...(search.day ? { day: search.day } : {}),
    ...(search.day_page > 1 ? { day_page: search.day_page } : {}),
    ...(search.include_cancelled ? { include_cancelled: true } : {}),
  };
}

export type OperationsUrlSearch = {
  date: string;
  type: "all" | "transfer" | "excursion";
  planning_status: "all" | "unassigned" | "assigned";
  execution_status: "all" | "pending" | "in_progress" | "completed" | "no_show";
  mode: "all" | "private" | "shared";
  /** One indicator of the day; it never applies to the withdrawn services. */
  indicator: "all" | OperationIndicator;
  sort: "time" | "priority";
  /** Who performs the service, as `driver-<uuid>`. The identifier is opaque; a name never enters the URL. */
  assignee: string;
  /** Shows the services withdrawn from the date instead of the active ones. */
  closed: boolean;
  page: number;
};

const OPERATION_TYPES = ["transfer", "excursion"] as const;
const OPERATION_PLANNING_STATUSES = ["unassigned", "assigned"] as const;
const OPERATION_EXECUTION_STATUSES = ["pending", "in_progress", "completed", "no_show"] as const;
/** Indicators in the order in which the screen shows them. */
export const OPERATION_INDICATORS = [
  "next_60",
  "next_120",
  "unassigned",
  "route_changed",
  "resource_conflict",
  "overdue",
  "no_show",
  "unplanned",
  "unregularized",
] as const satisfies readonly OperationIndicator[];

/** Reads the assignee of the URL; anything that is not a kind and an identifier counts as no filter. */
export function parseOperationAssignee(
  value: string,
): Pick<OperationAssignee, "kind" | "id"> | undefined {
  const [, kind, id] = /^(driver|vehicle|supplier)-(.+)$/.exec(value) ?? [];
  return kind && id && UUID_RE.test(id)
    ? { kind: kind as OperationAssignee["kind"], id }
    : undefined;
}

export function createDefaultOperationsUrlSearch(): OperationsUrlSearch {
  return {
    date: todayInSantoDomingo(),
    type: "all",
    planning_status: "all",
    execution_status: "all",
    mode: "all",
    indicator: "all",
    sort: "time",
    assignee: "all",
    closed: false,
    page: 1,
  };
}

export function parseOperationsUrlSearch(
  search: URLSearchParams | Record<string, unknown> | string,
): OperationsUrlSearch {
  const get = (key: string): string | null => {
    if (typeof search === "string") {
      return new URLSearchParams(search).get(key);
    }
    if (search instanceof URLSearchParams) {
      return search.get(key);
    }
    const raw = search[key];
    return typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
      ? String(raw)
      : null;
  };

  const rawDate = (get("date") ?? "").trim();
  const date = isValidCalendarDate(rawDate) ? rawDate : todayInSantoDomingo();

  const rawType = (get("type") ?? "").trim();
  const type = (OPERATION_TYPES as readonly string[]).includes(rawType)
    ? (rawType as OperationsUrlSearch["type"])
    : "all";

  const rawPlanning = (get("planning_status") ?? "").trim();
  const planning_status = (OPERATION_PLANNING_STATUSES as readonly string[]).includes(rawPlanning)
    ? (rawPlanning as OperationsUrlSearch["planning_status"])
    : "all";

  const rawExecution = (get("execution_status") ?? "").trim();
  const execution_status = (OPERATION_EXECUTION_STATUSES as readonly string[]).includes(
    rawExecution,
  )
    ? (rawExecution as OperationsUrlSearch["execution_status"])
    : "all";

  const rawMode = (get("mode") ?? "").trim();
  const mode =
    type === "excursion"
      ? "all"
      : (RATE_MODES as readonly string[]).includes(rawMode)
        ? (rawMode as OperationsUrlSearch["mode"])
        : "all";

  // Withdrawn services have neither indicators nor priority.
  const closed = get("closed") === "true";
  const rawIndicator = (get("indicator") ?? "").trim();
  const indicator =
    !closed && (OPERATION_INDICATORS as readonly string[]).includes(rawIndicator)
      ? (rawIndicator as OperationIndicator)
      : "all";
  const sort = !closed && get("sort") === "priority" ? "priority" : "time";
  const rawAssignee = (get("assignee") ?? "").trim();
  const assignee = parseOperationAssignee(rawAssignee) ? rawAssignee : "all";

  const rawPage = Number(get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;

  return {
    date,
    type,
    planning_status,
    execution_status,
    mode,
    indicator,
    sort,
    assignee,
    closed,
    page,
  };
}

export function serializeOperationsUrlSearch(
  search: OperationsUrlSearch,
): Partial<Record<keyof OperationsUrlSearch, string | number | boolean>> {
  const out: Partial<Record<keyof OperationsUrlSearch, string | number | boolean>> = {};
  const today = todayInSantoDomingo();

  if (search.date && search.date !== today) {
    out.date = search.date;
  }
  if (search.type !== "all") {
    out.type = search.type;
  }
  if (search.planning_status !== "all") {
    out.planning_status = search.planning_status;
  }
  if (search.execution_status !== "all") {
    out.execution_status = search.execution_status;
  }
  if (search.type !== "excursion" && search.mode !== "all") {
    out.mode = search.mode;
  }
  if (!search.closed && search.indicator !== "all") {
    out.indicator = search.indicator;
  }
  if (!search.closed && search.sort !== "time") {
    out.sort = search.sort;
  }
  if (search.assignee !== "all") {
    out.assignee = search.assignee;
  }
  if (search.closed) {
    out.closed = true;
  }
  if (search.page > 1) {
    out.page = search.page;
  }

  return out;
}

export const REGULARIZATION_STATUSES = [
  "pending",
  "investigating",
  "regularized",
  "rejected",
] as const;

export type UnplannedUrlSearch = {
  regularization_status: "all" | (typeof REGULARIZATION_STATUSES)[number];
  page: number;
};

export const defaultUnplannedUrlSearch: UnplannedUrlSearch = {
  regularization_status: "all",
  page: 1,
};

/** Anything else is dropped: the names declared in these services never belong in an address. */
export function parseUnplannedUrlSearch(search: Record<string, unknown>): UnplannedUrlSearch {
  const page = Number(search.page ?? 1);
  return {
    regularization_status:
      REGULARIZATION_STATUSES.find((status) => status === search.regularization_status) ?? "all",
    page: Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

export function serializeUnplannedUrlSearch(
  search: UnplannedUrlSearch,
): Record<string, string | number> {
  return {
    ...(search.regularization_status !== "all"
      ? { regularization_status: search.regularization_status }
      : {}),
    ...(search.page > 1 ? { page: search.page } : {}),
  };
}

export const SERVICE_COST_STATUSES = [
  "unresolved",
  "agreed",
  "rule_pending",
  "ambiguous",
  "none",
] as const;
/** Both days included; the API refuses a longer period. */
export const MAX_COST_PERIOD_DAYS = 92;

export type ServiceCostsUrlSearch = {
  from: string;
  to: string;
  supplier_id?: string;
  status: "all" | (typeof SERVICE_COST_STATUSES)[number];
  page: number;
};

export function periodDays(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
}

/** The current month, unless the address says another valid period. */
export function parseServiceCostsUrlSearch(
  search: Record<string, unknown>,
  today = todayInSantoDomingo(),
): ServiceCostsUrlSearch {
  const page = Number(search.page ?? 1);
  const from = String(search.from ?? "");
  const to = String(search.to ?? "");
  const valid =
    isValidCalendarDate(from) &&
    isValidCalendarDate(to) &&
    from <= to &&
    periodDays(from, to) <= MAX_COST_PERIOD_DAYS;
  const firstDay = `${today.slice(0, 7)}-01`;
  const supplier = String(search.supplier_id ?? "");
  return {
    from: valid ? from : firstDay,
    to: valid ? to : addCalendarDays(addCalendarMonths(firstDay, 1), -1),
    ...(UUID_RE.test(supplier) ? { supplier_id: supplier } : {}),
    status: SERVICE_COST_STATUSES.find((status) => status === search.status) ?? "all",
    page: Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

export function serializeServiceCostsUrlSearch(
  search: ServiceCostsUrlSearch,
): Record<string, string | number> {
  return {
    from: search.from,
    to: search.to,
    ...(search.supplier_id ? { supplier_id: search.supplier_id } : {}),
    ...(search.status !== "all" ? { status: search.status } : {}),
    ...(search.page > 1 ? { page: search.page } : {}),
  };
}

export type FleetUrlSearch = {
  status: "all" | "active" | "inactive";
  page: number;
};

export const defaultFleetUrlSearch: FleetUrlSearch = {
  status: "all",
  page: 1,
};

/**
 * Only non-personal filter status and page belong in the URL.
 * Any `q` parameter is deliberately dropped so person/fleet searches never enter URLs or history.
 */
export function parseFleetUrlSearch(
  search: URLSearchParams | Record<string, unknown> | string,
): FleetUrlSearch {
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

  const rawStatus = (get("status") ?? "").trim();
  const status: FleetUrlSearch["status"] =
    rawStatus === "active" || rawStatus === "inactive" ? rawStatus : "all";
  const rawPage = Number(get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;

  return { status, page };
}

export function serializeFleetUrlSearch(
  search: FleetUrlSearch,
): Partial<Record<keyof FleetUrlSearch, string | number>> {
  const out: Partial<Record<keyof FleetUrlSearch, string | number>> = {};
  if (search.status !== "all") {
    out.status = search.status;
  }
  if (search.page > 1) {
    out.page = search.page;
  }
  return out;
}

export const EXPENSE_CATEGORIES = [
  "vehicle_wash",
  "souvenirs",
  "fuel",
  "tolls",
  "parking",
  "other",
] as const;

/** Filters of each finance list. The first status is the one of an address without filters. */
export const FINANCE_STATUSES = {
  rates: ["all", "proposed", "approved"],
  periods: ["all", "open", "closed"],
  approvals: ["pending", "approved", "rejected", "all"],
  billing: ["all", "ready", "no_show", "blocked"],
  invoices: ["all"],
  suppliers: ["completed", "no_show"],
  supplierInvoices: ["all", "pending", "registered", "rejected", "voided"],
  supplierChanges: ["all"],
  supplierPayments: ["all", "pending", "posted", "rejected", "reversed"],
  payables: ["all"],
  supplierStatement: ["all"],
  credits: ["all", "pending", "issued", "rejected"],
  receipts: ["all", "registered", "reversed"],
  receivable: ["all"],
  statement: ["all"],
  exceptions: ["all"],
  movements: ["all"],
  deposits: ["all", "registered", "reversed"],
  closings: ["all", "closed", "reopened"],
  reconciliations: ["all", "open", "closed", "discarded"],
  expenses: ["all", "registered", "voided"],
  entries: ["all"],
} as const;

export type FinanceListView = keyof typeof FINANCE_STATUSES;

export type FinanceUrlSearch<TView extends FinanceListView = FinanceListView> = {
  status: (typeof FINANCE_STATUSES)[TView][number];
  from: string;
  to: string;
  /** Only filters the ledger entries. */
  journal: string;
  supplier?: string;
  /** An agency, or `direct` for the sales without one. */
  agency?: string;
  /** The reservation of a direct sale, as the customer. */
  reservation?: string;
  currency?: "DOP" | "USD";
  branch?: string;
  invoice?: string;
  method?: "cash" | "transfer" | "terminal";
  unapplied?: "true" | "false";
  category?: (typeof EXPENSE_CATEGORIES)[number];
  without_receipt?: "true" | "false";
  overdue?: "true" | "false";
  /** Whose movements are read: the cash box of the branch or its bank. */
  box?: "cash" | "bank";
  page: number;
};

/** Dates the finance contract accepts: the first digits of a year still being typed are not one. */
export function isFinanceDate(value: string): boolean {
  return isValidCalendarDate(value) && /^[2-9]/.test(value);
}

export function parseFinanceUrlSearch<TView extends FinanceListView>(
  view: TView,
  search: Record<string, unknown>,
): FinanceUrlSearch<TView> {
  const statuses: readonly FinanceUrlSearch<TView>["status"][] = FINANCE_STATUSES[view];
  const day = (value: unknown) => (typeof value === "string" && isFinanceDate(value) ? value : "");
  const page = Number(search.page ?? 1);
  const ofBoxes = ["movements", "deposits", "closings", "reconciliations"].includes(view);
  const ofSuppliers = [
    "suppliers",
    "supplierInvoices",
    "supplierChanges",
    "supplierPayments",
    "payables",
    "supplierStatement",
  ].includes(view);
  const text = (value: unknown, pattern: RegExp) =>
    (ofBoxes ||
      ofSuppliers ||
      ["billing", "invoices", "receipts", "receivable", "statement"].includes(view)) &&
    typeof value === "string" &&
    pattern.test(value)
      ? value
      : undefined;
  const supplier = ofSuppliers && text(search.supplier, UUID_RE);
  const invoice = view === "supplierPayments" ? text(search.invoice, UUID_RE) : undefined;
  const ofReceipts = (value: unknown, pattern: RegExp) =>
    view === "receipts" ? text(value, pattern) : undefined;
  // The list of invoices cannot be asked for the direct sales alone.
  const agency =
    view === "billing" && search.agency === "direct"
      ? "direct"
      : ofBoxes || ofSuppliers
        ? undefined
        : text(search.agency, UUID_RE);
  const currency =
    view === "supplierChanges"
      ? undefined
      : (text(search.currency, /^(?:DOP|USD)$/) as "DOP" | "USD" | undefined);
  const branch =
    ofBoxes ||
    view === "expenses" ||
    view === "billing" ||
    view === "receipts" ||
    view === "suppliers" ||
    view === "supplierPayments"
      ? text(search.branch, /^[a-z0-9][a-z0-9-]{2,63}$/)
      : undefined;
  const category =
    view === "expenses"
      ? (EXPENSE_CATEGORIES.find((item) => item === search.category) ?? undefined)
      : undefined;
  const without_receipt =
    view === "expenses" && (search.without_receipt === "true" || search.without_receipt === "false")
      ? (search.without_receipt as "true" | "false")
      : undefined;
  // It has one customer: an agency or the reservation of a direct sale.
  const reservation =
    agency ||
    ofBoxes ||
    ofSuppliers ||
    view === "expenses" ||
    view === "billing" ||
    view === "invoices"
      ? undefined
      : text(search.reservation, UUID_RE);
  const method = ofReceipts(search.method, /^(?:cash|transfer|terminal)$/) as
    | "cash"
    | "transfer"
    | "terminal"
    | undefined;
  const unapplied = ofReceipts(String(search.unapplied), /^(?:true|false)$/) as
    | "true"
    | "false"
    | undefined;
  const overdue =
    view === "receivable"
      ? (text(String(search.overdue), /^(?:true|false)$/) as "true" | "false" | undefined)
      : undefined;
  const box = view === "movements" && text(search.box, /^(?:cash|bank)$/);
  return {
    ...(supplier ? { supplier } : {}),
    ...(invoice ? { invoice } : {}),
    ...(box ? { box: box as "cash" | "bank" } : {}),
    ...(agency ? { agency } : {}),
    ...(reservation ? { reservation } : {}),
    ...(method ? { method } : {}),
    ...(unapplied ? { unapplied } : {}),
    ...(category ? { category } : {}),
    ...(without_receipt ? { without_receipt } : {}),
    ...(overdue ? { overdue } : {}),
    ...(currency ? { currency } : {}),
    ...(branch ? { branch } : {}),
    status: statuses.find((status) => status === search.status) ?? statuses[0],
    // The services to invoice are read by fortnight, which starts on the 1st or the 16th.
    from: view === "billing" && !/-(?:01|16)$/.test(String(search.from)) ? "" : day(search.from),
    to: day(search.to),
    journal:
      view === "entries" &&
      typeof search.journal === "string" &&
      /^[a-z][a-z0-9_]{1,39}$/.test(search.journal)
        ? search.journal
        : "",
    page: Number.isSafeInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

/** The service that arrives chosen to credit it. */
export function parseInvoiceUrlSearch(search: Record<string, unknown>): { service?: string } {
  return typeof search.service === "string" && UUID_RE.test(search.service)
    ? { service: search.service }
    : {};
}

export function serializeFinanceUrlSearch(
  view: FinanceListView,
  search: FinanceUrlSearch,
): Record<string, string | number> {
  return {
    ...(search.status !== FINANCE_STATUSES[view][0] ? { status: search.status } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
    ...(search.journal ? { journal: search.journal } : {}),
    ...(search.supplier ? { supplier: search.supplier } : {}),
    ...(search.agency ? { agency: search.agency } : {}),
    ...(search.currency ? { currency: search.currency } : {}),
    ...(search.branch ? { branch: search.branch } : {}),
    ...(search.invoice ? { invoice: search.invoice } : {}),
    ...(search.reservation ? { reservation: search.reservation } : {}),
    ...(search.method ? { method: search.method } : {}),
    ...(search.unapplied ? { unapplied: search.unapplied } : {}),
    ...(search.category ? { category: search.category } : {}),
    ...(search.without_receipt ? { without_receipt: search.without_receipt } : {}),
    ...(search.overdue ? { overdue: search.overdue } : {}),
    ...(search.box ? { box: search.box } : {}),
    ...(search.page > 1 ? { page: search.page } : {}),
  };
}

export type TrialBalanceUrlSearch = {
  from: string;
  to: string;
};

/** Current month in America/Santo_Domingo by default; keeps explicit valid dates in the URL. */
export function parseTrialBalanceUrlSearch(
  search: Record<string, unknown>,
  today = todayInSantoDomingo(),
): TrialBalanceUrlSearch {
  const firstDay = `${today.slice(0, 7)}-01`;
  const lastDay = addCalendarDays(addCalendarMonths(firstDay, 1), -1);
  const rawFrom = search.from;
  const rawTo = search.to;
  const from =
    rawFrom === ""
      ? ""
      : typeof rawFrom === "string" && isFinanceDate(rawFrom)
        ? rawFrom
        : firstDay;
  const to =
    rawTo === "" ? "" : typeof rawTo === "string" && isFinanceDate(rawTo) ? rawTo : lastDay;
  return { from, to };
}

export function serializeTrialBalanceUrlSearch(
  search: TrialBalanceUrlSearch,
): Record<string, string> {
  return {
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

export type IncomeStatementUrlSearch = {
  from: string;
  to: string;
};

/** January 1 of the current year to today in America/Santo_Domingo by default; keeps explicit valid dates in the URL. */
export function parseIncomeStatementUrlSearch(
  search: Record<string, unknown>,
  today = todayInSantoDomingo(),
): IncomeStatementUrlSearch {
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const rawFrom = search.from;
  const rawTo = search.to;
  const from =
    rawFrom === ""
      ? ""
      : typeof rawFrom === "string" && isFinanceDate(rawFrom)
        ? rawFrom
        : yearStart;
  const to = rawTo === "" ? "" : typeof rawTo === "string" && isFinanceDate(rawTo) ? rawTo : today;
  return { from, to };
}

export function serializeIncomeStatementUrlSearch(
  search: IncomeStatementUrlSearch,
): Record<string, string> {
  return {
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

export type BalanceSheetUrlSearch = {
  as_of: string;
};

/** Today in America/Santo_Domingo by default; keeps an explicit valid date in the URL. */
export function parseBalanceSheetUrlSearch(
  search: Record<string, unknown>,
  today = todayInSantoDomingo(),
): BalanceSheetUrlSearch {
  const rawAsOf = search.as_of;
  const as_of =
    rawAsOf === "" ? "" : typeof rawAsOf === "string" && isFinanceDate(rawAsOf) ? rawAsOf : today;
  return { as_of };
}

export function serializeBalanceSheetUrlSearch(
  search: BalanceSheetUrlSearch,
): Record<string, string> {
  return {
    ...(search.as_of ? { as_of: search.as_of } : {}),
  };
}

export type CashFlowUrlSearch = {
  from: string;
  to: string;
  branch_id: string;
};

/** January 1 of the current year to today in America/Santo_Domingo by default; keeps explicit valid dates and branch in the URL. */
export function parseCashFlowUrlSearch(
  search: Record<string, unknown>,
  today = todayInSantoDomingo(),
): CashFlowUrlSearch {
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const rawFrom = search.from;
  const rawTo = search.to;
  const rawBranch = search.branch_id;
  const from =
    rawFrom === ""
      ? ""
      : typeof rawFrom === "string" && isFinanceDate(rawFrom)
        ? rawFrom
        : yearStart;
  const to = rawTo === "" ? "" : typeof rawTo === "string" && isFinanceDate(rawTo) ? rawTo : today;
  const branch_id =
    typeof rawBranch === "string" && /^[a-z0-9][a-z0-9-]{2,63}$/.test(rawBranch) ? rawBranch : "";
  return { from, to, branch_id };
}

export function serializeCashFlowUrlSearch(search: CashFlowUrlSearch): Record<string, string> {
  return {
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
    ...(search.branch_id ? { branch_id: search.branch_id } : {}),
  };
}
