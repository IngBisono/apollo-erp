import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type ExcursionRate = components["schemas"]["ExcursionRate"];
export type ExcursionRateCreate = components["schemas"]["ExcursionRateCreate"];
export type ExcursionRateRevision = components["schemas"]["ExcursionRateRevision"];
export type ExcursionRatePage = components["schemas"]["ExcursionRatePage"];
export type ExcursionRateChange = components["schemas"]["ExcursionRateChange"];
export type ExcursionRateHistoryPage = components["schemas"]["ExcursionRateHistoryPage"];
export type ExcursionRateOption = components["schemas"]["ExcursionRateOption"];
export type ExcursionRateOptions = components["schemas"]["ExcursionRateOptions"];
export type ExcursionRateQuoteLine = components["schemas"]["ExcursionRateQuoteLine"];

export type ExcursionChargeUnit = ExcursionRate["charge_unit"];
export type ExcursionRateCurrency = ExcursionRate["currency"];

export type ListExcursionRatesFilter = {
  excursion_id?: string;
  shift_id?: string;
  agency_id?: string;
  charge_unit?: ExcursionChargeUnit;
  currency?: ExcursionRateCurrency;
  active?: "true" | "false";
  valid_on?: string;
  page?: number;
};

export type ExcursionRateOptionsQuery = {
  excursion_id: string;
  shift_id: string;
  agency_id?: string;
  date: string;
  adults: number;
  children: number;
  infants: number;
  /** Only for unit rates, which use their own minimum when this is lower. */
  units?: number;
};

export function createExcursionRatesApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listExcursionRates(
      actor: Membership,
      filters: ListExcursionRatesFilter = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<ExcursionRatePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/excursions", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.excursion_id ? { excursion_id: filters.excursion_id } : {}),
                ...(filters.shift_id ? { shift_id: filters.shift_id } : {}),
                ...(filters.agency_id ? { agency_id: filters.agency_id } : {}),
                ...(filters.charge_unit ? { charge_unit: filters.charge_unit } : {}),
                ...(filters.currency ? { currency: filters.currency } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.valid_on ? { valid_on: filters.valid_on } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.rates.errorTitle,
        signal,
      );
    },

    async getExcursionRate(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<ExcursionRate> {
      const result = await runPlatformCall<{ readonly data: ExcursionRate }>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/excursions/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        es.catalog.rates.errorTitle,
        signal,
      );
      return result.data;
    },

    async createExcursionRate(
      actor: Membership,
      csrf: string,
      input: ExcursionRateCreate,
      signal?: AbortSignal,
    ): Promise<ExcursionRate> {
      const result = await runPlatformCall<{ readonly data: ExcursionRate }>(
        (bounded) =>
          client.POST("/api/apollo/v1/rates/excursions", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseExcursionRate(
      actor: Membership,
      csrf: string,
      id: string,
      input: ExcursionRateRevision,
      signal?: AbortSignal,
    ): Promise<ExcursionRate> {
      const result = await runPlatformCall<{ readonly data: ExcursionRate }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/rates/excursions/{id}", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    getExcursionRateHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<ExcursionRateHistoryPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/excursions/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.catalog.history.errorTitle,
        signal,
      );
    },

    getExcursionRateOptions(
      actor: Membership,
      query: ExcursionRateOptionsQuery,
      signal?: AbortSignal,
    ) {
      return runPlatformCall<ExcursionRateOptions>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/excursions/options", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                excursion_id: query.excursion_id,
                shift_id: query.shift_id,
                ...(query.agency_id ? { agency_id: query.agency_id } : {}),
                date: query.date,
                adults: String(query.adults),
                children: String(query.children),
                infants: String(query.infants),
                ...(query.units ? { units: String(query.units) } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.excursionRates.checker.errorTitle,
        signal,
      );
    },
  };
}

export type ExcursionRatesApi = ReturnType<typeof createExcursionRatesApi>;
