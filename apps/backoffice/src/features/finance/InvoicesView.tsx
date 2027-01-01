import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Files } from "lucide-react";
import type { RefObject } from "react";
import type { FinanceApi, FinanceInvoice, FinanceInvoiceListItem } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { InvoiceBalance } from "./Applications";
import { DocumentDownload } from "./DocumentDownload";
import { formatAmount, formatExchangeRate, formatFortnight } from "./finance-helpers";
import {
  FinanceDateRange,
  FinancePageFrame,
  ReservationCode,
  useAgencyOptions,
} from "./finance-shared";
import { InvoiceServices } from "./InvoiceServices";

const copy = es.finance.invoices;
const billing = es.finance.billing;

type Search = FinanceUrlSearch<"invoices">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const customerOf = ({ customer }: FinanceInvoice) =>
  customer.type === "holder" ? billing.preview.direct(customer.name) : customer.name;
const coverageOf = ({ fortnight_start }: FinanceInvoice) =>
  fortnight_start ? formatFortnight(fortnight_start) : copy.chosen;

const columns: readonly DataTableColumn<FinanceInvoiceListItem>[] = [
  {
    key: "number",
    header: copy.columns.number,
    isRowHeader: true,
    render: (invoice) => (
      <Link to="/app/finanzas/facturas/$invoiceId" params={{ invoiceId: invoice.id }}>
        {invoice.number}
      </Link>
    ),
  },
  {
    key: "date",
    header: copy.columns.date,
    render: (invoice) => formatCalendarDate(invoice.invoice_date),
  },
  {
    key: "dueDate",
    header: copy.columns.dueDate,
    render: (invoice) => copy.dueOn(formatCalendarDate(invoice.due_date)),
  },
  { key: "customer", header: copy.columns.customer, render: customerOf },
  { key: "fortnight", header: copy.columns.fortnight, render: coverageOf },
  {
    key: "issued",
    header: copy.columns.issued,
    render: (invoice) => formatCatalogActorLabel(invoice.issued_by_user_id, invoice.issued_by_name),
  },
  {
    key: "total",
    header: copy.columns.total,
    align: "right",
    className: "tabular-amount",
    render: (invoice) => formatAmount(invoice.total_amount, invoice.currency),
  },
];

export function InvoicesView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & { search: Search; onSearchChange: (next: Search) => void }) {
  const filters = {
    from: search.from,
    to: search.to,
    agency_id: search.agency,
    currency: search.currency,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const invoicesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoices", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listInvoices(membership, { ...filters, page: search.page }, signal),
  });
  const agencies = useAgencyOptions(membership, search.agency, {
    selectedName: invoicesQuery.data?.data[0]?.customer.name,
  });

  return (
    <FinancePageFrame current="invoices" membership={membership} headingRef={headingRef}>
      <p className="status lab-notice">
        {copy.internalNotice}
        {membership.scope.branch_id !== null && ` ${copy.branchNotice}`}
      </p>
      <FilterBar
        hideSearch
        statusLabel={billing.filters.currency}
        values={{ q: "", status: search.currency ?? "all", page: search.page }}
        statusOptions={[
          { value: "all", label: billing.situations.all },
          { value: "DOP", label: billing.currencies.DOP },
          { value: "USD", label: billing.currencies.USD },
        ]}
        extraSelects={[
          {
            key: "agency",
            label: copy.agency,
            value: search.agency ?? "all",
            options: [{ value: "all", label: copy.allAgencies }, ...agencies.options],
            onChange: (agency) =>
              onSearchChange({
                ...search,
                agency: agency === "all" ? undefined : agency,
                page: 1,
              }),
          },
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
            currency: next.status === "all" ? undefined : (next.status as "DOP" | "USD"),
            page: next.page,
          })
        }
        onClearAll={() => onSearchChange({ status: "all", from: "", to: "", journal: "", page: 1 })}
      />
      {agencies.notice}
      <DataTable
        title={copy.tableTitle}
        icon={<Files aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={invoicesQuery.data?.data ?? []}
        getRowKey={(invoice) => invoice.id}
        status={invoicesQuery.isPending ? "loading" : invoicesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription}
        errorDescription={invoicesQuery.error?.message}
        onRetry={() => void invoicesQuery.refetch()}
        pagination={
          invoicesQuery.data
            ? {
                page: invoicesQuery.data.page,
                hasMore: invoicesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: invoicesQuery.isFetching,
              }
            : undefined
        }
      />
    </FinancePageFrame>
  );
}

export function InvoiceDetailView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  invoiceId,
  serviceId,
}: ViewProps & { csrfToken: string; invoiceId: string; serviceId?: string }) {
  const invoiceQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoice", invoiceId),
    queryFn: ({ signal }) => financeApi.getInvoice(membership, invoiceId, signal),
  });
  const invoice = invoiceQuery.data;
  const missing =
    invoiceQuery.error instanceof ApiRequestError && [404, 422].includes(invoiceQuery.error.status);
  // A direct sale belongs to one reservation, and its code comes with the services.
  const reservationId = invoice?.customer.reservation_id;

  return (
    <FinancePageFrame
      current="invoices"
      title={invoice ? copy.detailTitle(invoice.number) : copy.detailFallback}
      membership={membership}
      headingRef={headingRef}
    >
      <p className="status lab-notice">{invoice?.notice ?? copy.internalNotice}</p>
      <div className="actions">
        <Link to="/app/finanzas/facturas" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
        {invoice && (
          <DocumentDownload
            kind="factura"
            number={invoice.number}
            request={(body) => financeApi.downloadInvoice(membership, csrfToken, invoice.id, body)}
          />
        )}
      </div>
      {invoiceQuery.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !invoice ? (
        <StatePanel
          kind={missing ? "empty" : "error"}
          title={missing ? copy.missingTitle : es.finance.errors.read}
          description={missing ? copy.missingDescription : invoiceQuery.error?.message}
          onRetry={() => void invoiceQuery.refetch()}
        />
      ) : (
        <>
          <section className="editor" aria-label={billing.preview.summary}>
            <dl className="context-details">
              <dt>{copy.columns.customer}</dt>
              <dd>{customerOf(invoice)}</dd>
              {reservationId && hasCapability(membership, "reservations.view") && (
                <>
                  <dt>{copy.reservation}</dt>
                  <dd>
                    <ReservationCode
                      membership={membership}
                      id={reservationId}
                      code={invoice.lines[0].reservation_code}
                    />
                  </dd>
                </>
              )}
              <dt>{copy.columns.date}</dt>
              <dd>{formatCalendarDate(invoice.invoice_date)}</dd>
              <dt>{copy.columns.dueDate}</dt>
              <dd>{copy.dueOn(formatCalendarDate(invoice.due_date))}</dd>
              <dt>{copy.columns.fortnight}</dt>
              <dd>{coverageOf(invoice)}</dd>
              <dt>{billing.preview.branch}</dt>
              <dd>{invoice.branch_id ?? billing.preview.severalBranches}</dd>
              <dt>{copy.columns.issued}</dt>
              <dd>
                {formatCatalogActorLabel(invoice.issued_by_user_id, invoice.issued_by_name)},{" "}
                {formatCatalogInstant(invoice.issued_at)}
              </dd>
              <dt>{copy.entry}</dt>
              <dd>
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: invoice.entry_id }}>
                  {invoice.number}
                </Link>
              </dd>
              <dt>{billing.preview.base}</dt>
              <dd>{formatAmount(invoice.base_amount, invoice.currency)}</dd>
              <dt>{billing.preview.tax}</dt>
              <dd>
                {billing.preview.exempt} ({formatAmount(invoice.tax_amount, invoice.currency)})
              </dd>
              <dt>{billing.preview.total}</dt>
              <dd>
                <strong>{formatAmount(invoice.total_amount, invoice.currency)}</strong>
              </dd>
              {invoice.rate && (
                <>
                  <dt>{es.finance.entries.rate}</dt>
                  <dd>{es.finance.entries.rateOf(formatExchangeRate(invoice.rate))}</dd>
                </>
              )}
            </dl>
          </section>
          <InvoiceBalance
            financeApi={financeApi}
            membership={membership}
            csrfToken={csrfToken}
            invoice={invoice}
          />
          <InvoiceServices
            key={invoice.id}
            financeApi={financeApi}
            membership={membership}
            csrfToken={csrfToken}
            invoice={invoice}
            serviceId={serviceId}
          />
        </>
      )}
    </FinancePageFrame>
  );
}
