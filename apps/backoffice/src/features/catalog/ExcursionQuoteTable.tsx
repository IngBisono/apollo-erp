import type { ExcursionRateOption, ExcursionRateQuoteLine } from "../../api/excursion-rates-api";
import { es } from "../../i18n/es";
import { formatAgeAmount } from "./rates-helpers";

const checker = es.catalog.excursionRates.checker;

type QuoteRate = Pick<ExcursionRateOption, "currency" | "unit_name">;

function QuoteLine({ line, rate }: { line: ExcursionRateQuoteLine; rate: QuoteRate }) {
  const concept =
    line.concept === "unit" && rate.unit_name ? rate.unit_name : checker.concepts[line.concept];
  return (
    <tr>
      <th scope="row">{concept}</th>
      <td data-label={checker.columns.quantity} className="align-right tabular-amount">
        {line.quantity}
      </td>
      <td data-label={checker.columns.unitAmount} className="align-right tabular-amount">
        {formatAgeAmount(line.unit_amount, rate.currency)}
      </td>
      <td data-label={checker.columns.subtotal} className="align-right tabular-amount">
        {line.subtotal === null ? checker.pendingSubtotal : `${line.subtotal} ${rate.currency}`}
      </td>
    </tr>
  );
}

/** Breakdown exactly as the server priced it; nothing is added up here. */
export function ExcursionQuoteTable({
  quote: { lines, total, total_status },
  rate,
  totalLabel = checker.total,
  ...label
}: {
  quote: {
    readonly lines: readonly ExcursionRateQuoteLine[];
    readonly total: string | null;
    readonly total_status: string;
  };
  rate: QuoteRate;
  totalLabel?: (amount: string) => string;
  "aria-labelledby"?: string;
  "aria-label"?: string;
}) {
  return (
    <>
      <table className="dense-table data-table-responsive" {...label}>
        <thead>
          <tr>
            <th scope="col">{checker.columns.concept}</th>
            <th scope="col" className="align-right">
              {checker.columns.quantity}
            </th>
            <th scope="col" className="align-right">
              {checker.columns.unitAmount}
            </th>
            <th scope="col" className="align-right">
              {checker.columns.subtotal}
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <QuoteLine key={line.concept} line={line} rate={rate} />
          ))}
        </tbody>
      </table>
      {total_status === "calculated" && total !== null ? (
        <p className="rate-quote-total tabular-amount">{totalLabel(`${total} ${rate.currency}`)}</p>
      ) : (
        <div>
          <p className="rate-quote-total">{checker.totalPending}</p>
          <p className="help align-right">{checker.totalPendingHelp}</p>
        </div>
      )}
    </>
  );
}
