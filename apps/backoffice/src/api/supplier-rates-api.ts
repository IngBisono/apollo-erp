import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

type Schemas = components["schemas"];
type WriteFields = "operation_id" | "expected_revision";

export type SupplierRateKind = "transfer" | "excursion";
export type SupplierRateCurrency = Schemas["SupplierTransferRate"]["currency"];
export type SupplierRateUnit =
  | Schemas["SupplierTransferRate"]["charge_unit"]
  | Schemas["SupplierExcursionRate"]["charge_unit"];

/** What a supplier charges. The kind is added here; the API keeps one resource per kind. */
export type SupplierRate =
  | ({ kind: "transfer" } & Schemas["SupplierTransferRate"])
  | ({ kind: "excursion" } & Schemas["SupplierExcursionRate"]);

export type SupplierRateTerms =
  | ({ kind: "transfer" } & Omit<Schemas["SupplierTransferRateCreate"], WriteFields>)
  | ({ kind: "excursion" } & Omit<Schemas["SupplierExcursionRateCreate"], WriteFields>);

export type SupplierRateChange = Omit<Schemas["SupplierTransferRateChange"], "before" | "after"> & {
  before: SupplierRate | null;
  after: SupplierRate;
};

type Page<T> = { readonly data: readonly T[]; readonly page: number; readonly has_more: boolean };

type SharedFilters = {
  supplier_id?: string;
  active?: "true" | "false";
  valid_on?: string;
  page?: number;
};

export type SupplierRateFilters = SharedFilters &
  (
    | { kind: "transfer"; origin_id?: string; zone_id?: string; mode?: "private" | "shared" }
    | {
        kind: "excursion";
        excursion_id?: string;
        shift_id?: string;
        charge_unit?: Schemas["SupplierExcursionRate"]["charge_unit"];
        currency?: SupplierRateCurrency;
      }
  );

const transfer = (rate: Schemas["SupplierTransferRate"]): SupplierRate => ({
  kind: "transfer",
  ...rate,
});
const excursion = (rate: Schemas["SupplierExcursionRate"]): SupplierRate => ({
  kind: "excursion",
  ...rate,
});

/** Exactly the terms a write accepts, whatever else the source carries. */
export function pickSupplierRateTerms(source: SupplierRateTerms): SupplierRateTerms {
  const shared = {
    supplier_id: source.supplier_id,
    currency: source.currency,
    amount: source.amount,
    child_amount: source.child_amount,
    infant_amount: source.infant_amount,
    starts_on: source.starts_on,
    ends_on: source.ends_on,
    active: source.active,
  };
  return source.kind === "transfer"
    ? {
        kind: "transfer",
        ...shared,
        origin_id: source.origin_id,
        zone_id: source.zone_id,
        mode: source.mode,
        vehicle: source.vehicle,
        max_passengers: source.max_passengers,
        charge_unit: source.charge_unit,
        applies_both_directions: source.applies_both_directions,
      }
    : {
        kind: "excursion",
        ...shared,
        excursion_id: source.excursion_id,
        shift_id: source.shift_id,
        charge_unit: source.charge_unit,
        max_passengers: source.max_passengers,
        unit_name: source.unit_name,
        unit_capacity: source.unit_capacity,
      };
}

function withoutEmpty<T extends object>(query: T): T {
  return Object.fromEntries(
    Object.entries(query).filter(([, value]) => value !== undefined && value !== ""),
  ) as T;
}

export function createSupplierRatesApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);
  const copy = es.catalog.supplierRates;

  return {
    async list(
      actor: Membership,
      filters: SupplierRateFilters,
      signal?: AbortSignal,
    ): Promise<Page<SupplierRate>> {
      const page = filters.page && filters.page > 1 ? filters.page : undefined;
      const header = requireMembershipHeader(actor);
      if (filters.kind === "transfer") {
        const { kind: _kind, ...query } = filters;
        const result = await runPlatformCall<Schemas["SupplierTransferRatePage"]>(
          (bounded) =>
            client.GET("/api/apollo/v1/rates/supplier-transfers", {
              params: { header, query: withoutEmpty({ ...query, page }) },
              signal: bounded,
            }),
          copy.errorTitle,
          signal,
        );
        return { ...result, data: result.data.map(transfer) };
      }
      const { kind: _kind, ...query } = filters;
      const result = await runPlatformCall<Schemas["SupplierExcursionRatePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/supplier-excursions", {
            params: { header, query: withoutEmpty({ ...query, page }) },
            signal: bounded,
          }),
        copy.errorTitle,
        signal,
      );
      return { ...result, data: result.data.map(excursion) };
    },

    async get(
      actor: Membership,
      kind: SupplierRateKind,
      id: string,
      signal?: AbortSignal,
    ): Promise<SupplierRate> {
      const params = { header: requireMembershipHeader(actor), path: { id } };
      if (kind === "transfer") {
        const result = await runPlatformCall<Schemas["SupplierTransferRateResponse"]>(
          (bounded) =>
            client.GET("/api/apollo/v1/rates/supplier-transfers/{id}", { params, signal: bounded }),
          copy.errorTitle,
          signal,
        );
        return transfer(result.data);
      }
      const result = await runPlatformCall<Schemas["SupplierExcursionRateResponse"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/supplier-excursions/{id}", { params, signal: bounded }),
        copy.errorTitle,
        signal,
      );
      return excursion(result.data);
    },

    async create(
      actor: Membership,
      csrf: string,
      input: SupplierRateTerms,
      operationId: string,
    ): Promise<SupplierRate> {
      const params = { header: requireWriteHeaders(actor, csrf) };
      const picked = pickSupplierRateTerms(input);
      const write = { operation_id: operationId, expected_revision: 0 as const };
      if (picked.kind === "transfer") {
        const { kind: _kind, ...terms } = picked;
        const result = await runPlatformCall<Schemas["SupplierTransferRateResponse"]>(
          (bounded) =>
            client.POST("/api/apollo/v1/rates/supplier-transfers", {
              params,
              body: { ...terms, ...write },
              signal: bounded,
            }),
          es.catalog.errors.unknownFailure,
        );
        return transfer(result.data);
      }
      const { kind: _kind, ...terms } = picked;
      const result = await runPlatformCall<Schemas["SupplierExcursionRateResponse"]>(
        (bounded) =>
          client.POST("/api/apollo/v1/rates/supplier-excursions", {
            params,
            body: { ...terms, ...write },
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
      );
      return excursion(result.data);
    },

    async revise(
      actor: Membership,
      csrf: string,
      rate: { id: string; revision: number },
      input: SupplierRateTerms,
      operationId: string,
    ): Promise<SupplierRate> {
      const params = { header: requireWriteHeaders(actor, csrf), path: { id: rate.id } };
      const picked = pickSupplierRateTerms(input);
      const write = { operation_id: operationId, expected_revision: rate.revision };
      if (picked.kind === "transfer") {
        const { kind: _kind, ...terms } = picked;
        const result = await runPlatformCall<Schemas["SupplierTransferRateResponse"]>(
          (bounded) =>
            client.PATCH("/api/apollo/v1/rates/supplier-transfers/{id}", {
              params,
              body: { ...terms, ...write },
              signal: bounded,
            }),
          es.catalog.errors.unknownFailure,
        );
        return transfer(result.data);
      }
      const { kind: _kind, ...terms } = picked;
      const result = await runPlatformCall<Schemas["SupplierExcursionRateResponse"]>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/rates/supplier-excursions/{id}", {
            params,
            body: { ...terms, ...write },
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
      );
      return excursion(result.data);
    },

    async history(
      actor: Membership,
      kind: SupplierRateKind,
      id: string,
      page = 1,
      signal?: AbortSignal,
    ): Promise<Page<SupplierRateChange>> {
      const params = {
        header: requireMembershipHeader(actor),
        path: { id },
        query: page > 1 ? { page } : {},
      };
      if (kind === "transfer") {
        const result = await runPlatformCall<Schemas["SupplierTransferRateHistoryPage"]>(
          (bounded) =>
            client.GET("/api/apollo/v1/rates/supplier-transfers/{id}/history", {
              params,
              signal: bounded,
            }),
          es.catalog.history.errorTitle,
          signal,
        );
        return {
          ...result,
          data: result.data.map((entry) => ({
            ...entry,
            before: entry.before && transfer(entry.before),
            after: transfer(entry.after),
          })),
        };
      }
      const result = await runPlatformCall<Schemas["SupplierExcursionRateHistoryPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/supplier-excursions/{id}/history", {
            params,
            signal: bounded,
          }),
        es.catalog.history.errorTitle,
        signal,
      );
      return {
        ...result,
        data: result.data.map((entry) => ({
          ...entry,
          before: entry.before && excursion(entry.before),
          after: excursion(entry.after),
        })),
      };
    },
  };
}

export type SupplierRatesApi = ReturnType<typeof createSupplierRatesApi>;
