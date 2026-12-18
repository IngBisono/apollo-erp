import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type CatalogZone = components["schemas"]["CatalogZone"];
export type CatalogZonePage = components["schemas"]["CatalogZonePage"];
export type CatalogZoneChange = components["schemas"]["CatalogZoneChange"];
export type CatalogZoneHistory = components["schemas"]["CatalogZoneHistory"];
export type CatalogZoneCreateInput = components["schemas"]["CatalogZoneCreateInput"];
export type CatalogZoneReviseInput = components["schemas"]["CatalogZoneReviseInput"];

export type CatalogPlace = components["schemas"]["CatalogPlace"];
export type CatalogPlacePage = components["schemas"]["CatalogPlacePage"];
export type CatalogPlaceChange = components["schemas"]["CatalogPlaceChange"];
export type CatalogPlaceHistory = components["schemas"]["CatalogPlaceHistory"];
export type CatalogPlaceCreateInput = components["schemas"]["CatalogPlaceCreateInput"];
export type CatalogPlaceReviseInput = components["schemas"]["CatalogPlaceReviseInput"];
export type CatalogPlaceType = components["schemas"]["CatalogPlaceType"];
export type CatalogAssignment = components["schemas"]["CatalogAssignment"];
export type CatalogAssignmentInput = components["schemas"]["CatalogAssignmentInput"];

export type ListZonesFilter = {
  q?: string;
  active?: "true" | "false";
  page?: number;
};

export type ListPlacesFilter = {
  q?: string;
  active?: "true" | "false";
  type?: CatalogPlaceType;
  zone_id?: string;
  page?: number;
};

export function createCatalogApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listZones(actor: Membership, filters: ListZonesFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<CatalogZonePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/catalog/zones", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.zones.errorTitle,
        signal,
      );
    },

    async getZone(actor: Membership, id: string, signal?: AbortSignal): Promise<CatalogZone> {
      const result = await runPlatformCall<{ readonly data: CatalogZone }>(
        (bounded) =>
          client.GET("/api/apollo/v1/catalog/zones/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.catalog.zones.errorTitle,
        signal,
      );
      return result.data;
    },

    async createZone(
      actor: Membership,
      csrf: string,
      input: CatalogZoneCreateInput,
      signal?: AbortSignal,
    ): Promise<CatalogZone> {
      const result = await runPlatformCall<{ readonly data: CatalogZone }>(
        (bounded) =>
          client.POST("/api/apollo/v1/catalog/zones", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseZone(
      actor: Membership,
      csrf: string,
      id: string,
      input: CatalogZoneReviseInput,
      signal?: AbortSignal,
    ): Promise<CatalogZone> {
      const result = await runPlatformCall<{ readonly data: CatalogZone }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/catalog/zones/{id}", {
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

    getZoneHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<CatalogZoneHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/catalog/zones/{id}/history", {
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

    listPlaces(actor: Membership, filters: ListPlacesFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<CatalogPlacePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/catalog/places", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.type ? { type: filters.type } : {}),
                ...(filters.zone_id ? { zone_id: filters.zone_id } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.places.errorTitle,
        signal,
      );
    },

    async getPlace(actor: Membership, id: string, signal?: AbortSignal): Promise<CatalogPlace> {
      const result = await runPlatformCall<{ readonly data: CatalogPlace }>(
        (bounded) =>
          client.GET("/api/apollo/v1/catalog/places/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.catalog.places.errorTitle,
        signal,
      );
      return result.data;
    },

    async createPlace(
      actor: Membership,
      csrf: string,
      input: CatalogPlaceCreateInput,
      signal?: AbortSignal,
    ): Promise<CatalogPlace> {
      const result = await runPlatformCall<{ readonly data: CatalogPlace }>(
        (bounded) =>
          client.POST("/api/apollo/v1/catalog/places", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async revisePlace(
      actor: Membership,
      csrf: string,
      id: string,
      input: CatalogPlaceReviseInput,
      signal?: AbortSignal,
    ): Promise<CatalogPlace> {
      const result = await runPlatformCall<{ readonly data: CatalogPlace }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/catalog/places/{id}", {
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

    getPlaceHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<CatalogPlaceHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/catalog/places/{id}/history", {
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
  };
}

export type CatalogApi = ReturnType<typeof createCatalogApi>;

const MAX_ZONE_DIRECTORY_PAGES = 20;

export type ZoneDirectory = {
  zones: readonly CatalogZone[];
  byId: ReadonlyMap<string, CatalogZone>;
  truncated: boolean;
};

/**
 * Fetches zones using the standard 25-item paginated directory so places lists
 * and history can resolve zone names without issuing N+1 requests per row.
 */
export async function loadZonesDirectory(
  catalogApi: CatalogApi,
  actor: Membership,
  signal?: AbortSignal,
): Promise<ZoneDirectory> {
  const byId = new Map<string, CatalogZone>();
  const zones: CatalogZone[] = [];
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_ZONE_DIRECTORY_PAGES) {
    const response = await catalogApi.listZones(actor, { page }, signal);
    for (const zone of response.data) {
      if (!byId.has(zone.id)) {
        byId.set(zone.id, zone);
        zones.push(zone);
      }
    }
    hasMore = response.has_more;
    page += 1;
  }

  return {
    zones,
    byId,
    truncated: hasMore,
  };
}

export type OriginDirectory = {
  places: readonly CatalogPlace[];
  byId: ReadonlyMap<string, CatalogPlace>;
  truncated: boolean;
};

/**
 * Fetches airport and seaport origins for transfer rate filters, tables and forms
 * using the standard paginated catalog directory without issuing N+1 per row.
 */
export async function loadOriginsDirectory(
  catalogApi: CatalogApi,
  actor: Membership,
  signal?: AbortSignal,
): Promise<OriginDirectory> {
  const byId = new Map<string, CatalogPlace>();
  const places: CatalogPlace[] = [];
  let truncated = false;

  for (const type of ["airport", "seaport"] as const) {
    let page = 1;
    let hasMore = true;

    while (hasMore && page <= MAX_ZONE_DIRECTORY_PAGES) {
      const response = await catalogApi.listPlaces(actor, { type, page }, signal);
      for (const place of response.data) {
        if (!byId.has(place.id)) {
          byId.set(place.id, place);
          places.push(place);
        }
      }
      hasMore = response.has_more;
      page += 1;
    }

    if (hasMore) {
      truncated = true;
    }
  }

  return {
    places,
    byId,
    truncated,
  };
}
