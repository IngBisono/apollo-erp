import type { FinanceReceipt } from "../../api/finance-api";
import { es } from "../../i18n/es";

const copy = es.finance.receipts;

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
