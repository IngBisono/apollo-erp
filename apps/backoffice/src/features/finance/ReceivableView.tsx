import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Files, Hourglass, ListOrdered, Sigma, SlidersHorizontal } from "lucide-react";
import { type RefObject, useState } from "react";
import type {
  FinanceAgingRow,
  FinanceAgingTotal,
  FinanceApi,
  FinanceInvoiceBalance,
  FinanceStatementMovement,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { formatAmount } from "./finance-helpers";
import {
  agingBucketColumns,
  CurrencySwitch,
  FINANCE_CURRENCIES,
  FinanceDateRange,
  FinancePageFrame,
  StatementLink,
  useAgencyOptions,
} from "./finance-shared";

const copy = es.finance.receivable;
const statement = es.finance.statement;
const billing = es.finance.billing;
const invoicesCopy = es.finance.invoices;
const NO_FILTERS = { status: "all", from: "", to: "", journal: "", page: 1 } as const;

type ViewProps<TView extends "receivable" | "statement"> = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  search: FinanceUrlSearch<TView>;
  onSearchChange: (next: FinanceUrlSearch<TView>) => void;
};

const nameOf = (customer: FinanceAgingRow["customer"]) =>
  customer.type === "holder" ? billing.preview.direct(customer.name) : customer.name;

const rowColumns: readonly DataTableColumn<FinanceAgingRow>[] = [
  {
    key: "customer",
    header: copy.columns.customer,
    isRowHeader: true,
    render: ({ customer, currency }) => (
      <StatementLink customer={customer} currency={currency}>
        {nameOf(customer)}
      </StatementLink>
    ),
  },
  {
    key: "currency",
    header: copy.columns.currency,
    render: ({ currency }) => billing.currencies[currency],
  },
  ...agingBucketColumns<FinanceAgingRow>(),
];
const totalColumns: readonly DataTableColumn<FinanceAgingTotal>[] = [
  {
    key: "currency",
    header: copy.columns.currency,
    isRowHeader: true,
    render: ({ currency }) => billing.currencies[currency],
  },
  ...agingBucketColumns<FinanceAgingTotal>(),
];

const balanceColumns: readonly DataTableColumn<FinanceInvoiceBalance>[] = [
  {
    key: "number",
    header: copy.balances.columns.number,
    isRowHeader: true,
    render: (balance) => (
      <Link to="/app/finanzas/facturas/$invoiceId" params={{ invoiceId: balance.invoice_id }}>
        {balance.number}
      </Link>
    ),
  },
  {
    key: "customer",
    header: copy.balances.columns.customer,
    render: ({ customer }) => nameOf(customer),
  },
  {
    key: "date",
    header: copy.balances.columns.date,
    render: (balance) => formatCalendarDate(balance.invoice_date),
  },
  {
    key: "dueDate",
    header: copy.balances.columns.dueDate,
    render: (balance) => invoicesCopy.dueOn(formatCalendarDate(balance.due_date)),
  },
  {
    key: "overdue",
    header: copy.balances.columns.overdue,
    render: (balance) =>
      balance.status === "open" ? copy.balances.daysOverdue(balance.days_overdue) : "—",
  },
  {
    key: "status",
    header: copy.balances.columns.status,
    render: (balance) => copy.balances.statuses[balance.status],
  },
  {
    key: "pending",
    header: copy.balances.columns.pending,
    align: "right",
    className: "tabular-amount",
    render: (balance) => <strong>{formatAmount(balance.balance, balance.currency)}</strong>,
  },
];

/** Who owes, how much and since when. */
export function ReceivableView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps<"receivable">) {
  const [balancesPage, setBalancesPage] = useState(1);
  const filters = {
    agency_id: search.agency,
    reservation_id: search.reservation,
    currency: search.currency,
  };
  const balanceFilters = {
    ...filters,
    overdue: search.overdue,
  };
  const hasFilters = Object.values(balanceFilters).some(Boolean);

  const agingQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "aging", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.getReceivablesAging(membership, { ...filters, page: search.page }, signal),
    staleTime: 0,
  });
  const balancesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "balances", balanceFilters, balancesPage),
    queryFn: ({ signal }) =>
      financeApi.listInvoiceBalances(membership, { ...balanceFilters, page: balancesPage }, signal),
    staleTime: 0,
  });
  const aging = agingQuery.data;
  const balances = balancesQuery.data;
  const agencies = useAgencyOptions(membership, search.agency, {
    selectedName: aging?.data[0]?.customer.name ?? balances?.data[0]?.customer.name,
  });

  return (
    <FinancePageFrame current="receivable" membership={membership} headingRef={headingRef}>
      <div className="actions">
        <Link to="/app/finanzas/por-cobrar/plazos" className="button-link">
          <SlidersHorizontal aria-hidden="true" />
          {copy.paymentTerms.open}
        </Link>
      </div>
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{copy.branchNotice}</p>
      )}
      <FilterBar
        hideSearch
        statusLabel={copy.columns.currency}
        values={{ q: "", status: search.currency ?? "all", page: search.page }}
        statusOptions={[
          { value: "all", label: billing.situations.all },
          ...FINANCE_CURRENCIES.map((value) => ({ value, label: billing.currencies[value] })),
        ]}
        extraSelects={[
          {
            key: "agency",
            label: es.finance.invoices.agency,
            value: search.agency ?? "all",
            options: [
              { value: "all", label: es.finance.invoices.allAgencies },
              ...agencies.options,
            ],
            onChange: (agency) => {
              setBalancesPage(1);
              onSearchChange({
                ...search,
                agency: agency === "all" ? undefined : agency,
                reservation: undefined,
                page: 1,
              });
            },
          },
          {
            key: "overdue",
            label: copy.balances.overdueLabel,
            value: search.overdue ?? "all",
            options: [
              { value: "all", label: copy.balances.overdueOptions.all },
              { value: "true", label: copy.balances.overdueOptions.overdue },
              { value: "false", label: copy.balances.overdueOptions.notOverdue },
            ],
            onChange: (overdue) => {
              setBalancesPage(1);
              onSearchChange({
                ...search,
                overdue: overdue === "all" ? undefined : (overdue as "true" | "false"),
                page: 1,
              });
            },
          },
        ]}
        extraActiveCount={Number(Boolean(search.reservation))}
        activeSummary={es.finance.filters.summary}
        onChange={(next) => {
          if ((next.status === "all" ? undefined : next.status) !== search.currency) {
            setBalancesPage(1);
          }
          onSearchChange({
            ...search,
            currency: next.status === "all" ? undefined : (next.status as "DOP" | "USD"),
            page: next.page,
          });
        }}
        onClearAll={() => {
          setBalancesPage(1);
          onSearchChange(NO_FILTERS);
        }}
      />
      {agencies.notice}
      {aging && <p>{copy.asOf(formatCalendarDate(aging.as_of))}</p>}
      {aging && aging.totals.length > 0 && (
        <DataTable
          title={copy.totalsTitle}
          icon={<Sigma aria-hidden="true" />}
          caption={copy.totalsCaption}
          columns={totalColumns}
          rows={aging.totals}
          getRowKey={(total) => total.currency}
          status="ready"
          emptyTitle={copy.emptyTitle}
        />
      )}
      <DataTable
        title={copy.tableTitle}
        icon={<Hourglass aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={rowColumns}
        rows={aging?.data ?? []}
        getRowKey={({ customer, currency }) =>
          `${customer.agency_id ?? customer.reservation_id}:${currency}`
        }
        status={agingQuery.isPending ? "loading" : agingQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? undefined : copy.emptyDescription}
        errorDescription={agingQuery.error?.message}
        onRetry={() => void agingQuery.refetch()}
        pagination={
          aging
            ? {
                page: aging.page,
                hasMore: aging.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: agingQuery.isFetching,
              }
            : undefined
        }
      />
      <DataTable
        title={copy.balances.title}
        icon={<Files aria-hidden="true" />}
        caption={copy.balances.caption}
        columns={balanceColumns}
        rows={balances?.data ?? []}
        getRowKey={(balance) => balance.invoice_id}
        status={balancesQuery.isPending ? "loading" : balancesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.balances.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.balances.emptyTitle}
        emptyDescription={
          hasFilters ? es.finance.filters.emptyDescription : copy.balances.emptyDescription
        }
        errorDescription={balancesQuery.error?.message}
        onRetry={() => void balancesQuery.refetch()}
        pagination={
          balances
            ? {
                page: balances.page,
                hasMore: balances.has_more,
                onPageChange: (page) => setBalancesPage(page),
                disabled: balancesQuery.isFetching,
              }
            : undefined
        }
      />
    </FinancePageFrame>
  );
}

/** A credit note has its own page; a reversal is part of its receipt. */
function MovementLink({ movement }: { movement: FinanceStatementMovement }) {
  const label = statement.types[movement.type](movement.number);
  switch (movement.type) {
    case "invoice":
      return (
        <Link to="/app/finanzas/facturas/$invoiceId" params={{ invoiceId: movement.id }}>
          {label}
        </Link>
      );
    case "credit_note":
      return (
        <Link to="/app/finanzas/notas/$noteId" params={{ noteId: movement.id }}>
          {label}
        </Link>
      );
    default:
      return (
        <Link to="/app/finanzas/cobros/$receiptId" params={{ receiptId: movement.id }}>
          {label}
        </Link>
      );
  }
}

/** What one customer owes in one currency and how it came to that. */
export function StatementView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps<"statement">) {
  const currency = search.currency ?? "DOP";
  const customer = { agency_id: search.agency, reservation_id: search.reservation };
  const hasCustomer = Boolean(search.agency || search.reservation);
  const range = { from: search.from, to: search.to };
  const statementQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "statement",
      customer,
      currency,
      range,
      search.page,
    ),
    queryFn: ({ signal }) =>
      financeApi.getCustomerStatement(
        membership,
        { ...customer, ...range, currency, page: search.page },
        signal,
      ),
    enabled: hasCustomer,
    staleTime: 0,
  });
  const data = statementQuery.data;
  const missing =
    statementQuery.error instanceof ApiRequestError &&
    [404, 422].includes(statementQuery.error.status);
  const money = (amount: string) => formatAmount(amount, currency);
  const owed = (amount: string) =>
    amount.startsWith("-") ? statement.inFavor(money(amount.slice(1))) : money(amount);

  const columns: readonly DataTableColumn<FinanceStatementMovement>[] = [
    {
      key: "what",
      header: statement.columns.what,
      isRowHeader: true,
      render: (movement) => <MovementLink movement={movement} />,
    },
    {
      key: "date",
      header: statement.columns.date,
      render: (movement) => formatCalendarDate(movement.date),
    },
    {
      key: "amount",
      header: statement.columns.amount,
      align: "right",
      className: "tabular-amount",
      render: (movement) => money(movement.amount),
    },
    {
      key: "balance",
      header: statement.columns.balance,
      align: "right",
      className: "tabular-amount",
      render: (movement) => owed(movement.balance),
    },
  ];

  return (
    <FinancePageFrame
      current="receivable"
      title={data ? statement.titleOf(nameOf(data.customer)) : statement.title}
      subtitle={statement.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{statement.branchNotice}</p>
      )}
      <div className="actions">
        <Link to="/app/finanzas/por-cobrar" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {statement.back}
        </Link>
      </div>
      {!hasCustomer ? (
        <StatePanel
          kind="empty"
          title={statement.noCustomer}
          description={statement.noCustomerHelp}
        />
      ) : (
        <>
          <CurrencySwitch
            currency={currency}
            label={statement.currencyLabel}
            onChange={(option) => onSearchChange({ ...search, currency: option, page: 1 })}
          />
          {statementQuery.isPending ? (
            <StatePanel kind="loading" title={statement.loading} />
          ) : !data ? (
            <StatePanel
              kind={missing ? "empty" : "error"}
              title={missing ? statement.missingTitle : es.finance.errors.read}
              description={missing ? statement.missingDescription : statementQuery.error?.message}
              onRetry={() => void statementQuery.refetch()}
            />
          ) : (
            <>
              <section className="editor" aria-label={statement.summary}>
                <h2>{statement.summary}</h2>
                <p className="help">{statement.summaryHelp}</p>
                <dl className="context-details amounts">
                  <dt>{statement.invoiced}</dt>
                  <dd>{money(data.summary.invoiced)}</dd>
                  <dt>{statement.credited}</dt>
                  <dd>{money(data.summary.credited)}</dd>
                  <dt>{statement.received}</dt>
                  <dd>{money(data.summary.received)}</dd>
                  <dt>{statement.balance}</dt>
                  <dd>
                    <strong>{owed(data.summary.balance)}</strong>
                  </dd>
                  <dt>{statement.receivable}</dt>
                  <dd>{money(data.summary.receivable)}</dd>
                  <dt>{statement.overdue}</dt>
                  <dd>
                    {money(data.summary.overdue)} (
                    {statement.overdueAsOf(formatCalendarDate(data.as_of))})
                  </dd>
                  <dt>{statement.unapplied}</dt>
                  <dd>{money(data.summary.unapplied)}</dd>
                </dl>
                <p>
                  <Link
                    to="/app/finanzas/cobros"
                    search={{
                      ...NO_FILTERS,
                      agency: search.agency,
                      reservation: search.reservation,
                      currency,
                    }}
                  >
                    {statement.seeReceipts}
                  </Link>
                </p>
              </section>
              <div className="actions">
                <FinanceDateRange
                  from={search.from}
                  to={search.to}
                  onChange={(next) => onSearchChange({ ...search, ...next, page: 1 })}
                />
              </div>
              <DataTable
                title={statement.tableTitle}
                icon={<ListOrdered aria-hidden="true" />}
                caption={statement.tableCaption}
                columns={columns}
                rows={data.data}
                getRowKey={(movement) => `${movement.type}:${movement.id}`}
                status="ready"
                emptyTitle={
                  search.from || search.to ? es.finance.filters.emptyTitle : statement.emptyTitle
                }
                pagination={{
                  page: data.page,
                  hasMore: data.has_more,
                  onPageChange: (page) => onSearchChange({ ...search, page }),
                  disabled: statementQuery.isFetching,
                }}
              />
            </>
          )}
        </>
      )}
    </FinancePageFrame>
  );
}
