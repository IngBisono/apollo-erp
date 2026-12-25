import type { FinanceApi, FinanceReceipt } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { es } from "../../i18n/es";
import { readPages } from "./finance-helpers";

const copy = es.finance.receipts;

type Obstacle = keyof typeof copy.form.obstacles;

/** Cash enters the cash box of the branch; everything else, its bank. */
export function receiptBox({
  method,
  currency,
  branch_id,
}: Pick<FinanceReceipt, "method" | "currency" | "branch_id">): string {
  return copy.boxes[method === "cash" ? "cash" : "bank"](copy.currencyNames[currency], branch_id);
}

/**
 * A whole card number must never be sent: thirteen to nineteen digits of a card network that satisfy its check
 * digit. It is the same rule of the server.
 */
export function hasCardNumber(reference: string): boolean {
  return (reference.match(/(?<!\d)[3-6](?:[ -]?\d){12,18}(?!\d)/g) ?? []).some((candidate) => {
    const digits = candidate.replace(/\D/g, "").split("").reverse().map(Number);
    const sum = digits.reduce((total, digit, index) => {
      const value = index % 2 === 0 ? digit : digit * 2;
      return total + (value > 9 ? value - 9 : value);
    }, 0);
    return sum % 10 === 0;
  });
}

export function receiptState({ status, reversal }: Pick<FinanceReceipt, "status" | "reversal">) {
  return (
    <span
      className={
        status === "registered" && !reversal ? "badge badge-active" : "badge badge-inactive"
      }
    >
      {reversal?.status === "pending" ? copy.pending : copy.statuses[status]}
    </span>
  );
}

/** What prevents posting on a day: its month is not open or, in dollars, it has no approved rate. */
export async function readObstacles(
  financeApi: FinanceApi,
  membership: Membership,
  day: string,
  currency: string,
  signal?: AbortSignal,
): Promise<readonly Obstacle[]> {
  const month = day.slice(0, 7);
  const [periods, rates] = await Promise.all([
    readPages(
      (page) => financeApi.listPeriods(membership, { page }, signal),
      (period) => period.month <= month,
    ),
    currency === "USD"
      ? financeApi.listExchangeRates(membership, { from: day, to: day, status: "approved" }, signal)
      : null,
  ]);
  return [
    ...(periods.some((period) => period.month === month && period.status === "open")
      ? []
      : (["period_not_open"] as const)),
    ...(rates && rates.data.length === 0 ? (["rate_missing"] as const) : []),
  ];
}
