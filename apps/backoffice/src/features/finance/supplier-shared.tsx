import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode, RefObject } from "react";
import type {
  FinanceApi,
  FinancePayableService,
  FinanceSupplierInvoiceItem,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatAmount, subtractAmount, unsignedAmount } from "./finance-helpers";
import { FinancePageFrame } from "./finance-shared";

const copy = es.finance.suppliers;
const links = {
  suppliers: "/app/finanzas/proveedores",
  supplierInvoices: "/app/finanzas/proveedores/facturas",
  supplierChanges: "/app/finanzas/proveedores/cambios",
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
  ...frame
}: Pick<SupplierProps, "membership" | "headingRef"> & {
  section: Section;
  children: ReactNode;
  title?: string;
}) {
  return (
    <FinancePageFrame {...frame} current="suppliers" membership={membership}>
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

export function InvoiceLink({ id, children }: { id: string; children: ReactNode }) {
  return (
    <Link to="/app/finanzas/proveedores/facturas/$invoiceId" params={{ invoiceId: id }}>
      {children}
    </Link>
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
