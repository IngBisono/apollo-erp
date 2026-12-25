import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileDiff } from "lucide-react";
import type { RefObject } from "react";
import type { FinanceApi, FinanceInvoiceException } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { formatAmount } from "./finance-helpers";
import { FinancePageFrame, ReservationCode } from "./finance-shared";

const copy = es.finance.exceptions;

type Search = FinanceUrlSearch<"exceptions">;
type Facts = FinanceInvoiceException["invoiced"];
type Fact = keyof typeof copy.facts;

const factsOf = (facts: Facts): Record<Fact, string> => ({
  customer: facts.customer_name,
  holder: facts.holder_name,
  service_date: formatCalendarDate(facts.service_date),
  description: facts.description,
  quantity: facts.quantity === null ? copy.noQuantity : String(facts.quantity),
  amount:
    facts.amount !== null && facts.currency
      ? formatAmount(facts.amount, facts.currency)
      : es.finance.billing.list.noAmount,
});

/** What changed is said with words, never only with a colour or a weight. */
function FactList({
  facts,
  differences,
}: {
  facts: Facts;
  differences: FinanceInvoiceException["differences"];
}) {
  const values = factsOf(facts);
  return (
    <dl className="finance-facts">
      {(Object.keys(copy.facts) as Fact[]).map((fact) => {
        const changed = differences.includes(fact);
        return (
          <div key={fact} className={changed ? "finance-changed" : undefined}>
            <dt>{copy.facts[fact]}: </dt>
            <dd>{changed ? copy.changed(values[fact]) : values[fact]}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function InvoiceExceptionsView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  search: Search;
  onSearchChange: (next: Search) => void;
}) {
  const exceptionsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoice-exceptions", search.page),
    queryFn: ({ signal }) => financeApi.listInvoiceExceptions(membership, search.page, signal),
    // The reservations change outside this section.
    staleTime: 0,
  });

  const canAsk = hasCapability(membership, "finance.invoice");

  const columns: readonly DataTableColumn<FinanceInvoiceException>[] = [
    {
      key: "service",
      header: copy.columns.service,
      isRowHeader: true,
      render: (item) => (
        <div className="place-name-cell">
          <ReservationCode
            membership={membership}
            id={item.reservation_id}
            code={item.reservation_code}
          />
          <Link to="/app/finanzas/facturas/$invoiceId" params={{ invoiceId: item.invoice_id }}>
            {copy.invoice(item.invoice_number)}
          </Link>
          {canAsk && (
            <Link
              to="/app/finanzas/facturas/$invoiceId"
              params={{ invoiceId: item.invoice_id }}
              search={{ service: item.service_id }}
              aria-label={copy.creditOne(item.reservation_code, item.invoice_number)}
            >
              {copy.credit}
            </Link>
          )}
        </div>
      ),
    },
    {
      key: "what",
      header: copy.columns.what,
      render: (item) => (
        <ul className="catalog-change-list">
          {item.differences.map((difference) => (
            <li key={difference}>{copy.differences[difference]}</li>
          ))}
        </ul>
      ),
    },
    {
      key: "invoiced",
      header: copy.columns.invoiced,
      render: (item) => <FactList facts={item.invoiced} differences={[]} />,
    },
    {
      key: "current",
      header: copy.columns.current,
      render: (item) =>
        item.current ? (
          <FactList facts={item.current} differences={item.differences} />
        ) : (
          copy.removedNow
        ),
    },
  ];

  return (
    <FinancePageFrame current="exceptions" membership={membership} headingRef={headingRef}>
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{es.finance.invoices.branchNotice}</p>
      )}
      <DataTable
        title={copy.tableTitle}
        icon={<FileDiff aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={exceptionsQuery.data?.data ?? []}
        getRowKey={(item) => `${item.invoice_id} ${item.service_id}`}
        status={exceptionsQuery.isPending ? "loading" : exceptionsQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={copy.emptyTitle}
        emptyDescription={copy.emptyDescription}
        errorDescription={exceptionsQuery.error?.message}
        onRetry={() => void exceptionsQuery.refetch()}
        pagination={
          exceptionsQuery.data
            ? {
                page: exceptionsQuery.data.page,
                hasMore: exceptionsQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: exceptionsQuery.isFetching,
              }
            : undefined
        }
      />
    </FinancePageFrame>
  );
}
