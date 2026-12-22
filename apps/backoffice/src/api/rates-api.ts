import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type TransferRate = components["schemas"]["TransferRate"];
export type TransferRateCreate = components["schemas"]["TransferRateCreate"];
export type TransferRateRevision = components["schemas"]["TransferRateRevision"];
export type TransferRatePage = components["schemas"]["TransferRatePage"];
export type TransferRateChange = components["schemas"]["TransferRateChange"];
export type TransferRateHistoryPage = components["schemas"]["TransferRateHistoryPage"];
export type TransferRateOption = components["schemas"]["TransferRateOption"];
export type TransferRateOptions = components["schemas"]["TransferRateOptions"];

export type TransferMode = TransferRate["mode"];
export type TransferChargeUnit = TransferRate["charge_unit"];
export type TransferCurrency = TransferRate["currency"];

export type ListTransferRatesFilter = {
  origin_id?: string;
  zone_id?: string;
  mode?: TransferMode;
  agency_id?: string;
  active?: "true" | "false";
  valid_on?: string;
  page?: number;
};

export type TransferRateOptionsQuery = {
  origin_id: string;
  zone_id: string;
  mode: TransferMode;
  agency_id?: string;
  date: string;
  passengers: number;
  direction?: "arrival" | "departure";
};

export function createRatesApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listTransferRates(
      actor: Membership,
      filters: ListTransferRatesFilter = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<TransferRatePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/transfers", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.origin_id ? { origin_id: filters.origin_id } : {}),
                ...(filters.zone_id ? { zone_id: filters.zone_id } : {}),
                ...(filters.mode ? { mode: filters.mode } : {}),
                ...(filters.agency_id ? { agency_id: filters.agency_id } : {}),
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

    async getTransferRate(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<TransferRate> {
      const result = await runPlatformCall<{ readonly data: TransferRate }>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/transfers/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.catalog.rates.errorTitle,
        signal,
      );
      return result.data;
    },

    async createTransferRate(
      actor: Membership,
      csrf: string,
      input: TransferRateCreate,
      signal?: AbortSignal,
    ): Promise<TransferRate> {
      const result = await runPlatformCall<{ readonly data: TransferRate }>(
        (bounded) =>
          client.POST("/api/apollo/v1/rates/transfers", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseTransferRate(
      actor: Membership,
      csrf: string,
      id: string,
      input: TransferRateRevision,
      signal?: AbortSignal,
    ): Promise<TransferRate> {
      const result = await runPlatformCall<{ readonly data: TransferRate }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/rates/transfers/{id}", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id },
            },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    getTransferRateHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<TransferRateHistoryPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/transfers/{id}/history", {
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

    getTransferRateOptions(
      actor: Membership,
      query: TransferRateOptionsQuery,
      signal?: AbortSignal,
    ) {
      return runPlatformCall<TransferRateOptions>(
        (bounded) =>
          client.GET("/api/apollo/v1/rates/transfers/options", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                origin_id: query.origin_id,
                zone_id: query.zone_id,
                mode: query.mode,
                ...(query.agency_id ? { agency_id: query.agency_id } : {}),
                date: query.date,
                passengers: query.passengers,
                ...(query.direction ? { direction: query.direction } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.rates.errorTitle,
        signal,
      );
    },
  };
}

export type RatesApi = ReturnType<typeof createRatesApi>;
