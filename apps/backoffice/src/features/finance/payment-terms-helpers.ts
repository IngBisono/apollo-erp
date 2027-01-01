import type {
  FinancePaymentTermAgency,
  FinancePaymentTerms,
  FinancePaymentTermsChange,
} from "../../api/finance-api";
import type { PartyAgencyRead } from "../../api/parties-api";
import { es } from "../../i18n/es";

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
    agency?.active &&
      (agency.partner_status === undefined || agency.partner_status === "available"),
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

export function formatPaymentTermsChanges(change: FinancePaymentTermsChange): string[] {
  const copy = es.finance.receivable.paymentTerms.historyChanges;
  const lines: string[] = [];
  const labelDefault = (days: number | null) => (days === null ? copy.noDefault : copy.days(days));
  const before = change.before;
  const after = change.after;

  if (before === null) {
    lines.push(copy.defaultSet(labelDefault(after.default_days)));
  } else if (before.default_days !== after.default_days) {
    lines.push(
      copy.defaultChanged(labelDefault(before.default_days), labelDefault(after.default_days)),
    );
  }

  const beforeMap = new Map((before?.agencies ?? []).map((item) => [item.agency_id, item]));
  const afterMap = new Map(after.agencies.map((item) => [item.agency_id, item]));
  const allIds = [...new Set([...beforeMap.keys(), ...afterMap.keys()])].sort();

  for (const agencyId of allIds) {
    const prev = beforeMap.get(agencyId);
    const next = afterMap.get(agencyId);
    const name = next?.agency_name ?? prev?.agency_name ?? agencyId;
    if (!prev && next) {
      lines.push(copy.agencyAdded(name, copy.days(next.days)));
    } else if (prev && !next) {
      lines.push(copy.agencyRemoved(name, copy.days(prev.days)));
    } else if (prev && next && prev.days !== next.days) {
      lines.push(copy.agencyChanged(name, copy.days(prev.days), copy.days(next.days)));
    }
  }

  return lines.length > 0 ? lines : [copy.noChanges];
}
