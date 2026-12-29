import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlert, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import type { FinanceApi } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { explainedConflict, fieldError, readPages } from "./finance-helpers";

const copy = es.finance.posting;
const NO_FILTERS = { status: "all", from: "", to: "", journal: "", page: 1 } as const;

type Obstacle = keyof typeof copy.obstacles;
type Posting = {
  day: string;
  currency: string;
  /** The branch whose cash box it moves, when it moves one. */
  cashBranch?: string;
};

/**
 * What prevents posting on a day: its month is not open, in dollars it has no approved rate, or the cash box was
 * already counted.
 */
export async function readObstacles(
  financeApi: FinanceApi,
  membership: Membership,
  { day, currency, cashBranch }: Posting,
  signal?: AbortSignal,
): Promise<readonly Obstacle[]> {
  const month = day.slice(0, 7);
  const [periods, rates, boxes] = await Promise.all([
    readPages(
      (page) => financeApi.listPeriods(membership, { page }, signal),
      (period) => period.month <= month,
    ),
    currency === "USD"
      ? financeApi.listExchangeRates(membership, { from: day, to: day, status: "approved" }, signal)
      : null,
    cashBranch ? financeApi.listTreasuryBoxes(membership, signal) : [],
  ]);
  const closed = boxes.some(
    (box) =>
      box.type === "cash" &&
      box.branch_id === cashBranch &&
      box.currency === currency &&
      day <= (box.balance_date ?? ""),
  );
  return [
    ...(periods.some((period) => period.month === month && period.status === "open")
      ? []
      : (["period_not_open"] as const)),
    ...(rates && rates.data.length === 0 ? (["rate_missing"] as const) : []),
    ...(closed ? (["cash_day_closed"] as const) : []),
  ];
}

const isObstacle = (code: string): code is Obstacle => code in copy.obstacles;

/** Warns of them while the form is filled, and explains the answer of the server when it finds one. */
export function usePostingObstacles({
  financeApi,
  membership,
  posting,
  enabled,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  posting: Posting;
  enabled: boolean;
}) {
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "posting-obstacles", posting),
    queryFn: ({ signal }) => readObstacles(financeApi, membership, posting, signal),
    enabled,
    // Another person may approve the rate or open the month while the form waits.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const obstacles = query.data ?? [];
  const links: Record<Obstacle, ReactNode> = {
    rate_missing: (
      <Link
        to="/app/finanzas"
        search={{ ...NO_FILTERS, from: posting.day, to: posting.day }}
        target="_blank"
      >
        {copy.steps.rate_missing} {copy.newTab}
      </Link>
    ),
    period_not_open: (
      <Link to="/app/finanzas/meses" target="_blank">
        {copy.steps.period_not_open} {copy.newTab}
      </Link>
    ),
    cash_day_closed: (
      <Link
        to="/app/finanzas/caja/cierres"
        search={{ ...NO_FILTERS, branch: posting.cashBranch }}
        target="_blank"
      >
        {copy.steps.cash_day_closed} {copy.newTab}
      </Link>
    ),
  };

  return {
    /** What to show instead of a conflict, on the field of the date when the reason is known. */
    async explain(error: unknown, sent: Posting, field: string, conflict: string) {
      if (!(error instanceof ApiRequestError) || error.status !== 409) return error;
      // A general conflict does not say why, so the usual reasons are read again.
      const found = isObstacle(error.code)
        ? [error.code]
        : await readObstacles(financeApi, membership, sent).catch(() => []);
      void query.refetch();
      return found.length > 0
        ? fieldError(field, found.map((item) => copy.obstacles[item]).join(" "))
        : explainedConflict(conflict);
    },
    notice: obstacles.length > 0 && (
      <div role="status">
        <p>{copy.title(formatCalendarDate(posting.day))}</p>
        <ul className="finance-obstacles">
          {obstacles.map((obstacle) => (
            <li key={obstacle}>
              <CircleAlert aria-hidden="true" />
              <span>{copy.obstacles[obstacle]}</span>
              {links[obstacle]}
            </li>
          ))}
        </ul>
        <p className="help">{copy.keeps}</p>
        <div className="actions">
          <Button disabled={query.isFetching} onClick={() => void query.refetch()}>
            <RefreshCw aria-hidden="true" />
            {copy.checkAgain}
          </Button>
        </div>
      </div>
    ),
  };
}
