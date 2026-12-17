import type { PartyPartnerStatus } from "../../api/parties-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_REGEX = /^[0-9+(). xX#-]{1,40}$/;
export const TAX_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9 .-]{0,39}$/;

export const agencyPartnerFieldAliases = {
  "partner.name": "name",
  "partner.tax_id": "tax_id",
  "partner.email": "email",
  "partner.phone": "phone",
} as const;

export const contactPartnerFieldAliases = {
  "partner.name": "name",
  "partner.email": "email",
  "partner.phone": "phone",
} as const;

export const supplierPartnerFieldAliases = {
  "partner.name": "name",
  "partner.tax_id": "tax_id",
  "partner.email": "email",
  "partner.phone": "phone",
  "services.0": "services",
} as const;

export function normalizeOptionalText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function normalizeTaxIdForCompare(value: string | null | undefined): string | null {
  const trimmed = normalizeOptionalText(value);
  if (!trimmed) return null;
  const normalized = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return normalized.length > 0 ? normalized : null;
}

export function isTaxIdFormatOnlyChange(
  values: { tax_id?: string },
  existing: { tax_id: string | null },
): boolean {
  const nextRaw = normalizeOptionalText(values.tax_id);
  const prevRaw = normalizeOptionalText(existing.tax_id);
  if (nextRaw === prevRaw) return false;
  return normalizeTaxIdForCompare(nextRaw) === normalizeTaxIdForCompare(prevRaw);
}

export function buildCompanyPartnerPayload(values: {
  name: string;
  tax_id: string;
  email: string;
  phone: string;
}): {
  name: string;
  tax_id: string | null;
  email: string | null;
  phone: string | null;
} {
  return {
    name: values.name.trim(),
    tax_id: normalizeOptionalText(values.tax_id),
    email: normalizeOptionalText(values.email),
    phone: normalizeOptionalText(values.phone),
  };
}

export function buildContactPartnerPayload(values: {
  name: string;
  email: string;
  phone: string;
}): {
  name: string;
  email: string | null;
  phone: string | null;
} {
  return {
    name: values.name.trim(),
    email: normalizeOptionalText(values.email),
    phone: normalizeOptionalText(values.phone),
  };
}

export function didCompanyCanonicalChange(
  values: { name: string; tax_id: string; email: string; phone: string },
  existing: {
    name: string | null;
    tax_id: string | null;
    email: string | null;
    phone: string | null;
  },
): boolean {
  return (
    values.name.trim() !== (existing.name ?? "") ||
    normalizeTaxIdForCompare(values.tax_id) !== normalizeTaxIdForCompare(existing.tax_id) ||
    normalizeOptionalText(values.email) !== normalizeOptionalText(existing.email) ||
    normalizeOptionalText(values.phone) !== normalizeOptionalText(existing.phone)
  );
}

export function didContactCanonicalChange(
  values: { name: string; email: string; phone: string },
  existing: { name: string | null; email: string | null; phone: string | null },
): boolean {
  return (
    values.name.trim() !== (existing.name ?? "") ||
    normalizeOptionalText(values.email) !== normalizeOptionalText(existing.email) ||
    normalizeOptionalText(values.phone) !== normalizeOptionalText(existing.phone)
  );
}

export function describePartnerStatusExplanation(
  status: PartyPartnerStatus,
): { badge: string; explanation: string } | null {
  if (status === "archived") {
    return {
      badge: es.catalog.parties.archivedBadge,
      explanation: es.catalog.parties.archivedExplanation,
    };
  }
  if (status === "unavailable") {
    return {
      badge: es.catalog.parties.unavailableBadge,
      explanation: es.catalog.parties.unavailableExplanation,
    };
  }
  return null;
}

export function buildCanonicalConflictRows(
  serverRecord: {
    name: string | null;
    tax_id?: string | null;
    email: string | null;
    phone: string | null;
  },
  draft: {
    name?: string;
    tax_id?: string;
    email?: string;
    phone?: string;
  },
  includeTaxId: boolean,
): ConflictFieldComparison[] {
  const rows: ConflictFieldComparison[] = [
    {
      label: es.catalog.parties.fields.name,
      serverValue: serverRecord.name ?? es.catalog.parties.emptyText,
      draftValue: draft.name?.trim() || es.catalog.parties.emptyText,
    },
  ];
  if (includeTaxId) {
    rows.push({
      label: es.catalog.parties.fields.tax_id,
      serverValue: serverRecord.tax_id ?? es.catalog.parties.emptyText,
      draftValue: draft.tax_id?.trim() || es.catalog.parties.emptyText,
    });
  }
  rows.push(
    {
      label: es.catalog.parties.fields.email,
      serverValue: serverRecord.email ?? es.catalog.parties.emptyText,
      draftValue: draft.email?.trim() || es.catalog.parties.emptyText,
    },
    {
      label: es.catalog.parties.fields.phone,
      serverValue: serverRecord.phone ?? es.catalog.parties.emptyText,
      draftValue: draft.phone?.trim() || es.catalog.parties.emptyText,
    },
  );
  return rows;
}
