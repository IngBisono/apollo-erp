import { reservationService, TODAY } from "../e2e/unplanned-fixture";
import type { OperationService } from "../src/api/operations-api";
import type {
  ServiceCost,
  ServiceCostOption,
  ServiceCostOptions,
  SupplierService,
} from "../src/api/service-costs-api";
import { airport, supplierIds, vanRate } from "./supplier-rates-fixture";

export const HOTEL_ID = "33333333-0000-4000-8000-000000000001";
export const suvRateId = "44444444-4444-4444-8444-444444444449";

/** A synthetic arrival that a supplier performs. */
export function suppliedService(overrides: Partial<OperationService> = {}): OperationService {
  return {
    ...reservationService({ adults: 2, children: 1, planning_status: "assigned", attention: [] }),
    assignment: {
      kind: "supplier",
      supplier_id: supplierIds.transport,
      supplier_name: "Transporte Ficticio",
      driver_name: null,
      vehicle_label: null,
    },
    ...overrides,
  } as OperationService;
}

export function costEntry(overrides: Partial<ServiceCost> = {}): ServiceCost {
  return {
    revision: 1,
    status: "agreed",
    supplier_id: supplierIds.transport,
    supplier_name: "Transporte Ficticio",
    service_date: TODAY,
    rate_id: vanRate.id,
    rate_revision: 2,
    currency: "USD",
    amount: "30.00",
    basis: {
      date: TODAY,
      kind: "arrival",
      origin_id: airport.id,
      destination_id: HOTEL_ID,
      mode: "private",
      adults: 2,
      children: 1,
      infants: 0,
    },
    lines: [{ concept: "service", quantity: 1, unit_amount: "30.00", subtotal: "30.00" }],
    candidates: [],
    committed_at: "2026-12-20T15:00:00Z",
    actor_name: null,
    quantity_source: null,
    chosen: false,
    reason: null,
    ...overrides,
  };
}

const unpriced = {
  rate_id: null,
  rate_revision: null,
  currency: null,
  amount: null,
  lines: [],
};

export const vanOption: ServiceCostOption = {
  rate_id: vanRate.id,
  rate_revision: 2,
  charge_unit: "service",
  name: "Van",
  currency: "USD",
  amount: "30.00",
};
export const suvOption: ServiceCostOption = {
  ...vanOption,
  rate_id: suvRateId,
  name: "SUV",
  currency: "DOP",
  amount: "1500.00",
};

export const ambiguousCost = costEntry({
  ...unpriced,
  status: "ambiguous",
  candidates: [vanOption, suvOption],
});
export const noRateCost = costEntry({ ...unpriced, status: "none" });
export const pendingCost = costEntry({
  status: "rule_pending",
  amount: null,
  lines: [
    { concept: "adult", quantity: 2, unit_amount: "10.00", subtotal: "20.00" },
    { concept: "child", quantity: 1, unit_amount: null, subtotal: null },
  ],
});
export const releasedCost = costEntry({
  ...unpriced,
  revision: 2,
  status: "released",
  supplier_id: null,
  supplier_name: null,
  service_date: null,
  basis: null,
});

export function supplierRow(
  overrides: Partial<Omit<SupplierService, "cost">> & {
    cost?: Partial<SupplierService["cost"]>;
  } = {},
): SupplierService {
  const { cost, ...fields } = overrides;
  return {
    service_id: "aaaa1111-1111-4111-8111-111111111111",
    type: "transfer",
    reservation_id: "cccc1111-1111-4111-8111-111111111111",
    route_id: "dddd1111-1111-4111-8111-111111111111",
    branch_id: "puj-01",
    code: "R-0101",
    origin_name: "Aeropuerto Punta Cana",
    destination_name: "Hotel Sol Bávaro",
    excursion_name: null,
    shift_name: null,
    supplier_id: supplierIds.transport,
    supplier_name: "Transporte Ficticio",
    service_date: TODAY,
    execution_status: "pending",
    withdrawn: false,
    ...fields,
    cost: {
      status: "agreed",
      revision: 1,
      rate_id: vanRate.id,
      rate_revision: 2,
      currency: "USD",
      amount: "30.00",
      committed_at: "2026-12-20T15:00:00Z",
      ...cost,
    },
  };
}

export const unresolvedCost = {
  rate_id: null,
  rate_revision: null,
  currency: null,
  amount: null,
};

/** The published rules of the choice: revision first, then the rate, then the reason. */
export class CostLedger {
  readonly writes: Record<string, unknown>[] = [];
  readonly #operations = new Map<string, ServiceCost>();

  constructor(
    public entries: ServiceCost[],
    public rates: ServiceCostOption[],
  ) {}

  options(): ServiceCostOptions {
    return { revision: this.entries[0]?.revision ?? 0, rates: this.rates };
  }

  choose(body: {
    operation_id: string;
    expected_revision: number;
    rate_id: string;
    reason?: string | null;
  }): { status: number; code?: string; cost?: ServiceCost } {
    this.writes.push(body);
    const done = this.#operations.get(body.operation_id);
    if (done) return { status: 200, cost: done };
    const current = this.entries[0];
    if ((current?.revision ?? 0) !== body.expected_revision) {
      return { status: 409, code: "conflict" };
    }
    const rate = this.rates.find((item) => item.rate_id === body.rate_id);
    if (!rate || (current?.status === "agreed" && !body.reason)) {
      return { status: 422, code: "validation_failed" };
    }
    const cost = costEntry({
      revision: body.expected_revision + 1,
      rate_id: rate.rate_id,
      currency: rate.currency,
      amount: rate.amount,
      lines: [{ concept: "service", quantity: 1, unit_amount: rate.amount, subtotal: rate.amount }],
      committed_at: "2026-12-20T18:20:00Z",
      actor_name: "Persona de Prueba",
      chosen: true,
      reason: body.reason ?? null,
    });
    this.#operations.set(body.operation_id, cost);
    this.entries = [cost, ...this.entries];
    return { status: 200, cost };
  }
}
