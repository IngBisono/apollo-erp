import { useQuery } from "@tanstack/react-query";
import type { FinanceSupplierInvoiceException as Change, FinanceApi } from "../../api/finance-api";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatAmount } from "./finance-helpers";
import {
  InvoiceLink,
  invoiceStatus,
  pageProps,
  type SupplierProps,
  serviceName,
} from "./supplier-shared";

const copy = es.finance.suppliers;
type Props = Pick<SupplierProps, "membership" | "financeApi"> & {
  onPageChange: (page: number) => void;
};

export function SupplierInvoices({
  financeApi,
  membership,
  filters,
  onPageChange,
}: Props & { filters: Parameters<FinanceApi["listSupplierInvoices"]>[1] }) {
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-invoices", filters),
    queryFn: ({ signal }) => financeApi.listSupplierInvoices(membership, filters, signal),
  });
  return (
    <DataTable
      {...pageProps(query, onPageChange)}
      title={copy.sections.supplierInvoices}
      caption={copy.sections.supplierInvoices}
      emptyTitle={copy.none}
      getRowKey={(s) => s.id}
      columns={[
        {
          key: "invoice",
          header: copy.detail,
          isRowHeader: true,
          render: (s) => (
            <div className="place-name-cell">
              <InvoiceLink id={s.id}>
                {s.supplier.name} · {s.number ?? copy.undocumented}
              </InvoiceLink>
              <span className="help">
                {formatCalendarDate(s.invoice_date)} ·{" "}
                {es.finance.billing.services(s.service_count)}
              </span>
            </div>
          ),
        },
        { key: "status", header: es.patterns.filters.statusLabel, render: invoiceStatus },
        {
          key: "committed",
          header: copy.committed,
          render: (s) => formatAmount(s.committed_amount, s.currency),
        },
        {
          key: "total",
          header: copy.total,
          render: (s) => formatAmount(s.total_amount, s.currency),
        },
      ]}
    />
  );
}

function cost(record: NonNullable<Change["current"]>) {
  return record.committed_amount && record.currency
    ? formatAmount(record.committed_amount, record.currency)
    : copy.noCost;
}

export function SupplierChanges({
  financeApi,
  membership,
  filters,
  names,
  onPageChange,
}: Props & {
  filters: Parameters<FinanceApi["listSupplierInvoiceExceptions"]>[1];
  names: Map<string, string>;
}) {
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-changes", filters),
    queryFn: ({ signal }) => financeApi.listSupplierInvoiceExceptions(membership, filters, signal),
  });
  return (
    <>
      <p>{copy.changedHelp}</p>
      <DataTable
        {...pageProps(query, onPageChange)}
        title={copy.sections.supplierChanges}
        caption={copy.sections.supplierChanges}
        emptyTitle={copy.noChanges}
        getRowKey={(s) => s.service_id}
        columns={[
          {
            key: "invoice",
            header: copy.service,
            isRowHeader: true,
            render: (s) => (
              <div className="place-name-cell">
                {serviceName(s)}
                <InvoiceLink id={s.invoice_id}>
                  {s.supplier.name} · {s.number ?? copy.undocumented}
                </InvoiceLink>
              </div>
            ),
          },
          {
            key: "prior",
            header: copy.prior,
            render: ({ invoiced: s }) =>
              [formatCalendarDate(s.service_date), copy[s.execution_status], cost(s)].join(" · "),
          },
          {
            key: "current",
            header: copy.current,
            render: ({ current: s, differences, supplier }) =>
              !s || differences.includes("withdrawn")
                ? "—"
                : [
                    s.supplier_id
                      ? s.supplier_id === supplier.id
                        ? supplier.name
                        : (names.get(s.supplier_id) ?? copy.otherSupplier)
                      : copy.noSupplier,
                    formatCalendarDate(s.service_date),
                    copy[s.execution_status],
                    cost(s),
                  ].join(" · "),
          },
          {
            key: "changes",
            header: copy.difference,
            render: (s) => s.differences.map((key) => copy.changes[key]).join(" "),
          },
        ]}
      />
    </>
  );
}
