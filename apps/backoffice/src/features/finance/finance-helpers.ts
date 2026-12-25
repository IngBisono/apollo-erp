import type {
  FinanceExchangeRate,
  FinanceExchangeRateChange,
  FinancePeriodChange,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";

const copy = es.finance;

/** The server refuses every finance change from a membership limited to one branch. */
export function canChangeFinance(
  membership: Membership,
  ...capabilities: readonly string[]
): boolean {
  return (
    membership.scope.branch_id === null &&
    capabilities.some((capability) => hasCapability(membership, capability))
  );
}

/** The stored text, never a number: a rate has eight decimals and none may be lost. */
export function formatExchangeRate(rate: string): string {
  return `RD$ ${rate}`;
}

/** Checks a typed rate without rounding it or converting it to a floating point number. */
export function readExchangeRate(raw: string): { value: string } | { error: string } {
  const text = raw.trim();
  const errors = copy.rates.validation;
  if (!text) return { error: errors.required };
  if (text.includes(",")) return { error: errors.comma };
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(text);
  if (!match) return { error: errors.format };
  const units = match[1].replace(/^0+(?=[0-9])/, "");
  const decimals = match[2] ?? "";
  if (decimals.length > 8) return { error: errors.decimals };
  if (units.length > 10) return { error: errors.tooLarge };
  if (/^0*$/.test(units + decimals)) return { error: errors.positive };
  return { value: decimals ? `${units}.${decimals}` : units };
}

export function describeRateStatus(status: FinanceExchangeRate["status"]): string {
  return copy.rates.statuses[status];
}

export function formatRateChange(entry: FinanceExchangeRateChange): readonly string[] {
  const { action, before, after } = entry;
  const lines = copy.rates.history;
  if (action === "proposed" || !before) return [lines.proposed(formatExchangeRate(after.rate))];
  if (action === "approved") return [lines.approved(formatExchangeRate(after.rate))];
  return [
    lines.revised(formatExchangeRate(before.rate), formatExchangeRate(after.rate)),
    ...(before.status === "approved" ? [lines.approvalLost] : []),
  ];
}

export function formatPeriodChange(entry: FinancePeriodChange): readonly string[] {
  return [copy.periods.history[entry.action]];
}

export function fieldError(field: string, message: string): ApiRequestError {
  return new ApiRequestError(422, "validation_failed", message, {
    fieldErrors: { [field]: message },
    uncertain: false,
  });
}

/** A conflict with an explanation of its own, instead of the generic one of an edited record. */
export function explainedConflict(message: string): ApiRequestError {
  return new ApiRequestError(409, "finance_conflict", message, { uncertain: false });
}
