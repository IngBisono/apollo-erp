import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Hourglass, ListOrdered, Sigma } from "lucide-react";
import type { RefObject } from "react";
import type {
  FinanceApi,
  FinancePayablesAgingRow,
  FinancePayablesAgingTotal,
  FinanceSupplierStatementMovement,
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
import { compareAmounts, formatAmount } from "./finance-helpers";
import {
  CurrencySwitch,
  FINANCE_CURRENCIES,
  FinanceDateRange,
  payablesAgingBucketColumns,
} from "./finance-shared";
import {
  InvoiceLink,
  PaymentLink,
  SupplierFrame,
  SupplierStatementLink,
  useSupplierOptions,
} from "./supplier-shared";

const suppliersCopy = es.finance.suppliers;
const copy = suppliersCopy.payables;
const statement = suppliersCopy.statement;
const billing = es.finance.billing;
const receivableCols = es.finance.receivable.columns;
const NO_FILTERS = { status: "all", from: "", to: "", journal: "", page: 1 } as const;

type ViewProps<TView extends "payables" | "supplierStatement"> = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  search: FinanceUrlSearch<TView>;
  onSearchChange: (next: FinanceUrlSearch<TView>) => void;
};

const rowColumns: readonly DataTableColumn<FinancePayablesAgingRow>[] = [
  {
    key: "supplier",
    header: copy.supplierColumn,
    isRowHeader: true,
    render: ({ supplier, currency }) => (
      <SupplierStatementLink supplierId={supplier.id} currency={currency}>
        {supplier.name}
      </SupplierStatementLink>
    ),
  },
  {
    key: "currency",
    header: receivableCols.currency,
    render: ({ currency }) => billing.currencies[currency],
  },
  ...payablesAgingBucketColumns<FinancePayablesAgingRow>(),
];

const totalColumns: readonly DataTableColumn<FinancePayablesAgingTotal>[] = [
  {
    key: "currency",
    header: receivableCols.currency,
    isRowHeader: true,
    render: ({ currency }) => billing.currencies[currency],
  },
  ...payablesAgingBucketColumns<FinancePayablesAgingTotal>(),
];

/** Who is owed, how much and since when. */
export function PayablesView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps<"payables">) {
  const filters = {
    supplier_id: search.supplier,
    currency: search.currency,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const agingQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "payables-aging", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.getPayablesAging(membership, { ...filters, page: search.page }, signal),
    staleTime: 0,
  });
  const aging = agingQuery.data;
  const suppliers = useSupplierOptions(membership, search.supplier, {
    selectedName: aging?.data[0]?.supplier.name,
  });

  return (
    <SupplierFrame
      section="payables"
      title={copy.title}
      subtitle={copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{copy.branchNotice}</p>
      )}
      <FilterBar
        hideSearch
        statusLabel={receivableCols.currency}
        values={{ q: "", status: search.currency ?? "all", page: search.page }}
        statusOptions={[
          { value: "all", label: billing.situations.all },
          ...FINANCE_CURRENCIES.map((value) => ({ value, label: billing.currencies[value] })),
        ]}
        extraSelects={[
          {
            key: "supplier",
            label: suppliersCopy.supplier,
            value: search.supplier ?? "all",
            options: [{ value: "all", label: suppliersCopy.all }, ...suppliers.options],
            onChange: (supplier) =>
              onSearchChange({
                ...search,
                supplier: supplier === "all" ? undefined : supplier,
                page: 1,
              }),
          },
        ]}
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({
            ...search,
            currency: next.status === "all" ? undefined : (next.status as "DOP" | "USD"),
            page: next.page,
          })
        }
        onClearAll={() => onSearchChange(NO_FILTERS)}
      />
      {suppliers.notice}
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
        getRowKey={({ supplier, currency }) => `${supplier.id}:${currency}`}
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
    </SupplierFrame>
  );
}

/** An invoice void goes to its invoice; a payment reversal goes to its payment. */
function SupplierMovementLink({ movement }: { movement: FinanceSupplierStatementMovement }) {
  const label = statement.types[movement.type](movement.document);
  const link =
    movement.type === "invoice" || movement.type === "invoice_void" ? (
      <InvoiceLink id={movement.id}>{label}</InvoiceLink>
    ) : (
      <PaymentLink id={movement.id}>{label}</PaymentLink>
    );
  return (
    <div className="place-name-cell">
      {link}
      <span className="help">{movement.number}</span>
    </div>
  );
}

/** What is owed to one supplier in one currency and how it came to that. */
export function SupplierStatementView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps<"supplierStatement">) {
  const currency = search.currency ?? "DOP";
  const supplierId = search.supplier;
  const invalid = Boolean(search.from && search.to && search.from > search.to);
  const range = { from: search.from, to: search.to };
  const statementQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "supplier-statement",
      supplierId,
      currency,
      range,
      search.page,
    ),
    queryFn: ({ signal }) =>
      financeApi.getSupplierStatement(
        membership,
        { supplier_id: supplierId ?? "", ...range, currency, page: search.page },
        signal,
      ),
    enabled: Boolean(supplierId) && !invalid,
    staleTime: 0,
  });
  const data = statementQuery.data;
  const missing =
    statementQuery.error instanceof ApiRequestError &&
    [404, 422].includes(statementQuery.error.status);
  const money = (amount: string) => formatAmount(amount, currency);
  const owed = (amount: string) =>
    amount.startsWith("-") ? statement.inFavor(money(amount.slice(1))) : money(amount);

  const columns: readonly DataTableColumn<FinanceSupplierStatementMovement>[] = [
    {
      key: "what",
      header: statement.columns.what,
      isRowHeader: true,
      render: (movement) => <SupplierMovementLink movement={movement} />,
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
    <SupplierFrame
      section="payables"
      title={data ? statement.titleOf(data.supplier.name) : statement.title}
      subtitle={statement.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{statement.branchNotice}</p>
      )}
      <div className="actions">
        <Link to="/app/finanzas/proveedores/por-pagar" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {statement.back}
        </Link>
      </div>
      {!supplierId ? (
        <StatePanel
          kind="empty"
          title={statement.noSupplier}
          description={statement.noSupplierHelp}
        />
      ) : (
        <>
          <CurrencySwitch
            currency={currency}
            label={statement.currencyLabel}
            onChange={(option) => onSearchChange({ ...search, currency: option, page: 1 })}
          />
          <div className="actions">
            <FinanceDateRange
              from={search.from}
              to={search.to}
              onChange={(next) => onSearchChange({ ...search, ...next, page: 1 })}
            />
          </div>
          {invalid ? (
            <p className="error" role="alert">
              {suppliersCopy.invalidDates}
            </p>
          ) : statementQuery.isPending ? (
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
                  <dt>{statement.voided}</dt>
                  <dd>{money(data.summary.voided)}</dd>
                  <dt>{statement.paid}</dt>
                  <dd>{money(data.summary.paid)}</dd>
                  <dt>{statement.balance}</dt>
                  <dd>
                    <strong>{owed(data.summary.balance)}</strong>
                  </dd>
                  <dt>{statement.payable}</dt>
                  <dd>{money(data.summary.payable)}</dd>
                  <dt>{statement.unapplied}</dt>
                  <dd>{money(data.summary.unapplied)}</dd>
                </dl>
                <p className="actions">
                  <Link
                    to="/app/finanzas/proveedores/pagos"
                    search={{ ...NO_FILTERS, supplier: supplierId, currency }}
                  >
                    {statement.seePayments}
                  </Link>
                  {compareAmounts(data.summary.unapplied, "0.00") > 0 && (
                    <Link
                      to="/app/finanzas/proveedores/pagos"
                      search={{
                        ...NO_FILTERS,
                        status: "posted",
                        supplier: supplierId,
                        currency,
                      }}
                    >
                      {statement.seeAdvancePayments}
                    </Link>
                  )}
                  <Link
                    to="/app/finanzas/proveedores/facturas"
                    search={{ ...NO_FILTERS, supplier: supplierId, currency }}
                  >
                    {statement.seeInvoices}
                  </Link>
                </p>
              </section>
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
    </SupplierFrame>
  );
}
