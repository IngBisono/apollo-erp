import type { CatalogApi } from "../../../api/catalog-api";
import type { Membership } from "../../../api/identity-response";
import type { PartiesApi } from "../../../api/parties-api";
import { es } from "../../../i18n/es";
import type { ApiRequestError } from "../../../lib/server-errors";
import { type CatalogImportPayloadByKind, normalizeImportKey } from "./import-schemas";
import type { VerifyImportDuplicate } from "./use-catalog-import";

export function createZoneDuplicateVerifier(
  catalogApi: CatalogApi,
  membership: Membership,
): VerifyImportDuplicate<"zones"> {
  return async (payload, error: ApiRequestError, signal) => {
    if (!error.existingId) {
      return {
        outcome: "needs_review",
        reason: es.catalog.import.reviewReasons.duplicateCheckFailed(error.message),
      };
    }

    const existing = await catalogApi.getZone(membership, error.existingId, signal);
    const sameCode = existing.code.trim().toUpperCase() === payload.code.trim().toUpperCase();
    const sameName = normalizeImportKey(existing.name) === normalizeImportKey(payload.name);

    if (sameCode && sameName) {
      return { outcome: "existing" };
    }

    return {
      outcome: "needs_review",
      reason: es.catalog.import.reviewReasons.zoneConflict(existing.code, existing.name),
    };
  };
}

export function createPlaceDuplicateVerifier(
  catalogApi: CatalogApi,
  membership: Membership,
): VerifyImportDuplicate<"places"> {
  return async (payload, error: ApiRequestError, signal) => {
    if (!error.existingId) {
      return {
        outcome: "needs_review",
        reason: es.catalog.import.reviewReasons.duplicateCheckFailed(error.message),
      };
    }

    const existing = await catalogApi.getPlace(membership, error.existingId, signal);
    const sameType = existing.type === payload.type;
    const sameName = normalizeImportKey(existing.name) === normalizeImportKey(payload.name);

    if (sameType && sameName) {
      return { outcome: "existing" };
    }

    return {
      outcome: "needs_review",
      reason: es.catalog.import.reviewReasons.placeConflict(
        existing.name,
        es.catalog.places.types[existing.type],
        existing.iata_code,
      ),
    };
  };
}

const MAX_PARTY_VERIFY_PAGES = 20;

async function verifyPartyProfileExistsByPartnerId(options: {
  kindLabel: string;
  entityName: string;
  existingPartnerId: number | undefined;
  signal: AbortSignal;
  customNeedsManualLinkReason?: string;
  listPage: (
    q: string,
    page: number,
    signal: AbortSignal,
  ) => Promise<{
    data: ReadonlyArray<{ partner_id: number; name: string | null }>;
    has_more: boolean;
  }>;
}) {
  const {
    kindLabel,
    entityName,
    existingPartnerId,
    signal,
    customNeedsManualLinkReason,
    listPage,
  } = options;
  const needsManualLinkReason =
    customNeedsManualLinkReason ??
    es.catalog.import.reviewReasons.partyNeedsManualLink(kindLabel, entityName);
  if (typeof existingPartnerId !== "number") {
    return {
      outcome: "needs_review" as const,
      reason: needsManualLinkReason,
    };
  }

  const targetNameKey = normalizeImportKey(entityName);
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_PARTY_VERIFY_PAGES) {
    if (signal.aborted) {
      return {
        outcome: "needs_review" as const,
        reason: es.catalog.import.reviewReasons.duplicateCheckAborted,
      };
    }
    const response = await listPage(entityName, page, signal);
    const match = response.data.find(
      (item) =>
        item.partner_id === existingPartnerId &&
        item.name !== null &&
        normalizeImportKey(item.name) === targetNameKey,
    );
    if (match) {
      return { outcome: "existing" as const };
    }
    hasMore = response.has_more;
    page += 1;
  }

  return {
    outcome: "needs_review" as const,
    reason: needsManualLinkReason,
  };
}

export function createAgencyDuplicateVerifier(
  partiesApi: PartiesApi,
  membership: Membership,
): VerifyImportDuplicate<"agencies"> {
  return (payload: CatalogImportPayloadByKind["agencies"], error: ApiRequestError, signal) =>
    verifyPartyProfileExistsByPartnerId({
      kindLabel: es.catalog.import.kinds.agencies,
      entityName: payload.partner.name,
      existingPartnerId: error.existingPartnerId,
      signal,
      listPage: (q, page, abortSignal) =>
        partiesApi.listAgencies(membership, { q, page }, abortSignal),
    });
}

export function createSupplierDuplicateVerifier(
  partiesApi: PartiesApi,
  membership: Membership,
): VerifyImportDuplicate<"suppliers"> {
  return (payload: CatalogImportPayloadByKind["suppliers"], error: ApiRequestError, signal) =>
    verifyPartyProfileExistsByPartnerId({
      kindLabel: es.catalog.import.kinds.suppliers,
      entityName: payload.partner.name,
      existingPartnerId: error.existingPartnerId,
      signal,
      listPage: (q, page, abortSignal) =>
        partiesApi.listSuppliers(membership, { q, page }, abortSignal),
    });
}

export function createContactDuplicateVerifier(
  partiesApi: PartiesApi,
  membership: Membership,
): VerifyImportDuplicate<"contacts"> {
  return (payload: CatalogImportPayloadByKind["contacts"], error: ApiRequestError, signal) =>
    verifyPartyProfileExistsByPartnerId({
      kindLabel: es.catalog.import.kinds.contacts,
      entityName: payload.body.partner.name,
      existingPartnerId: error.existingPartnerId,
      signal,
      customNeedsManualLinkReason: es.catalog.import.reviewReasons.contactNeedsManualLink(
        payload.body.partner.name,
        payload.agencyName,
      ),
      listPage: (q, page, abortSignal) =>
        partiesApi.listContacts(membership, payload.agencyId, { q, page }, abortSignal),
    });
}
