import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowLeftRight, BookOpenText, Landmark, Scale, TrendingUp } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import type {
  FinanceApi,
  FinanceCashFlowBox,
  FinanceCashFlowReason,
  FinanceEntry,
  FinanceReportAccount,
  FinanceReportSection,
  FinanceTrialBalanceRow,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import {
  type BalanceSheetUrlSearch,
  type CashFlowUrlSearch,
  type FinanceUrlSearch,
  type IncomeStatementUrlSearch,
  periodDays,
  type TrialBalanceUrlSearch,
} from "../../lib/url-filters";
import { DocumentDownload } from "./DocumentDownload";
import {
  describeJournal,
  FINANCE_JOURNALS,
  formatAmount,
  formatExchangeRate,
  formatMoney,
  sumAmounts,
} from "./finance-helpers";
import { FinanceDateFilter, FinanceDateRange, FinancePageFrame } from "./finance-shared";
import { SelectField } from "./SelectField";
import { boxName, useTreasuryBoxes } from "./treasury-shared";

const copy = es.finance.entries;
const tbCopy = copy.trialBalance;
const isCopy = copy.incomeStatement;
const bsCopy = copy.balanceSheet;
const cfCopy = copy.cashFlow;

type Search = FinanceUrlSearch<"entries">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const pesos = (amount: string) => formatAmount(amount, "DOP");
const accountLabel = (account: { code: string | null; name: string }) =>
  account.code ? `${account.code} · ${account.name}` : account.name;

type ReportKind = "trialBalance" | "incomeStatement" | "balanceSheet" | "cashFlow";

function ReportsToolbar({ current }: { current: ReportKind }) {
  return (
    <div className="actions">
      <Link to="/app/finanzas/asientos" className="button-link">
        <ArrowLeft aria-hidden="true" />
        {tbCopy.back}
      </Link>
      <nav className="catalog-subnav" aria-label={copy.reports.navLabel}>
        <Link
          to="/app/finanzas/asientos/balance"
          aria-current={current === "trialBalance" ? "page" : undefined}
          className="catalog-subnav-link"
        >
          <Scale aria-hidden="true" />
          <span>{tbCopy.open}</span>
        </Link>
        <Link
          to="/app/finanzas/asientos/resultados"
          aria-current={current === "incomeStatement" ? "page" : undefined}
          className="catalog-subnav-link"
        >
          <TrendingUp aria-hidden="true" />
          <span>{isCopy.open}</span>
        </Link>
        <Link
          to="/app/finanzas/asientos/balance-general"
          aria-current={current === "balanceSheet" ? "page" : undefined}
          className="catalog-subnav-link"
        >
          <Landmark aria-hidden="true" />
          <span>{bsCopy.open}</span>
        </Link>
        <Link
          to="/app/finanzas/asientos/flujo-efectivo"
          aria-current={current === "cashFlow" ? "page" : undefined}
          className="catalog-subnav-link"
        >
          <ArrowLeftRight aria-hidden="true" />
          <span>{cfCopy.open}</span>
        </Link>
      </nav>
    </div>
  );
}

function EntriesFrame({
  membership,
  headingRef,
  title,
  subtitle,
  children,
}: Omit<ViewProps, "financeApi"> & {
  title?: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <FinancePageFrame
      current="entries"
      title={title}
      subtitle={subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      <p className="status lab-notice">
        {copy.internalNotice}
        {membership.scope.branch_id !== null && ` ${copy.branchNotice}`}
      </p>
      {children}
    </FinancePageFrame>
  );
}

const columns: readonly DataTableColumn<FinanceEntry>[] = [
  {
    key: "number",
    header: copy.columns.number,
    isRowHeader: true,
    render: (entry) => (
      <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: entry.id }}>
        {entry.number}
      </Link>
    ),
  },
  {
    key: "date",
    header: copy.columns.date,
    render: (entry) => formatCalendarDate(entry.entry_date),
  },
  {
    key: "journal",
    header: copy.columns.journal,
    render: (entry) => describeJournal(entry.journal),
  },
  { key: "description", header: copy.columns.description, render: (entry) => entry.description },
  { key: "currency", header: copy.columns.currency, render: (entry) => entry.currency },
  {
    key: "total",
    header: copy.columns.total,
    align: "right",
    className: "tabular-amount",
    render: (entry) => pesos(sumAmounts(entry.lines.map((line) => line.debit))),
  },
];

export function EntriesView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & {
  csrfToken: string;
  search: Search;
  onSearchChange: (next: Search) => void;
}) {
  const filters = { from: search.from, to: search.to, journal: search.journal };
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const entriesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "entries", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listEntries(membership, { ...filters, page: search.page }, signal),
  });
  const known = FINANCE_JOURNALS.some((journal) => journal === search.journal);

  const validateExport = () => {
    if (!search.from && !search.to) return copy.export.missingBoth;
    if (!search.from) return copy.export.missingFrom;
    if (!search.to) return copy.export.missingTo;
    if (search.from > search.to) return copy.export.invalidOrder;
    if (periodDays(search.from, search.to) > 366) return copy.export.rangeTooLong;
    return null;
  };

  return (
    <EntriesFrame membership={membership} headingRef={headingRef}>
      <div className="actions">
        <Link to="/app/finanzas/asientos/balance" className="button-link">
          <Scale aria-hidden="true" />
          {tbCopy.open}
        </Link>
        <Link to="/app/finanzas/asientos/resultados" className="button-link">
          <TrendingUp aria-hidden="true" />
          {isCopy.open}
        </Link>
        <Link to="/app/finanzas/asientos/balance-general" className="button-link">
          <Landmark aria-hidden="true" />
          {bsCopy.open}
        </Link>
        <Link to="/app/finanzas/asientos/flujo-efectivo" className="button-link">
          <ArrowLeftRight aria-hidden="true" />
          {cfCopy.open}
        </Link>
        <DocumentDownload
          filename={`asientos-${search.from || "inicio"}-${search.to || "fin"}${search.journal ? `-${search.journal}` : ""}.csv`}
          label={copy.export.action}
          pendingLabel={copy.export.pending}
          hint={!search.from || !search.to ? copy.export.hintNeedsDates : undefined}
          resetKey={`${search.from}|${search.to}|${search.journal}`}
          validate={validateExport}
          request={({ operation_id }) =>
            financeApi.exportEntries(membership, csrfToken, {
              operation_id,
              from: search.from,
              to: search.to,
              ...(search.journal ? { journal: search.journal } : {}),
            })
          }
        />
      </div>
      <FilterBar
        hideSearch
        statusLabel={copy.columns.journal}
        values={{ q: "", status: search.journal || "all", page: search.page }}
        statusOptions={[
          { value: "all", label: es.finance.filters.all },
          ...[...FINANCE_JOURNALS, ...(search.journal && !known ? [search.journal] : [])].map(
            (journal) => ({ value: journal, label: describeJournal(journal) }),
          ),
        ]}
        extraActiveCount={Number(Boolean(search.from)) + Number(Boolean(search.to))}
        extraFields={
          <FinanceDateRange
            from={search.from}
            to={search.to}
            onChange={(range) => onSearchChange({ ...search, ...range, page: 1 })}
          />
        }
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({
            ...search,
            journal: next.status === "all" ? "" : next.status,
            page: next.page,
          })
        }
        onClearAll={() => onSearchChange({ ...search, from: "", to: "", journal: "", page: 1 })}
      />
      <DataTable
        title={copy.tableTitle}
        icon={<BookOpenText aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={entriesQuery.data?.data ?? []}
        getRowKey={(entry) => entry.id}
        status={entriesQuery.isPending ? "loading" : entriesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={activeFilters > 0 ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={
          activeFilters > 0 ? es.finance.filters.emptyDescription : copy.emptyDescription
        }
        errorDescription={entriesQuery.error?.message}
        onRetry={() => void entriesQuery.refetch()}
        pagination={
          entriesQuery.data
            ? {
                page: entriesQuery.data.page,
                hasMore: entriesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: entriesQuery.isFetching,
              }
            : undefined
        }
      />
    </EntriesFrame>
  );
}

const trialBalanceColumns: readonly DataTableColumn<FinanceTrialBalanceRow>[] = [
  {
    key: "account",
    header: tbCopy.columns.account,
    isRowHeader: true,
    render: (row) => accountLabel(row.account),
  },
  {
    key: "opening_balance",
    header: tbCopy.columns.opening,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.opening_balance),
  },
  {
    key: "debit",
    header: tbCopy.columns.debit,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.debit),
  },
  {
    key: "credit",
    header: tbCopy.columns.credit,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.credit),
  },
  {
    key: "closing_balance",
    header: tbCopy.columns.closing,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.closing_balance),
  },
];

export function TrialBalanceView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & {
  search: TrialBalanceUrlSearch;
  onSearchChange: (next: TrialBalanceUrlSearch) => void;
}) {
  const validRange = Boolean(search.from && search.to && search.from <= search.to);
  const trialQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "trial-balance", search.from, search.to),
    queryFn: ({ signal }) =>
      financeApi.getTrialBalance(membership, { from: search.from, to: search.to }, signal),
    enabled: validRange,
  });
  const data = trialQuery.data;

  return (
    <EntriesFrame
      membership={membership}
      headingRef={headingRef}
      title={tbCopy.title}
      subtitle={tbCopy.subtitle}
    >
      <ReportsToolbar current="trialBalance" />

      <form
        className="filter-bar"
        aria-label={es.patterns.filters.ariaLabel}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="filter-bar-fields">
          <FinanceDateRange
            from={search.from}
            to={search.to}
            onChange={(range) => onSearchChange({ ...search, ...range })}
          />
        </div>
      </form>

      <p className="help">{tbCopy.openingHelp}</p>

      {data && !data.balanced && (
        <p className="error" role="alert">
          {tbCopy.unbalancedError}
        </p>
      )}

      {!validRange ? (
        <StatePanel kind="error" title={tbCopy.invalidRange} />
      ) : (
        <DataTable
          title={tbCopy.tableTitle}
          icon={<Scale aria-hidden="true" />}
          caption={tbCopy.tableCaption}
          columns={trialBalanceColumns}
          rows={data?.rows ?? []}
          getRowKey={(row) =>
            `${row.account.role ?? ""}-${row.account.code ?? ""}-${row.account.name}`
          }
          status={trialQuery.isPending ? "loading" : trialQuery.isError ? "error" : "ready"}
          loadingTitle={tbCopy.loading}
          emptyTitle={tbCopy.emptyTitle}
          emptyDescription={tbCopy.emptyDescription}
          errorDescription={trialQuery.error?.message}
          onRetry={() => void trialQuery.refetch()}
          footer={
            data && data.rows.length > 0 ? (
              <tr>
                <th scope="row" data-label={tbCopy.columns.account}>
                  {tbCopy.totals}
                </th>
                <td className="tabular-amount align-right" data-label={tbCopy.columns.opening}>
                  {pesos(data.totals.opening_balance)}
                </td>
                <td className="tabular-amount align-right" data-label={tbCopy.columns.debit}>
                  {pesos(data.totals.debit)}
                </td>
                <td className="tabular-amount align-right" data-label={tbCopy.columns.credit}>
                  {pesos(data.totals.credit)}
                </td>
                <td className="tabular-amount align-right" data-label={tbCopy.columns.closing}>
                  {pesos(data.totals.closing_balance)}
                </td>
              </tr>
            ) : undefined
          }
        />
      )}

      <p className="help">{tbCopy.signHelp}</p>
    </EntriesFrame>
  );
}

type StatementRow = FinanceReportAccount & { calculated?: boolean };

function StatementSectionTable({
  title,
  icon,
  caption,
  itemHeader,
  amountHeader,
  subtotalLabel,
  emptyTitle,
  section,
  calculatedTag,
  extraRows = [],
  subtotal,
}: {
  title: string;
  icon?: ReactNode;
  caption: string;
  itemHeader: string;
  amountHeader: string;
  subtotalLabel: string;
  emptyTitle: string;
  section: Pick<FinanceReportSection, "accounts">;
  calculatedTag?: string;
  extraRows?: readonly StatementRow[];
  subtotal: string;
}) {
  const rows: readonly StatementRow[] = [...section.accounts, ...extraRows];
  const columns: readonly DataTableColumn<StatementRow>[] = [
    {
      key: "item",
      header: itemHeader,
      isRowHeader: true,
      render: (row) =>
        row.calculated ? (
          <span>
            {row.name}{" "}
            {calculatedTag && <span className="badge badge-active">{calculatedTag}</span>}
          </span>
        ) : (
          accountLabel(row)
        ),
    },
    {
      key: "amount",
      header: amountHeader,
      align: "right",
      className: "tabular-amount",
      render: (row) => pesos(row.amount),
    },
  ];

  return (
    <DataTable
      title={title}
      icon={icon}
      toolbarActions={<strong className="tabular-amount">{pesos(subtotal)}</strong>}
      caption={caption}
      columns={columns}
      rows={rows}
      getRowKey={(row) =>
        `${row.calculated ? "calc" : (row.role ?? "")}-${row.code ?? ""}-${row.name}`
      }
      status="ready"
      emptyTitle={emptyTitle}
      footer={
        rows.length > 0 ? (
          <tr>
            <th scope="row" data-label={itemHeader}>
              {subtotalLabel}
            </th>
            <td className="tabular-amount align-right" data-label={amountHeader}>
              <strong>{pesos(subtotal)}</strong>
            </td>
          </tr>
        ) : undefined
      }
    />
  );
}

function StatementSummaryRow({ label, amount }: { label: string; amount: string }) {
  return (
    <section className="list-panel" aria-label={label}>
      <div className="list-toolbar">
        <span>{label}</span>
        <strong className="tabular-amount">{pesos(amount)}</strong>
      </div>
    </section>
  );
}

export function IncomeStatementView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & {
  search: IncomeStatementUrlSearch;
  onSearchChange: (next: IncomeStatementUrlSearch) => void;
}) {
  const validRange = Boolean(search.from && search.to && search.from <= search.to);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "income-statement", search.from, search.to),
    queryFn: ({ signal }) =>
      financeApi.getIncomeStatement(membership, { from: search.from, to: search.to }, signal),
    enabled: validRange,
  });
  const data = query.data;
  const hasAnyRows =
    data !== undefined &&
    (data.income.accounts.length > 0 ||
      data.direct_cost.accounts.length > 0 ||
      data.other_expenses.accounts.length > 0 ||
      data.other_income.accounts.length > 0 ||
      data.unclassified.accounts.length > 0);

  return (
    <EntriesFrame
      membership={membership}
      headingRef={headingRef}
      title={isCopy.title}
      subtitle={isCopy.subtitle}
    >
      <ReportsToolbar current="incomeStatement" />

      <form
        className="filter-bar"
        aria-label={es.patterns.filters.ariaLabel}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="filter-bar-fields">
          <FinanceDateRange
            from={search.from}
            to={search.to}
            onChange={(range) => onSearchChange({ ...search, ...range })}
          />
        </div>
      </form>

      {!validRange ? (
        <StatePanel kind="error" title={isCopy.invalidRange} />
      ) : query.isPending ? (
        <section className="list-panel" aria-label={isCopy.tableTitle}>
          <StatePanel kind="loading" title={isCopy.loading} />
        </section>
      ) : query.isError ? (
        <section className="list-panel" aria-label={isCopy.tableTitle}>
          <StatePanel
            kind="error"
            title={es.patterns.table.defaultError}
            description={query.error?.message}
            onRetry={() => void query.refetch()}
          />
        </section>
      ) : !hasAnyRows ? (
        <section className="list-panel" aria-label={isCopy.tableTitle}>
          <StatePanel
            kind="empty"
            title={isCopy.emptyTitle}
            description={isCopy.emptyDescription}
          />
        </section>
      ) : (
        <>
          <StatementSectionTable
            title={isCopy.sections.income}
            icon={<TrendingUp aria-hidden="true" />}
            caption={`${isCopy.tableCaption} · ${isCopy.sections.income}`}
            itemHeader={isCopy.columns.item}
            amountHeader={isCopy.columns.amount}
            subtotalLabel={isCopy.subtotal(isCopy.sections.income)}
            emptyTitle={isCopy.emptySection}
            section={data.income}
            subtotal={data.income.subtotal}
          />
          <StatementSectionTable
            title={isCopy.sections.directCost}
            caption={`${isCopy.tableCaption} · ${isCopy.sections.directCost}`}
            itemHeader={isCopy.columns.item}
            amountHeader={isCopy.columns.amount}
            subtotalLabel={isCopy.subtotal(isCopy.sections.directCost)}
            emptyTitle={isCopy.emptySection}
            section={data.direct_cost}
            subtotal={data.direct_cost.subtotal}
          />
          <StatementSummaryRow label={isCopy.sections.grossProfit} amount={data.gross_profit} />
          <StatementSectionTable
            title={isCopy.sections.otherExpenses}
            caption={`${isCopy.tableCaption} · ${isCopy.sections.otherExpenses}`}
            itemHeader={isCopy.columns.item}
            amountHeader={isCopy.columns.amount}
            subtotalLabel={isCopy.subtotal(isCopy.sections.otherExpenses)}
            emptyTitle={isCopy.emptySection}
            section={data.other_expenses}
            subtotal={data.other_expenses.subtotal}
          />
          <StatementSectionTable
            title={isCopy.sections.otherIncome}
            caption={`${isCopy.tableCaption} · ${isCopy.sections.otherIncome}`}
            itemHeader={isCopy.columns.item}
            amountHeader={isCopy.columns.amount}
            subtotalLabel={isCopy.subtotal(isCopy.sections.otherIncome)}
            emptyTitle={isCopy.emptySection}
            section={data.other_income}
            subtotal={data.other_income.subtotal}
          />
          <StatementSummaryRow label={isCopy.sections.netIncome} amount={data.net_income} />
          {data.unclassified.accounts.length > 0 && (
            <>
              <p className="error" role="alert">
                {isCopy.unclassifiedNotice}
              </p>
              <StatementSectionTable
                title={isCopy.sections.unclassified}
                caption={`${isCopy.tableCaption} · ${isCopy.sections.unclassified}`}
                itemHeader={isCopy.columns.item}
                amountHeader={isCopy.columns.amount}
                subtotalLabel={isCopy.subtotal(isCopy.sections.unclassified)}
                emptyTitle={isCopy.emptySection}
                section={data.unclassified}
                subtotal={data.unclassified.subtotal}
              />
            </>
          )}
        </>
      )}

      <p className="help">{isCopy.signHelp}</p>
    </EntriesFrame>
  );
}

export function BalanceSheetView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & {
  search: BalanceSheetUrlSearch;
  onSearchChange: (next: BalanceSheetUrlSearch) => void;
}) {
  const validDate = Boolean(search.as_of);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "balance-sheet", search.as_of),
    queryFn: ({ signal }) =>
      financeApi.getBalanceSheet(membership, { as_of: search.as_of }, signal),
    enabled: validDate,
  });
  const data = query.data;
  const hasAnyRows =
    data !== undefined &&
    (data.assets.accounts.length > 0 ||
      data.liabilities.accounts.length > 0 ||
      data.equity.accounts.length > 0 ||
      data.equity.accumulated_result.amount !== "0.00" ||
      data.unclassified.accounts.length > 0);

  return (
    <EntriesFrame
      membership={membership}
      headingRef={headingRef}
      title={bsCopy.title}
      subtitle={bsCopy.subtitle}
    >
      <ReportsToolbar current="balanceSheet" />

      <form
        className="filter-bar"
        aria-label={es.patterns.filters.ariaLabel}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="filter-bar-fields">
          <FinanceDateFilter
            label={bsCopy.asOfLabel}
            value={search.as_of}
            onChange={(as_of) => onSearchChange({ as_of })}
          />
        </div>
      </form>

      {data && !data.balanced && (
        <p className="error" role="alert">
          {bsCopy.unbalancedError}
        </p>
      )}

      {!validDate ? (
        <StatePanel kind="error" title={bsCopy.invalidDate} />
      ) : query.isPending ? (
        <section className="list-panel" aria-label={bsCopy.tableTitle}>
          <StatePanel kind="loading" title={bsCopy.loading} />
        </section>
      ) : query.isError ? (
        <section className="list-panel" aria-label={bsCopy.tableTitle}>
          <StatePanel
            kind="error"
            title={es.patterns.table.defaultError}
            description={query.error?.message}
            onRetry={() => void query.refetch()}
          />
        </section>
      ) : !hasAnyRows ? (
        <section className="list-panel" aria-label={bsCopy.tableTitle}>
          <StatePanel
            kind="empty"
            title={bsCopy.emptyTitle}
            description={bsCopy.emptyDescription}
          />
        </section>
      ) : (
        <>
          <StatementSectionTable
            title={bsCopy.sections.assets}
            icon={<Landmark aria-hidden="true" />}
            caption={`${bsCopy.tableCaption} · ${bsCopy.sections.assets}`}
            itemHeader={bsCopy.columns.item}
            amountHeader={bsCopy.columns.amount}
            subtotalLabel={bsCopy.subtotal(bsCopy.sections.assets)}
            emptyTitle={bsCopy.emptySection}
            section={data.assets}
            subtotal={data.assets.subtotal}
          />
          <StatementSectionTable
            title={bsCopy.sections.liabilities}
            caption={`${bsCopy.tableCaption} · ${bsCopy.sections.liabilities}`}
            itemHeader={bsCopy.columns.item}
            amountHeader={bsCopy.columns.amount}
            subtotalLabel={bsCopy.subtotal(bsCopy.sections.liabilities)}
            emptyTitle={bsCopy.emptySection}
            section={data.liabilities}
            subtotal={data.liabilities.subtotal}
          />
          <StatementSectionTable
            title={bsCopy.sections.equity}
            caption={`${bsCopy.tableCaption} · ${bsCopy.sections.equity}`}
            itemHeader={bsCopy.columns.item}
            amountHeader={bsCopy.columns.amount}
            subtotalLabel={bsCopy.subtotal(bsCopy.sections.equity)}
            emptyTitle={bsCopy.emptySection}
            section={data.equity}
            calculatedTag={bsCopy.calculatedTag}
            extraRows={[
              {
                role: null,
                code: null,
                name: bsCopy.accumulatedResult,
                amount: data.equity.accumulated_result.amount,
                calculated: true,
              },
            ]}
            subtotal={data.equity.subtotal}
          />
          <p className="help">{bsCopy.accumulatedHelp}</p>
          <StatementSummaryRow
            label={bsCopy.sections.liabilitiesAndEquity}
            amount={data.liabilities_and_equity}
          />
          {data.unclassified.accounts.length > 0 && (
            <>
              <p className="error" role="alert">
                {bsCopy.unclassifiedNotice}
              </p>
              <StatementSectionTable
                title={bsCopy.sections.unclassified}
                caption={`${bsCopy.tableCaption} · ${bsCopy.sections.unclassified}`}
                itemHeader={bsCopy.columns.item}
                amountHeader={bsCopy.columns.amount}
                subtotalLabel={bsCopy.subtotal(bsCopy.sections.unclassified)}
                emptyTitle={bsCopy.emptySection}
                section={data.unclassified}
                subtotal={data.unclassified.subtotal}
              />
            </>
          )}
        </>
      )}

      <p className="help">{bsCopy.signHelp}</p>
    </EntriesFrame>
  );
}

const cashFlowReasonColumns: readonly DataTableColumn<FinanceCashFlowReason>[] = [
  {
    key: "reason",
    header: cfCopy.reasons.columns.reason,
    isRowHeader: true,
    render: (row) => cfCopy.reasons.names[row.reason],
  },
  {
    key: "inflows",
    header: cfCopy.reasons.columns.inflows,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.inflows),
  },
  {
    key: "outflows",
    header: cfCopy.reasons.columns.outflows,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.outflows),
  },
  {
    key: "net",
    header: cfCopy.reasons.columns.net,
    align: "right",
    className: "tabular-amount",
    render: (row) => pesos(row.net),
  },
];

const cashFlowBoxColumns: readonly DataTableColumn<FinanceCashFlowBox>[] = [
  {
    key: "box",
    header: cfCopy.boxes.columns.box,
    isRowHeader: true,
    render: (row) => boxName(row),
  },
  {
    key: "opening",
    header: cfCopy.boxes.columns.opening,
    align: "right",
    className: "tabular-amount",
    render: (row) => formatAmount(row.opening_balance, row.currency),
  },
  {
    key: "inflows",
    header: cfCopy.boxes.columns.inflows,
    align: "right",
    className: "tabular-amount",
    render: (row) => formatAmount(row.inflows, row.currency),
  },
  {
    key: "outflows",
    header: cfCopy.boxes.columns.outflows,
    align: "right",
    className: "tabular-amount",
    render: (row) => formatAmount(row.outflows, row.currency),
  },
  {
    key: "transfers",
    header: cfCopy.boxes.columns.transfers,
    align: "right",
    className: "tabular-amount",
    render: (row) => formatAmount(row.transfers, row.currency),
  },
  {
    key: "closing",
    header: cfCopy.boxes.columns.closing,
    align: "right",
    className: "tabular-amount",
    render: (row) => <strong>{formatAmount(row.closing_balance, row.currency)}</strong>,
  },
];

export function CashFlowView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & {
  search: CashFlowUrlSearch;
  onSearchChange: (next: CashFlowUrlSearch) => void;
}) {
  const operatorWide = membership.scope.branch_id === null;
  const boxesQuery = useTreasuryBoxes(financeApi, membership);
  const branches = [
    ...new Set([
      ...(search.branch_id ? [search.branch_id] : []),
      ...(boxesQuery.data ?? []).map((box) => box.branch_id),
    ]),
  ];
  const validRange = Boolean(search.from && search.to && search.from <= search.to);
  const query = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "cash-flow",
      search.from,
      search.to,
      search.branch_id,
    ),
    queryFn: ({ signal }) =>
      financeApi.getCashFlow(
        membership,
        {
          from: search.from,
          to: search.to,
          ...(search.branch_id ? { branch_id: search.branch_id } : {}),
        },
        signal,
      ),
    enabled: validRange,
  });
  const data = query.data;
  const hasAnyData =
    data !== undefined &&
    (data.boxes.length > 0 ||
      data.reasons.length > 0 ||
      data.summary.opening_balance !== "0.00" ||
      data.summary.inflows !== "0.00" ||
      data.summary.outflows !== "0.00" ||
      data.summary.closing_balance !== "0.00");
  const reasonsNet = data ? sumAmounts(data.reasons.map((row) => row.net)) : "0.00";

  return (
    <EntriesFrame
      membership={membership}
      headingRef={headingRef}
      title={cfCopy.title}
      subtitle={cfCopy.subtitle}
    >
      <ReportsToolbar current="cashFlow" />

      <form
        className="filter-bar"
        aria-label={es.patterns.filters.ariaLabel}
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="filter-bar-fields">
          <FinanceDateRange
            from={search.from}
            to={search.to}
            onChange={(range) => onSearchChange({ ...search, ...range })}
          />
          {operatorWide && (
            <div className="filter-field filter-date">
              <SelectField
                label={cfCopy.branchLabel}
                value={search.branch_id || "all"}
                options={[
                  { value: "all", label: cfCopy.allBranches },
                  ...branches.map((branch) => ({ value: branch, label: branch })),
                ]}
                onChange={(event) =>
                  onSearchChange({
                    ...search,
                    branch_id: event.target.value === "all" ? "" : event.target.value,
                  })
                }
              />
            </div>
          )}
        </div>
      </form>

      {data && !data.balanced && (
        <p className="error" role="alert">
          {cfCopy.unbalancedError}
        </p>
      )}

      {!validRange ? (
        <StatePanel kind="error" title={cfCopy.invalidRange} />
      ) : query.isPending ? (
        <section className="list-panel" aria-label={cfCopy.tableTitle}>
          <StatePanel kind="loading" title={cfCopy.loading} />
        </section>
      ) : query.isError ? (
        <section className="list-panel" aria-label={cfCopy.tableTitle}>
          <StatePanel
            kind="error"
            title={es.patterns.table.defaultError}
            description={query.error?.message}
            onRetry={() => void query.refetch()}
          />
        </section>
      ) : !hasAnyData ? (
        <section className="list-panel" aria-label={cfCopy.tableTitle}>
          <StatePanel
            kind="empty"
            title={cfCopy.emptyTitle}
            description={cfCopy.emptyDescription}
          />
        </section>
      ) : (
        <>
          <section className="editor" aria-label={cfCopy.summary.title}>
            <h2>{cfCopy.summary.title}</h2>
            <dl className="context-details amounts">
              <dt>{cfCopy.summary.opening}</dt>
              <dd className="tabular-amount">{pesos(data.summary.opening_balance)}</dd>
              <dt>{cfCopy.summary.inflows}</dt>
              <dd className="tabular-amount">{pesos(data.summary.inflows)}</dd>
              <dt>{cfCopy.summary.outflows}</dt>
              <dd className="tabular-amount">{pesos(data.summary.outflows)}</dd>
              <dt>{cfCopy.summary.transfers}</dt>
              <dd className="tabular-amount">{pesos(data.summary.transfers)}</dd>
              <dt>{cfCopy.summary.closing}</dt>
              <dd className="tabular-amount">
                <strong>{pesos(data.summary.closing_balance)}</strong>
              </dd>
            </dl>
            <p className="help">{cfCopy.bookValueHelp}</p>
          </section>

          <DataTable
            title={cfCopy.reasons.title}
            icon={<ArrowLeftRight aria-hidden="true" />}
            caption={cfCopy.reasons.caption}
            columns={cashFlowReasonColumns}
            rows={data.reasons}
            getRowKey={(row) => row.reason}
            status="ready"
            emptyTitle={cfCopy.reasons.emptyTitle}
            footer={
              data.reasons.length > 0 ? (
                <tr>
                  <th scope="row" data-label={cfCopy.reasons.columns.reason}>
                    {cfCopy.reasons.totals}
                  </th>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.reasons.columns.inflows}
                  >
                    {pesos(data.summary.inflows)}
                  </td>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.reasons.columns.outflows}
                  >
                    {pesos(data.summary.outflows)}
                  </td>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.reasons.columns.net}
                  >
                    <strong>{pesos(reasonsNet)}</strong>
                  </td>
                </tr>
              ) : undefined
            }
          />

          <StatementSummaryRow label={cfCopy.summary.transfers} amount={data.summary.transfers} />

          <DataTable
            title={cfCopy.boxes.title}
            icon={<Landmark aria-hidden="true" />}
            caption={cfCopy.boxes.caption}
            columns={cashFlowBoxColumns}
            rows={data.boxes}
            getRowKey={(row) => `${row.branch_id}-${row.type}-${row.currency}`}
            status="ready"
            emptyTitle={cfCopy.boxes.emptyTitle}
            footer={
              data.boxes.length > 0 ? (
                <tr>
                  <th scope="row" data-label={cfCopy.boxes.columns.box}>
                    {cfCopy.boxes.totalsDop}
                  </th>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.boxes.columns.opening}
                  >
                    {pesos(data.summary.opening_balance)}
                  </td>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.boxes.columns.inflows}
                  >
                    {pesos(data.summary.inflows)}
                  </td>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.boxes.columns.outflows}
                  >
                    {pesos(data.summary.outflows)}
                  </td>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.boxes.columns.transfers}
                  >
                    {pesos(data.summary.transfers)}
                  </td>
                  <td
                    className="tabular-amount align-right"
                    data-label={cfCopy.boxes.columns.closing}
                  >
                    <strong>{pesos(data.summary.closing_balance)}</strong>
                  </td>
                </tr>
              ) : undefined
            }
          />
        </>
      )}

      <p className="help">{cfCopy.signHelp}</p>
    </EntriesFrame>
  );
}

type Line = FinanceEntry["lines"][number] & { position: number };

/** An empty side stays visibly empty instead of a zero to be read. */
const side = (amount: string) => (amount === "0.00" ? "—" : pesos(amount));

export function EntryDetailView({
  financeApi,
  membership,
  headingRef,
  entryId,
}: ViewProps & { entryId: string }) {
  const entryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "entry", entryId),
    queryFn: ({ signal }) => financeApi.getEntry(membership, entryId, signal),
  });
  const entry = entryQuery.data;
  const missing =
    entryQuery.error instanceof ApiRequestError && [404, 422].includes(entryQuery.error.status);

  const lineColumns: readonly DataTableColumn<Line>[] = [
    {
      key: "account",
      header: copy.lines.account,
      isRowHeader: true,
      render: ({ account }) => accountLabel(account),
    },
    { key: "label", header: copy.lines.label, render: (line) => line.label },
    {
      key: "debit",
      header: copy.lines.debit,
      align: "right",
      className: "tabular-amount",
      render: (line) => side(line.debit),
    },
    {
      key: "credit",
      header: copy.lines.credit,
      align: "right",
      className: "tabular-amount",
      render: (line) => side(line.credit),
    },
    {
      key: "amount",
      header: copy.lines.amount(entry?.currency ?? ""),
      align: "right",
      className: "tabular-amount",
      render: (line) => `${formatMoney(line.amount)} ${entry?.currency ?? ""}`,
    },
  ];

  return (
    <EntriesFrame
      membership={membership}
      headingRef={headingRef}
      title={entry ? copy.detailTitle(entry.number) : copy.detailFallback}
    >
      <div className="actions">
        <Link to="/app/finanzas/asientos" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {entryQuery.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !entry ? (
        <StatePanel
          kind={missing ? "empty" : "error"}
          title={missing ? copy.missingTitle : es.finance.errors.read}
          description={missing ? copy.missingDescription : entryQuery.error?.message}
          onRetry={() => void entryQuery.refetch()}
        />
      ) : (
        <>
          <section className="editor" aria-label={copy.summary}>
            <dl className="context-details">
              <dt>{copy.columns.date}</dt>
              <dd>{formatCalendarDate(entry.entry_date)}</dd>
              <dt>{copy.columns.journal}</dt>
              <dd>{describeJournal(entry.journal)}</dd>
              <dt>{copy.columns.description}</dt>
              <dd>{entry.description}</dd>
              <dt>{copy.branch}</dt>
              <dd>{entry.branch_id ?? es.auth.allOperator}</dd>
              <dt>{copy.columns.currency}</dt>
              <dd>{entry.currency}</dd>
              <dt>{copy.rate}</dt>
              <dd>
                {entry.rate === null ? copy.noRate : copy.rateOf(formatExchangeRate(entry.rate))}
              </dd>
              <dt>{copy.totalDebit}</dt>
              <dd>{pesos(sumAmounts(entry.lines.map((line) => line.debit)))}</dd>
              <dt>{copy.totalCredit}</dt>
              <dd>{pesos(sumAmounts(entry.lines.map((line) => line.credit)))}</dd>
            </dl>
          </section>
          <DataTable
            title={copy.lines.title}
            icon={<BookOpenText aria-hidden="true" />}
            caption={copy.lines.caption}
            columns={lineColumns}
            rows={entry.lines.map((line, position) => ({ ...line, position }))}
            getRowKey={(line) => String(line.position)}
            status="ready"
            emptyTitle={copy.emptyTitle}
          />
          <p className="help">{copy.lines.help}</p>
        </>
      )}
    </EntriesFrame>
  );
}
