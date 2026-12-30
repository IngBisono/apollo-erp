import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import { requireMembershipHeader, requireWriteHeaders, runPlatformCall } from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type PartyReferencePolicy = components["schemas"]["PartyReferencePolicy"];
export type PartyService = components["schemas"]["PartyService"];
export type PartyCompanyInput = components["schemas"]["PartyCompanyInput"];
export type PartyContactInput = components["schemas"]["PartyContactInput"];

export type PartyAgencyProfile = components["schemas"]["PartyAgencyProfile"];
export type PartyAgencyRead = components["schemas"]["PartyAgencyRead"];
export type PartyAgencyPage = components["schemas"]["PartyAgencyPage"];
export type PartyAgencyChange = components["schemas"]["PartyAgencyChange"];
export type PartyAgencyHistory = components["schemas"]["PartyAgencyHistory"];
export type PartyAgencyCreateInput = components["schemas"]["PartyAgencyCreateInput"];
export type PartyAgencyReviseInput = components["schemas"]["PartyAgencyReviseInput"];

export type PartyContactProfile = components["schemas"]["PartyContactProfile"];
export type PartyContactRead = components["schemas"]["PartyContactRead"];
export type PartyContactPage = components["schemas"]["PartyContactPage"];
export type PartyContactChange = components["schemas"]["PartyContactChange"];
export type PartyContactHistory = components["schemas"]["PartyContactHistory"];
export type PartyContactCreateInput = components["schemas"]["PartyContactCreateInput"];
export type PartyContactReviseInput = components["schemas"]["PartyContactReviseInput"];

export type PartySupplierProfile = components["schemas"]["PartySupplierProfile"];
export type PartySupplierRead = components["schemas"]["PartySupplierRead"];
export type PartySupplierPage = components["schemas"]["PartySupplierPage"];
export type PartySupplierChange = components["schemas"]["PartySupplierChange"];
export type PartySupplierHistory = components["schemas"]["PartySupplierHistory"];
export type PartySupplierCreateInput = components["schemas"]["PartySupplierCreateInput"];
export type PartySupplierReviseInput = components["schemas"]["PartySupplierReviseInput"];

export type PartyPartnerStatus = PartyAgencyRead["partner_status"];
export type PartyCanonicalField = PartyAgencyChange["canonical_fields"][number];

export type ListAgenciesFilter = {
  q?: string;
  active?: "true" | "false";
  reference_policy?: PartyReferencePolicy;
  page?: number;
};

export type ListContactsFilter = {
  q?: string;
  active?: "true" | "false";
  page?: number;
};

export type ListSuppliersFilter = {
  q?: string;
  active?: "true" | "false";
  service?: PartyService;
  page?: number;
};

export function createPartiesApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listAgencies(actor: Membership, filters: ListAgenciesFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<PartyAgencyPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/agencies", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.reference_policy ? { reference_policy: filters.reference_policy } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.agencies.errorTitle,
        signal,
      );
    },

    async getAgency(actor: Membership, id: string, signal?: AbortSignal): Promise<PartyAgencyRead> {
      const result = await runPlatformCall<{ readonly data: PartyAgencyRead }>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/agencies/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.catalog.agencies.errorTitle,
        signal,
      );
      return result.data;
    },

    async createAgency(
      actor: Membership,
      csrf: string,
      input: PartyAgencyCreateInput,
      signal?: AbortSignal,
    ): Promise<PartyAgencyProfile> {
      const result = await runPlatformCall<{ readonly data: PartyAgencyProfile }>(
        (bounded) =>
          client.POST("/api/apollo/v1/parties/agencies", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseAgency(
      actor: Membership,
      csrf: string,
      id: string,
      input: PartyAgencyReviseInput,
      signal?: AbortSignal,
    ): Promise<PartyAgencyProfile> {
      const result = await runPlatformCall<{ readonly data: PartyAgencyProfile }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/parties/agencies/{id}", {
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

    getAgencyHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<PartyAgencyHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/agencies/{id}/history", {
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

    listContacts(
      actor: Membership,
      agencyId: string,
      filters: ListContactsFilter = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<PartyContactPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/agencies/{agency}/contacts", {
            params: {
              header: requireMembershipHeader(actor),
              path: { agency: agencyId },
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.contacts.errorTitle,
        signal,
      );
    },

    async getContact(
      actor: Membership,
      agencyId: string,
      id: string,
      signal?: AbortSignal,
    ): Promise<PartyContactRead> {
      const result = await runPlatformCall<{ readonly data: PartyContactRead }>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/agencies/{agency}/contacts/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { agency: agencyId, id },
            },
            signal: bounded,
          }),
        es.catalog.contacts.errorTitle,
        signal,
      );
      return result.data;
    },

    async createContact(
      actor: Membership,
      csrf: string,
      agencyId: string,
      input: PartyContactCreateInput,
      signal?: AbortSignal,
    ): Promise<PartyContactProfile> {
      const result = await runPlatformCall<{ readonly data: PartyContactProfile }>(
        (bounded) =>
          client.POST("/api/apollo/v1/parties/agencies/{agency}/contacts", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { agency: agencyId },
            },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseContact(
      actor: Membership,
      csrf: string,
      agencyId: string,
      id: string,
      input: PartyContactReviseInput,
      signal?: AbortSignal,
    ): Promise<PartyContactProfile> {
      const result = await runPlatformCall<{ readonly data: PartyContactProfile }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/parties/agencies/{agency}/contacts/{id}", {
            params: {
              header: requireWriteHeaders(actor, csrf),
              path: { agency: agencyId, id },
            },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    getContactHistory(
      actor: Membership,
      agencyId: string,
      id: string,
      page = 1,
      signal?: AbortSignal,
    ) {
      return runPlatformCall<PartyContactHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/agencies/{agency}/contacts/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { agency: agencyId, id },
              query: page > 1 ? { page } : {},
            },
            signal: bounded,
          }),
        es.catalog.history.errorTitle,
        signal,
      );
    },

    listSuppliers(actor: Membership, filters: ListSuppliersFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<PartySupplierPage>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/suppliers", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                ...(filters.q?.trim() ? { q: filters.q.trim() } : {}),
                ...(filters.active ? { active: filters.active } : {}),
                ...(filters.service ? { service: filters.service } : {}),
                ...(filters.page && filters.page > 1 ? { page: filters.page } : {}),
              },
            },
            signal: bounded,
          }),
        es.catalog.suppliers.errorTitle,
        signal,
      );
    },

    async getSupplier(
      actor: Membership,
      id: string,
      signal?: AbortSignal,
    ): Promise<PartySupplierRead> {
      const result = await runPlatformCall<{ readonly data: PartySupplierRead }>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/suppliers/{id}", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
            },
            signal: bounded,
          }),
        es.catalog.suppliers.errorTitle,
        signal,
      );
      return result.data;
    },

    async createSupplier(
      actor: Membership,
      csrf: string,
      input: PartySupplierCreateInput,
      signal?: AbortSignal,
    ): Promise<PartySupplierProfile> {
      const result = await runPlatformCall<{ readonly data: PartySupplierProfile }>(
        (bounded) =>
          client.POST("/api/apollo/v1/parties/suppliers", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body: input,
            signal: bounded,
          }),
        es.catalog.errors.unknownFailure,
        signal,
      );
      return result.data;
    },

    async reviseSupplier(
      actor: Membership,
      csrf: string,
      id: string,
      input: PartySupplierReviseInput,
      signal?: AbortSignal,
    ): Promise<PartySupplierProfile> {
      const result = await runPlatformCall<{ readonly data: PartySupplierProfile }>(
        (bounded) =>
          client.PATCH("/api/apollo/v1/parties/suppliers/{id}", {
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

    getSupplierHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<PartySupplierHistory>(
        (bounded) =>
          client.GET("/api/apollo/v1/parties/suppliers/{id}/history", {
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

export type PartiesApi = ReturnType<typeof createPartiesApi>;

const MAX_PARTY_DIRECTORY_PAGES = 20;

export type AgencyDirectory = {
  agencies: readonly PartyAgencyRead[];
  byId: ReadonlyMap<string, PartyAgencyRead>;
  truncated: boolean;
};

/**
 * Loads operator agencies using bounded pagination so rate listings can resolve
 * agency names and status without issuing one GET per rate row.
 */
export async function loadAgenciesDirectory(
  partiesApi: PartiesApi,
  actor: Membership,
  signal?: AbortSignal,
): Promise<AgencyDirectory> {
  const byId = new Map<string, PartyAgencyRead>();
  const agencies: PartyAgencyRead[] = [];
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_PARTY_DIRECTORY_PAGES) {
    const response = await partiesApi.listAgencies(actor, { page }, signal);
    for (const agency of response.data) {
      if (!byId.has(agency.id)) {
        byId.set(agency.id, agency);
        agencies.push(agency);
      }
    }
    hasMore = response.has_more;
    page += 1;
  }

  return {
    agencies,
    byId,
    truncated: hasMore,
  };
}

export type SupplierDirectory = {
  suppliers: readonly PartySupplierRead[];
  byId: ReadonlyMap<string, PartySupplierRead>;
  truncated: boolean;
};

/** Every supplier, retired ones included, so what they charged stays readable. */
export async function loadSuppliersDirectory(
  partiesApi: PartiesApi,
  actor: Membership,
  signal?: AbortSignal,
): Promise<SupplierDirectory> {
  const byId = new Map<string, PartySupplierRead>();
  let page = 1;
  let hasMore = true;
  while (hasMore && page <= MAX_PARTY_DIRECTORY_PAGES) {
    const response = await partiesApi.listSuppliers(actor, { page }, signal);
    for (const supplier of response.data) byId.set(supplier.id, supplier);
    hasMore = response.has_more;
    page += 1;
  }
  return { suppliers: [...byId.values()], byId, truncated: hasMore };
}
