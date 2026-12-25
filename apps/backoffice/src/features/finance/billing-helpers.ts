import type {
  FinanceBillableService,
  FinanceExcludedService,
  FinanceInvoiceLine,
} from "../../api/finance-api";
import { es } from "../../i18n/es";

const copy = es.finance.billing;

/** What to invoice: the fortnight of an agency or services chosen by hand. The day is chosen in the preview. */
export type InvoiceSelection =
  | {
      agency_id: string;
      currency: "DOP" | "USD";
      fortnight_start: string;
      branch_id?: string;
      no_show_ids?: string[];
    }
  | { service_ids: string[] };

type Service = FinanceBillableService | FinanceExcludedService;

export function situationOf(service: FinanceBillableService): "ready" | "no_show" | "blocked" {
  if (service.reason !== null) return "blocked";
  return service.no_show ? "no_show" : "ready";
}

/** Two direct sales with the same holder name may be two people, so each reservation is its own customer. */
export function customerKey(service: Service): string {
  return service.agency_id ?? service.reservation_id;
}

export function customerName(service: Service): string {
  return service.agency_id
    ? (service.agency_name ?? es.catalog.rates.directoryUnavailableName)
    : service.holder_name;
}

export function describeQuantity(
  service: Pick<Service | FinanceInvoiceLine, "quantity" | "charge_unit">,
): string {
  if (service.quantity === null || service.charge_unit === null) return "";
  const [one, many] = copy.units[service.charge_unit];
  return `${service.quantity} ${service.quantity === 1 ? one : many}`;
}

export type BillingGroup = {
  key: string;
  /** Null for the services that have no price yet. */
  currency: string | null;
  services: FinanceBillableService[];
  ready: FinanceBillableService[];
  noShows: number;
  blocked: number;
};

/** One row per possible invoice: a customer and a currency. Those with something to invoice go first. */
export function groupServices(services: readonly FinanceBillableService[]): BillingGroup[] {
  const groups = new Map<string, BillingGroup>();
  for (const service of services) {
    const key = `${customerKey(service)} ${service.currency}`;
    const group = groups.get(key) ?? {
      key,
      currency: service.currency,
      services: [],
      ready: [],
      noShows: 0,
      blocked: 0,
    };
    groups.set(key, group);
    group.services.push(service);
    const situation = situationOf(service);
    if (situation === "ready") group.ready.push(service);
    else if (situation === "no_show") group.noShows += 1;
    else group.blocked += 1;
  }
  return [...groups.values()].sort(
    (one, other) =>
      Number(other.ready.length > 0) - Number(one.ready.length > 0) ||
      customerName(one.services[0]).localeCompare(customerName(other.services[0]), "es") ||
      one.key.localeCompare(other.key),
  );
}
