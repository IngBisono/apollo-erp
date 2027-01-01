import type { FinancePaymentTermAgency, FinancePaymentTerms } from "../../api/finance-api";
import type { PartyAgencyRead } from "../../api/parties-api";

export const MIN_PAYMENT_TERM_DAYS = 0;
export const MAX_PAYMENT_TERM_DAYS = 180;

export type PaymentTermAgencyDraft = {
  agency_id: string;
  agency_name: string | null;
  days: string;
  deactivated: boolean;
  originalDays?: number;
};

export type PaymentTermsDraft = {
  revision: number;
  defaultDays: string;
  agencies: PaymentTermAgencyDraft[];
};

const DAYS_RE = /^(?:0|[1-9]\d*)$/;

export function parseTermDays(raw: string): number | "invalid" {
  const trimmed = raw.trim();
  if (!DAYS_RE.test(trimmed)) return "invalid";
  const parsed = Number(trimmed);
  return parsed >= MIN_PAYMENT_TERM_DAYS && parsed <= MAX_PAYMENT_TERM_DAYS ? parsed : "invalid";
}

export function parseOptionalTermDays(raw: string): number | null | "invalid" {
  return raw.trim() === "" ? null : parseTermDays(raw);
}

export function isAvailableAgency(agency: PartyAgencyRead | undefined): boolean {
  return Boolean(
    agency?.active && (agency.partner_status === undefined || agency.partner_status === "available"),
  );
}

export function draftFromPaymentTerms(
  terms: FinancePaymentTerms,
  directoryById: ReadonlyMap<string, PartyAgencyRead>,
): PaymentTermsDraft {
  return {
    revision: terms.revision,
    defaultDays: terms.default_days === null ? "" : String(terms.default_days),
    agencies: terms.agencies.map((agency) => toAgencyDraft(agency, directoryById)),
  };
}

function toAgencyDraft(
  agency: FinancePaymentTermAgency,
  directoryById: ReadonlyMap<string, PartyAgencyRead>,
): PaymentTermAgencyDraft {
  const dir = directoryById.get(agency.agency_id);
  const deactivated = directoryById.size > 0 && !isAvailableAgency(dir);
  return {
    agency_id: agency.agency_id,
    agency_name: agency.agency_name ?? dir?.name ?? null,
    days: String(agency.days),
    deactivated,
    originalDays: agency.days,
  };
}

export function canonicalTermsFingerprint(draft: {
  defaultDays: string;
  agencies: readonly Pick<PaymentTermAgencyDraft, "agency_id" | "days">[];
}): string {
  const sorted = [...draft.agencies]
    .map((entry) => `${entry.agency_id}:${entry.days.trim()}`)
    .sort();
  return JSON.stringify({ defaultDays: draft.defaultDays.trim(), agencies: sorted });
}
