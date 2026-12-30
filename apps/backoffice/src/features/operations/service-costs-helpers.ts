import type { OperationService } from "../../api/operations-api";
import type { ServiceCost, SupplierServiceStatus } from "../../api/service-costs-api";
import { es } from "../../i18n/es";
import { isValidCalendarDate } from "../../lib/calendar-date";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  MAX_COST_PERIOD_DAYS,
  periodDays,
  serializeCatalogUrlSearch,
} from "../../lib/url-filters";

const copy = es.operations.costs;

/** The kind of cost badge: anything without an amount calls for attention. */
export function costBadgeClass(status: SupplierServiceStatus | "released"): string {
  if (status === "agreed") return "badge badge-active";
  return status === "released" ? "badge" : "badge badge-attention-warn";
}

/** Rates join a port with a zone, so no rate can fit any other transfer. */
export function canHaveSupplierRate(service: OperationService, cost: ServiceCost | null): boolean {
  if (service.type === "excursion") return true;
  const kind = cost?.basis && "kind" in cost.basis ? cost.basis.kind : service.kind;
  return kind === "arrival" || kind === "departure";
}

export type CostSituation = { title: string; explanation: string; todo: string | null };

export function describeCostSituation(
  service: OperationService,
  cost: ServiceCost | null,
): CostSituation {
  const status = cost?.status ?? "none";
  const texts = copy.situations;
  if (status === "agreed") return { ...texts.agreed, todo: null };
  if (status === "released") return { ...texts.released, todo: null };
  if (status === "rule_pending") {
    const missing = (cost?.lines ?? [])
      .filter((line) => line.unit_amount === null)
      .map((line) => copy.missingAges[line.concept])
      .join(" ni ");
    return {
      title: texts.rule_pending.title,
      explanation: texts.rule_pending.explanation(missing || copy.missingAges.other),
      todo: texts.rule_pending.todo,
    };
  }
  if (status === "ambiguous") {
    return {
      title: texts.ambiguous.title,
      explanation: texts.ambiguous.explanation(cost?.candidates.length ?? 0),
      todo: texts.ambiguous.todo,
    };
  }
  if (!canHaveSupplierRate(service, cost)) return { ...texts.unsupported, todo: null };
  return cost ? texts.none : { ...texts.none, explanation: texts.none.unrecorded };
}

/** The supplier's rates that concern this service, with a way back to it. */
export function supplierRatesSearch(service: OperationService, cost: ServiceCost | null) {
  const basis = cost?.basis ?? null;
  const search: CatalogUrlSearch = {
    ...defaultCatalogUrlSearch,
    tab: "tarifas-proveedor",
    return_service: service.id,
    valid_on: basis?.date ?? service.business_date,
    ...(service.assignment?.kind === "supplier"
      ? { supplier_id: service.assignment.supplier_id }
      : {}),
  };
  if (service.type === "excursion") {
    return serializeCatalogUrlSearch({
      ...search,
      service: "excursion",
      excursion_id: service.excursion_id,
    });
  }
  const route = basis && "kind" in basis ? basis : null;
  const departure = (route?.kind ?? service.kind) === "departure";
  return serializeCatalogUrlSearch({
    ...search,
    mode: route?.mode ?? service.mode,
    ...(route ? { origin_id: departure ? route.destination_id : route.origin_id } : {}),
    ...(departure ? { return_departure: 1 as const } : {}),
  });
}

export function costPeriodError(from: string, to: string): string | null {
  const texts = copy.list.periodErrors;
  if (!isValidCalendarDate(from) || !isValidCalendarDate(to)) return texts.required;
  if (from > to) return texts.order;
  return periodDays(from, to) > MAX_COST_PERIOD_DAYS ? texts.tooLong(MAX_COST_PERIOD_DAYS) : null;
}
