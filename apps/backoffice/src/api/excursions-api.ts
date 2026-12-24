import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type Excursion = components["schemas"]["Excursion"];
export type ExcursionPage = components["schemas"]["ExcursionPage"];
export type ExcursionCreateInput = components["schemas"]["ExcursionCreate"];
export type ExcursionReviseInput = components["schemas"]["ExcursionRevision"];
export type ExcursionChange = components["schemas"]["ExcursionChange"];
export type ExcursionHistory = components["schemas"]["ExcursionHistoryPage"];
export type ExcursionSeason = components["schemas"]["ExcursionSeason"];
export type ExcursionSeasonInput = components["schemas"]["ExcursionSeasonInput"];
export type ExcursionShift = components["schemas"]["ExcursionShift"];
export type ExcursionShiftInput = components["schemas"]["ExcursionShiftInput"];
export type ExcursionActiveShift = components["schemas"]["ExcursionActiveShift"];
export type ExcursionSupplierRef = components["schemas"]["ExcursionSupplierRef"];
export type ExcursionUnavailabilityReason = components["schemas"]["ExcursionUnavailabilityReason"];
export type ExcursionAvailability = components["schemas"]["ExcursionAvailability"];
export type ExcursionPickup = components["schemas"]["ExcursionPickup"];
export type ExcursionPickupPage = components["schemas"]["ExcursionPickupPage"];
export type ExcursionPickupCreateInput = components["schemas"]["ExcursionPickupCreate"];
export type ExcursionPickupReviseInput = components["schemas"]["ExcursionPickupRevision"];
export type ExcursionPickupChange = components["schemas"]["ExcursionPickupChange"];
export type ExcursionPickupHistory = components["schemas"]["ExcursionPickupHistoryPage"];

export type ListExcursionsFilter = {
  name?: string;
  active?: "true" | "false";
  page?: number;
};

export type ListExcursionPickupsFilter = {
  place_id?: string;
  shift_id?: string;
  active?: "true" | "false";
  page?: number;
};

export type ExcursionAvailabilityQuery = {
  date: string;
  adults: number;
  children: number;
  infants: number;
};

export type ExcursionPickupLookupQuery = {
  place_id: string;
  shift_id?: string;
  supplier_id?: string;
};

export function createExcursionsApi(
  client: ReturnType<typeof createPlatformClient> = createPlatformClient(),
) {
  return {
    listExcursions(actor: Membership, filters: ListExcursionsFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<ExcursionPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.name?.trim() ? { name: filters.name.trim() } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.excursions.errorTitle,
        signal,
      );
    },

    async getExcursion(actor: Membership, id: string, signal?: AbortSignal): Promise<Excursion> {
      const result = await runPlatformCall<{ readonly data: Excursion }>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.catalog.excursions.errorTitle,
        signal,
      );
      return result.data;
    },

    async createExcursion(
      actor: Membership,
      csrf: string,
      input: ExcursionCreateInput,
      signal?: AbortSignal,
    ): Promise<Excursion> {
      const result = await runPlatformCall<{ readonly data: Excursion }>(
        (bounded) =>
          client.POST("/api/apollo/v1/excursions", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseExcursion(
      actor: Membership,
      csrf: string,
      id: string,
      input: ExcursionReviseInput,
      signal?: AbortSignal,
    ): Promise<Excursion> {
      const result = await runPlatformCall<{ readonly data: Excursion }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/excursions/{id}", {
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

    getExcursionHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<ExcursionHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}/history", {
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

    async checkAvailability(
      actor: Membership,
      id: string,
      query: ExcursionAvailabilityQuery,
      signal?: AbortSignal,
    ): Promise<ExcursionAvailability> {
      const result = await runPlatformCall<{ readonly data: ExcursionAvailability }>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}/availability", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: {
                date: query.date,
                adults: String(query.adults),
                children: String(query.children),
                infants: String(query.infants),
              },
            },
            signal: bounded,
          }),
        es.catalog.excursions.checker.availabilityErrorTitle,
        signal,
      );
      return result.data;
    },

    async resolvePickup(
      actor: Membership,
      id: string,
      query: ExcursionPickupLookupQuery,
      signal?: AbortSignal,
    ): Promise<ExcursionPickup | null> {
      const result = await runPlatformCall<{ readonly data: ExcursionPickup | null }>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}/pickup", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: {
                place_id: query.place_id,
                ...(query.shift_id ? { shift_id: query.shift_id } : {}),
                ...(query.supplier_id ? { supplier_id: query.supplier_id } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.excursions.checker.pickupErrorTitle,
        signal,
      );
      return result.data;
    },

    listPickups(
      actor: Membership,
      excursionId: string,
      filters: ListExcursionPickupsFilter = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<ExcursionPickupPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}/pickups", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id: excursionId },
              query: {
                ...(filters.place_id ? { place_id: filters.place_id } : {}),
                ...(filters.shift_id ? { shift_id: filters.shift_id } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.excursions.pickups.errorTitle,
        signal,
      );
    },

    async getPickup(
      actor: Membership,
      excursionId: string,
      pickupId: string,
      signal?: AbortSignal,
    ): Promise<ExcursionPickup> {
      const result = await runPlatformCall<{ readonly data: ExcursionPickup }>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}/pickups/{pickup}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id: excursionId, pickup: pickupId },
            },
            signal: bounded,
          }),
        es.catalog.excursions.pickups.errorTitle,
        signal,
      );
      return result.data;
    },

    async createPickup(
      actor: Membership,
      csrf: string,
      excursionId: string,
      input: ExcursionPickupCreateInput,
      signal?: AbortSignal,
    ): Promise<ExcursionPickup> {
      const result = await runPlatformCall<{ readonly data: ExcursionPickup }>(
        (bounded) =>
          client.POST("/api/apollo/v1/excursions/{id}/pickups", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id: excursionId },
            },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async revisePickup(
      actor: Membership,
      csrf: string,
      excursionId: string,
      pickupId: string,
      input: ExcursionPickupReviseInput,
      signal?: AbortSignal,
    ): Promise<ExcursionPickup> {
      const result = await runPlatformCall<{ readonly data: ExcursionPickup }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/excursions/{id}/pickups/{pickup}", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { id: excursionId, pickup: pickupId },
            },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    getPickupHistory(
      actor: Membership,
      excursionId: string,
      pickupId: string,
      page = 1,
      signal?: AbortSignal,
    ) {
      return runPlatformCall<ExcursionPickupHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/excursions/{id}/pickups/{pickup}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id: excursionId, pickup: pickupId },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.catalog.history.errorTitle,
        signal,
      );
    },
  };
}

export type ExcursionsApi = ReturnType<typeof createExcursionsApi>;

const MAX_EXCURSION_DIRECTORY_PAGES = 20;

export type ExcursionDirectory = {
  excursions: readonly Excursion[];
  byId: ReadonlyMap<string, Excursion>;
  truncated: boolean;
};

/** Loads active and inactive excursions, with their shifts, so rates can name what they reference. */
export async function loadExcursionsDirectory(
  excursionsApi: Pick<ExcursionsApi, "listExcursions">,
  actor: Membership,
  signal?: AbortSignal,
): Promise<ExcursionDirectory> {
  const byId = new Map<string, Excursion>();
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_EXCURSION_DIRECTORY_PAGES) {
    const response = await excursionsApi.listExcursions(actor, { page }, signal);
    for (const excursion of response.data) {
      byId.set(excursion.id, excursion);
    }
    hasMore = response.has_more;
    page += 1;
  }

  return { excursions: [...byId.values()], byId, truncated: hasMore };
}
