import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, BookOpenText } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import type { FinanceApi, FinanceEntry } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import type { FinanceUrlSearch } from "../../lib/url-filters";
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

type Search = FinanceUrlSearch<"entries">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const pesos = (amount: string) => formatAmount(amount, "DOP");

function EntriesFrame({
  membership,
  headingRef,
  title,
  children,
}: Omit<ViewProps, "financeApi"> & { title?: string; children: ReactNode }) {
  return (
    <FinancePageFrame
      current="entries"
      title={title}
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
  headingRef,
  search,
  onSearchChange,
}: ViewProps & { search: Search; onSearchChange: (next: Search) => void }) {
  const filters = { from: search.from, to: search.to, journal: search.journal };
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const entriesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "entries", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listEntries(membership, { ...filters, page: search.page }, signal),
  });
  const known = FINANCE_JOURNALS.some((journal) => journal === search.journal);

  return (
    <EntriesFrame membership={membership} headingRef={headingRef}>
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
      render: ({ account }) => (account.code ? `${account.code} · ${account.name}` : account.name),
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
