import type {
  FinanceApprovalRequest,
  FinanceExchangeRate,
  FinanceExchangeRateChange,
  FinancePeriodChange,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { es } from "../../i18n/es";
import {
  addCalendarDays,
  addCalendarMonths,
  formatCalendarDate,
  formatCalendarMonth,
} from "../../lib/calendar-date";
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
  return `RD$\u00a0${rate}`;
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

/** Kinds added later on the server still read as a request, with the text it gives for them. */
export function describeApproval(request: Pick<FinanceApprovalRequest, "kind" | "subject">) {
  return request.kind === "period_reopening"
    ? copy.approvals.reopening(formatCalendarMonth(request.subject))
    : request.subject.replace(/\d{4}-\d{2}-\d{2}$/, formatCalendarDate);
}

export const FINANCE_JOURNALS = Object.keys(
  copy.entries.journals,
) as (keyof typeof copy.entries.journals)[];

/** A journal this version does not know shows its own code. */
export function describeJournal(journal: string): string {
  const known = FINANCE_JOURNALS.find((item) => item === journal);
  return known ? copy.entries.journals[known] : journal;
}

/** Separates the thousands of an exact amount without converting it to a number. */
export function formatMoney(amount: string): string {
  const [units, cents] = amount.split(".");
  return `${units.replace(/\B(?=(?:[0-9]{3})+$)/g, ",")}.${cents}`;
}

/** The space never breaks, so the figure stays next to its currency. */
export function formatAmount(amount: string, currency: string): string {
  return currency === "DOP"
    ? `RD$\u00a0${formatMoney(amount)}`
    : `${formatMoney(amount)}\u00a0${currency}`;
}

/** Checks a typed amount of money without rounding it or converting it to a floating point number. */
export function readAmount(
  raw: string,
  { allowZero = false, signed = false } = {},
): { value: string } | { error: string } {
  const text = raw.trim();
  const errors = copy.amount;
  if (!text) return { error: errors.required };
  if (text.includes(",")) return { error: errors.comma };
  const negative = signed && text.startsWith("-");
  const match = /^([0-9]+)(?:\.([0-9]+))?$/.exec(negative ? text.slice(1) : text);
  if (!match) return { error: errors.format };
  const units = match[1].replace(/^0+(?=[0-9])/, "");
  const decimals = match[2] ?? "";
  if (decimals.length > 2) return { error: errors.decimals };
  if (units.length > 10) return { error: errors.tooLarge };
  const zero = /^0*$/.test(units + decimals);
  if (zero && !allowZero) return { error: errors.positive };
  return { value: `${negative && !zero ? "-" : ""}${units}.${decimals.padEnd(2, "0")}` };
}

const toCents = (amount: string) => BigInt(amount.replace(".", ""));
const fromCents = (cents: bigint) => {
  const digits = (cents < 0n ? -cents : cents).toString().padStart(3, "0");
  return `${cents < 0n ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
};

/** Exact sum of amounts of one currency with two decimals. */
export function sumAmounts(amounts: readonly string[]): string {
  return fromCents(amounts.reduce((total, amount) => total + toCents(amount), 0n));
}

/** What enters or leaves, without its sign. */
export function unsignedAmount(amount: string): string {
  return amount.replace("-", "");
}

/** What is left of an amount once a part that never exceeds it is taken away. */
export function subtractAmount(amount: string, part: string): string {
  return fromCents(toCents(amount) - toCents(part));
}

/** Below zero when the first one is smaller, as for `sort`. */
export function compareAmounts(one: string, other: string): number {
  const difference = toCents(one) - toCents(other);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

/** Pages read at most to answer one question; each one has 25 records. */
export const MAX_PAGES_READ = 20;

/**
 * Records of every page, or of the pages up to the first record that `stop` accepts. It fails when the limit is
 * reached with pages left, so that a partial answer is never taken for a complete one.
 */
export async function readPages<T>(
  fetchPage: (page: number) => Promise<{ data: readonly T[]; has_more: boolean }>,
  stop: (record: T) => boolean = () => false,
  maxPages = MAX_PAGES_READ,
): Promise<readonly T[]> {
  const records: T[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const { data, has_more } = await fetchPage(page);
    records.push(...data);
    if (!has_more || data.some(stop)) return records;
  }
  throw new Error(copy.errors.tooManyPages);
}

/** Agencies are invoiced from the 1st to the 15th and from the 16th to the end of the month. */
export function fortnightOf(date: string): string {
  return `${date.slice(0, 8)}${date.slice(8) <= "15" ? "01" : "16"}`;
}

export function fortnightEnd(start: string): string {
  return start.endsWith("-01")
    ? `${start.slice(0, 8)}15`
    : addCalendarDays(addCalendarMonths(`${start.slice(0, 8)}01`, 1), -1);
}

/** Moves a fortnight back (-1) or forward (1). */
export function nextFortnight(start: string, direction: 1 | -1): string {
  return fortnightOf(addCalendarDays(direction === 1 ? fortnightEnd(start) : start, direction));
}

export function formatFortnight(start: string): string {
  return copy.billing.fortnight(
    Number(start.slice(8)),
    Number(fortnightEnd(start).slice(8)),
    formatCalendarMonth(start.slice(0, 7)),
  );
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
