import type { UseQueryResult } from "@tanstack/react-query";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, type RefObject, useMemo } from "react";
import type {
  FinanceApi,
  FinanceApprovalRequest,
  FinancePayableService,
  FinanceSupplierInvoiceBalance,
  FinanceSupplierInvoiceItem,
  FinanceSupplierPaymentItem,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { createPartiesApi, loadSuppliersDirectory } from "../../api/parties-api";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatAmount, subtractAmount, unsignedAmount } from "./finance-helpers";
import { FinancePageFrame } from "./finance-shared";

const copy = es.finance.suppliers;
const links = {
  suppliers: "/app/finanzas/proveedores",
  supplierInvoices: "/app/finanzas/proveedores/facturas",
  supplierChanges: "/app/finanzas/proveedores/cambios",
  supplierPayments: "/app/finanzas/proveedores/pagos",
  payables: "/app/finanzas/proveedores/por-pagar",
} as const;
export type Section = keyof typeof links;
export type SupplierProps = {
  membership: Membership;
  financeApi: FinanceApi;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

export function SupplierFrame({
  section,
  membership,
  children,
  subtitle,
  ...frame
}: Pick<SupplierProps, "membership" | "headingRef"> & {
  section: Section;
  children: ReactNode;
  title?: string;
  subtitle?: string;
}) {
  return (
    <FinancePageFrame
      {...frame}
      subtitle={subtitle ?? (section === "supplierPayments" ? copy.payments.subtitle : undefined)}
      current="suppliers"
      membership={membership}
    >
      <nav className="catalog-subnav" aria-label={copy.sectionsLabel}>
        {(Object.keys(links) as Section[]).map((key) => (
          <Link
            key={key}
            to={links[key]}
            activeOptions={{ exact: true }}
            aria-current={section === key ? "page" : undefined}
            className="catalog-subnav-link"
          >
            {copy.sections[key]}
          </Link>
        ))}
      </nav>
      {membership.scope.branch_id && (
        <p className="help">{copy.branch(membership.scope.branch_id)}</p>
      )}
      {children}
    </FinancePageFrame>
  );
}

type Service = Pick<
  FinancePayableService,
  "reservation_code" | "service_id" | "type" | "description"
>;
export function serviceName(item: Service) {
  return [item.reservation_code ?? item.service_id, item.description ?? copy.types[item.type]].join(
    " · ",
  );
}
export function serviceCell(
  item: Service & { service_date: string; branch_id: string | null; no_show?: boolean },
) {
  return (
    <div className="place-name-cell">
      <span>{serviceName(item)}</span>
      <span className="help">
        {[formatCalendarDate(item.service_date), item.branch_id, item.no_show && copy.no_show]
          .filter(Boolean)
          .join(" · ")}
      </span>
    </div>
  );
}
export function difference(charged: string, agreed: string, currency: string) {
  const delta = subtractAmount(charged, agreed);
  if (delta === "0.00") return copy.matches;
  const money = formatAmount(unsignedAmount(delta), currency);
  return <strong>{delta.startsWith("-") ? copy.less(money) : copy.more(money)}</strong>;
}
export function invoiceStatus(invoice: FinanceSupplierInvoiceItem) {
  return invoice.void?.status === "pending" ? copy.voidPending : copy.status[invoice.status];
}

export function paymentStatus(payment: Pick<FinanceSupplierPaymentItem, "status" | "reversal">) {
  return payment.status === "posted" && payment.reversal?.status === "pending"
    ? copy.payments.reversalPending
    : copy.payments.statuses[payment.status];
}

/**
 * Provisional segregation rule: whoever registered a supplier invoice cannot pay it.
 * Kept in one place so removing or changing the rule touches nothing else.
 */
export function ownInvoiceRestriction(
  invoice: Pick<FinanceSupplierInvoiceBalance, "registered_by_user_id">,
  userId: number,
): string | null {
  return invoice.registered_by_user_id === userId ? copy.payments.form.ownInvoiceBlocked : null;
}

export function InvoiceLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link to="/app/finanzas/proveedores/facturas/$invoiceId" params={{ invoiceId: id }}>
      {children}
    </Link>
  );
}

export function PaymentLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link to="/app/finanzas/proveedores/pagos/$paymentId" params={{ paymentId: id }}>
      {children}
    </Link>
  );
}

/** Every supplier as options of a filter, with the selected one even when it could not be read. */
export function useSupplierOptions(
  membership: Membership,
  selected: string | undefined,
  { selectedName, enabled = true }: { selectedName?: string | null; enabled?: boolean } = {},
) {
  const partiesApi = useMemo(() => createPartiesApi(), []);
  const { data, isError } = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "suppliers-directory"),
    enabled,
    queryFn: ({ signal }) => loadSuppliersDirectory(partiesApi, membership, signal),
  });
  const suppliers = (data?.suppliers ?? []).map((supplier) => ({
    value: supplier.id,
    label: supplier.name ?? copy.unknown,
  }));
  const known = !selected || suppliers.some((supplier) => supplier.value === selected);
  return {
    options: known
      ? suppliers
      : [{ value: selected, label: selectedName ?? copy.selected }, ...suppliers],
    notice: (isError || data?.truncated) && <p role="alert">{copy.directoryError}</p>,
  };
}

/** What is owed to one supplier in one currency, from any of its documents. */
export function SupplierStatementLink({
  supplierId,
  currency,
  children = copy.statement.open,
}: {
  supplierId: string;
  currency: "DOP" | "USD";
  children?: ReactNode;
}) {
  return (
    <Link
      to="/app/finanzas/proveedores/por-pagar/estado"
      search={{
        status: "all",
        from: "",
        to: "",
        journal: "",
        page: 1,
        supplier: supplierId,
        currency,
      }}
    >
      {children}
    </Link>
  );
}

/** Applications that a void or reversal will withdraw (or already withdrew). */
export function AffectedApplications({
  financeApi,
  membership,
  approvalId,
  status,
  kind,
  currency,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  approvalId: string;
  status: FinanceApprovalRequest["status"];
  kind: "invoice_void" | "payment_reversal";
  currency: string;
}) {
  const text = copy.affectedApplications;
  const operatorWide = membership.scope.branch_id === null;
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-applications", approvalId),
    queryFn: ({ signal }) => financeApi.getSupplierApplications(membership, approvalId, signal),
    enabled: operatorWide,
    staleTime: 0,
  });
  const items = query.data ?? [];

  if (!operatorWide) {
    return <p className="help">{text.branchRestricted}</p>;
  }
  if (query.isPending) {
    return <StatePanel kind="loading" title={text.loading} />;
  }
  if (query.isError) {
    return (
      <StatePanel
        kind="error"
        title={text.error}
        description={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const intro =
    status === "pending"
      ? kind === "invoice_void"
        ? text.pendingVoid
        : text.pendingReversal
      : status === "approved"
        ? text.approved
        : text.rejected;
  const empty = kind === "invoice_void" ? text.noneVoid : text.noneReversal;

  return (
    <div className="story-stack">
      <p>{items.length > 0 ? intro : empty}</p>
      {items.length > 0 && (
        <DataTable
          title={text.title}
          caption={text.title}
          rows={items}
          getRowKey={(item) => item.id}
          status="ready"
          emptyTitle={empty}
          columns={[
            {
              key: "document",
              header: text.columns.document,
              isRowHeader: true,
              render: (item) => {
                if (kind === "invoice_void") {
                  return (
                    <PaymentLink id={item.payment_id}>
                      {text.paymentLabel(
                        formatCalendarDate(item.payment_date),
                        formatAmount(item.payment_amount, currency),
                      )}
                    </PaymentLink>
                  );
                }
                return (
                  <InvoiceLink id={item.invoice_id}>
                    {text.invoiceLabel(item.invoice_number, formatCalendarDate(item.invoice_date))}
                  </InvoiceLink>
                );
              },
            },
            {
              key: "date",
              header: text.columns.date,
              render: (item) => formatCalendarDate(item.application_date),
            },
            {
              key: "amount",
              header: text.columns.amount,
              align: "right",
              className: "tabular-amount",
              render: (item) => formatAmount(item.amount, currency),
            },
            {
              key: "entry",
              header: text.columns.entry,
              align: "right",
              render: (item) => (
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: item.entry_id }}>
                  {text.seeEntry}
                </Link>
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
export function pageProps<T>(
  query: UseQueryResult<{ data: readonly T[]; page: number; has_more: boolean }>,
  onPageChange: (page: number) => void,
) {
  return {
    rows: query.data?.data ?? [],
    status: query.isPending
      ? ("loading" as const)
      : query.isError
        ? ("error" as const)
        : ("ready" as const),
    loadingTitle: copy.loading,
    errorDescription: query.error?.message,
    onRetry: () => void query.refetch(),
    pagination: query.data
      ? {
          page: query.data.page,
          hasMore: query.data.has_more,
          disabled: query.isFetching,
          onPageChange,
        }
      : undefined,
  };
}
