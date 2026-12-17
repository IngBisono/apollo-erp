import { es } from "../i18n/es";
import { ApiRequestError, parseApiFailure } from "../lib/server-errors";
import type { Membership } from "./identity-response";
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

type FetchResult = {
  response: Response;
  data?: unknown;
  error?: unknown;
};

function requireMembershipHeader(actor: Membership) {
  return { "X-Apollo-Membership": actor.id };
}

function requireWriteHeaders(actor: Membership, csrf: string) {
  if (typeof csrf !== "string" || !csrf || csrf.length > 512 || /[\r\n\0]/.test(csrf)) {
    throw new ApiRequestError(419, "csrf_mismatch", es.auth.sessionExpired, { uncertain: false });
  }
  return {
    "X-Apollo-Membership": actor.id,
    "X-CSRF-TOKEN": csrf,
  };
}

async function runCatalogCall<T>(
  operation: (signal: AbortSignal) => Promise<FetchResult>,
  fallbackMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  let dispatched = false;
  try {
    signal?.throwIfAborted();
    const bounded = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000);
    dispatched = true;
    const { response, data, error } = await operation(bounded);

    const contentType = response.headers.get("Content-Type") ?? "";
    if (!/^application\/json\s*(?:;|$)/i.test(contentType)) {
      throw new ApiRequestError(response.status || 502, "protocol_error", fallbackMessage, {
        uncertain: true,
      });
    }

    if (!response.ok) {
      throw parseApiFailure(response.status, error, fallbackMessage);
    }

    if (data === undefined) {
      throw new ApiRequestError(502, "protocol_error", fallbackMessage, { uncertain: true });
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiRequestError) {
      throw error;
    }
    throw new ApiRequestError(503, "unavailable", fallbackMessage, { uncertain: dispatched });
  }
}

export function createCatalogApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listZones(actor: Membership, filters: ListZonesFilter = {}, signal?: AbortSignal) {
      return runCatalogCall<CatalogZonePage>(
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
      const result = await runCatalogCall<{ readonly data: CatalogZone }>(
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
      const result = await runCatalogCall<{ readonly data: CatalogZone }>(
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
      const result = await runCatalogCall<{ readonly data: CatalogZone }>(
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
      return runCatalogCall<CatalogZoneHistory>(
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
      return runCatalogCall<CatalogPlacePage>(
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
      const result = await runCatalogCall<{ readonly data: CatalogPlace }>(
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
      const result = await runCatalogCall<{ readonly data: CatalogPlace }>(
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
      const result = await runCatalogCall<{ readonly data: CatalogPlace }>(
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
      return runCatalogCall<CatalogPlaceHistory>(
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
