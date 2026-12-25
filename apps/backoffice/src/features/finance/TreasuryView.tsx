import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowLeftRight, Landmark } from "lucide-react";
import type { RefObject } from "react";
import type {
  FinanceApi,
  FinanceTreasuryBox,
  FinanceTreasuryMovement,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { formatAmount, unsignedAmount } from "./finance-helpers";
import { FinanceDateRange } from "./finance-shared";
import { boxName, NO_FILTERS, TreasuryFrame, useTreasuryBoxes } from "./treasury-shared";

const copy = es.finance.treasury;
const balances = copy.balances;
const text = copy.movements;

type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const columns: readonly DataTableColumn<FinanceTreasuryBox>[] = [
  { key: "box", header: balances.columns.box, isRowHeader: true, render: boxName },
  {
    key: "date",
    header: balances.columns.date,
    render: ({ type, balance_date }) =>
      balance_date === null
        ? balances.neverClosedDate
        : balances[type === "cash" ? "cashDate" : "bankDate"](formatCalendarDate(balance_date)),
  },
  {
    key: "balance",
    header: balances.columns.balance,
    align: "right",
    className: "tabular-amount",
    render: ({ balance, currency }) =>
      balance === null ? (
        <span className="help">{balances.neverClosed}</span>
      ) : (
        <strong>{formatAmount(balance, currency)}</strong>
      ),
  },
  {
    key: "actions",
    header: es.finance.actions.column,
    align: "right",
    render: (box) => (
      <Link
        to="/app/finanzas/caja/movimientos"
        search={{ ...NO_FILTERS, branch: box.branch_id, box: box.type, currency: box.currency }}
        aria-label={`${balances.see}: ${boxName(box)}`}
      >
        {balances.see}
      </Link>
    ),
  },
];

/** Every cash box and every bank that this person can see, with its balance. */
export function TreasuryView({ financeApi, membership, headingRef }: ViewProps) {
  const boxes = useTreasuryBoxes(financeApi, membership);
  return (
    <TreasuryFrame section="boxes" membership={membership} headingRef={headingRef}>
      <p>{balances.help}</p>
      <DataTable
        title={balances.tableTitle}
        icon={<Landmark aria-hidden="true" />}
        caption={balances.tableCaption}
        columns={columns}
        rows={boxes.data ?? []}
        getRowKey={boxName}
        status={boxes.isPending ? "loading" : boxes.isError ? "error" : "ready"}
        loadingTitle={balances.loading}
        emptyTitle={copy.noBoxes}
        emptyDescription={copy.noBoxesHelp}
        errorDescription={boxes.error?.message}
        onRetry={() => void boxes.refetch()}
      />
    </TreasuryFrame>
  );
}

export const movementColumns = (
  currency: FinanceTreasuryBox["currency"],
): readonly DataTableColumn<FinanceTreasuryMovement>[] => {
  const amountOf = (entering: boolean) => (movement: FinanceTreasuryMovement) =>
    movement.amount.startsWith("-") !== entering &&
    formatAmount(unsignedAmount(movement.amount), currency);
  return [
    {
      key: "number",
      header: text.columns.number,
      isRowHeader: true,
      render: (movement) => (
        <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: movement.entry_id }}>
          {movement.number}
        </Link>
      ),
    },
    {
      key: "date",
      header: text.columns.date,
      render: (movement) => formatCalendarDate(movement.entry_date),
    },
    {
      key: "description",
      header: text.columns.description,
      render: (movement) => (
        <div className="place-name-cell">
          <span>{movement.description}</span>
          {movement.label !== movement.description && (
            <span className="help">{movement.label}</span>
          )}
          {movement.reverses_entry_id && <span className="help">{text.reversal}</span>}
        </div>
      ),
    },
    {
      key: "in",
      header: text.columns.in,
      align: "right",
      className: "tabular-amount",
      render: amountOf(true),
    },
    {
      key: "out",
      header: text.columns.out,
      align: "right",
      className: "tabular-amount",
      render: amountOf(false),
    },
  ];
};

type Search = FinanceUrlSearch<"movements">;

export function MovementsView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & { search: Search; onSearchChange: (next: Search) => void }) {
  const boxes = useTreasuryBoxes(financeApi, membership);
  const box = boxes.data?.find(
    (item) =>
      item.branch_id === search.branch &&
      item.type === search.box &&
      item.currency === search.currency,
  );
  const query = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "movements",
      box && boxName(box),
      box?.balance_date,
      search.from,
      search.to,
      search.page,
    ),
    enabled: box !== undefined,
    queryFn: ({ signal }) => {
      if (!box) throw new Error(es.finance.errors.read);
      const { branch_id, type, currency } = box;
      const { from, to, page } = search;
      return financeApi.listTreasuryMovements(
        membership,
        { branch_id, type, currency, from, to, page },
        signal,
      );
    },
    staleTime: 0,
  });
  const filtered = Boolean(search.from || search.to);

  return (
    <TreasuryFrame
      section="boxes"
      title={box ? boxName(box) : text.tableTitle}
      subtitle={text.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      <div className="actions">
        <Link to="/app/finanzas/caja" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {text.back}
        </Link>
      </div>
      {!box ? (
        <StatePanel
          kind={boxes.isPending ? "loading" : boxes.isError ? "error" : "empty"}
          title={
            boxes.isPending ? balances.loading : boxes.isError ? copy.boxesError : text.missingTitle
          }
          description={boxes.isError ? boxes.error.message : text.missingDescription}
          onRetry={() => void boxes.refetch()}
        />
      ) : (
        <>
          <section className="editor" aria-label={balances.columns.balance}>
            <dl className="context-details">
              <dt>{balances.columns.balance}</dt>
              <dd>
                {box.balance === null ? (
                  balances.neverClosed
                ) : (
                  <strong>{formatAmount(box.balance, box.currency)}</strong>
                )}
              </dd>
              <dt>{balances.columns.date}</dt>
              <dd>
                {box.balance_date === null
                  ? balances.neverClosedDate
                  : balances[box.type === "cash" ? "cashDate" : "bankDate"](
                      formatCalendarDate(box.balance_date),
                    )}
              </dd>
            </dl>
            {box.type === "cash" && (
              <p>
                {box.balance_date === null
                  ? text.neverClosed
                  : text.closedThrough(formatCalendarDate(box.balance_date))}
              </p>
            )}
          </section>
          <div className="actions">
            <FinanceDateRange
              from={search.from}
              to={search.to}
              onChange={(range) => onSearchChange({ ...search, ...range, page: 1 })}
            />
          </div>
          <DataTable
            title={text.tableTitle}
            icon={<ArrowLeftRight aria-hidden="true" />}
            caption={text.tableCaption}
            columns={movementColumns(box.currency)}
            rows={query.data?.data ?? []}
            getRowKey={(movement) => `${movement.entry_id}:${movement.amount}:${movement.label}`}
            status={query.isPending ? "loading" : query.isError ? "error" : "ready"}
            loadingTitle={text.loading}
            emptyTitle={filtered ? es.finance.filters.emptyTitle : text.emptyTitle}
            emptyDescription={filtered ? es.finance.filters.emptyDescription : undefined}
            errorDescription={query.error?.message}
            onRetry={() => void query.refetch()}
            pagination={
              query.data
                ? {
                    page: query.data.page,
                    hasMore: query.data.has_more,
                    onPageChange: (page) => onSearchChange({ ...search, page }),
                    disabled: query.isFetching,
                  }
                : undefined
            }
          />
        </>
      )}
    </TreasuryFrame>
  );
}
