import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpenText, Scale } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import type { FinanceApi, FinanceEntry, FinanceTrialBalanceRow } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import {
  type FinanceUrlSearch,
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
import { FinanceDateRange, FinancePageFrame } from "./finance-shared";

const copy = es.finance.entries;
const tbCopy = copy.trialBalance;

type Search = FinanceUrlSearch<"entries">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const pesos = (amount: string) => formatAmount(amount, "DOP");
const accountLabel = (account: FinanceEntry["lines"][number]["account"]) =>
  account.code ? `${account.code} · ${account.name}` : account.name;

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
      <div className="actions">
        <Link to="/app/finanzas/asientos" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {tbCopy.back}
        </Link>
      </div>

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
