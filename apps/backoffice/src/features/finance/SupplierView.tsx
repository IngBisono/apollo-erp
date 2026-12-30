import { useQuery } from "@tanstack/react-query";
import { scopedQueryKey } from "../../app/query-client";
import { es } from "../../i18n/es";
import { addCalendarDays } from "../../lib/calendar-date";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { FinanceDateRange } from "./finance-shared";
import { PayableServices } from "./PayableServices";
import { SelectField } from "./SelectField";
import { SupplierChanges, SupplierInvoices } from "./SupplierInvoices";
import {
  type Section,
  SupplierFrame,
  type SupplierProps,
  useSupplierOptions,
} from "./supplier-shared";

const { suppliers: copy, treasury, billing } = es.finance;
type SupplierListSection = Exclude<Section, "supplierPayments" | "payables">;
type Search<K extends SupplierListSection> = FinanceUrlSearch<K>;

export function SupplierView<K extends SupplierListSection>({
  kind,
  search,
  onNavigateSearch,
  ...props
}: SupplierProps & {
  kind: K;
  search: Search<K>;
  onNavigateSearch: (next: Search<K>) => void;
}) {
  const { membership, financeApi } = props;
  const [today] = useBusinessToday();
  const suppliers = useSupplierOptions(membership, search.supplier);
  const branch = membership.scope.branch_id ?? search.branch;
  const payable = kind === "suppliers";
  const invoices = kind === "supplierInvoices";
  const branches = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
    enabled: payable && !membership.scope.branch_id,
  });
  const change = (patch: Partial<Search<K>>) => onNavigateSearch({ ...search, page: 1, ...patch });
  const onPageChange = (page: number) => change({ page });
  const from = search.from || (invoices ? "" : addCalendarDays(today, -29));
  const to = search.to || (invoices ? "" : today);
  const invalid = invoices
    ? Boolean(from && to && from > to)
    : from > to || to > addCalendarDays(from, 91);
  const filters = { from, to, supplier_id: search.supplier, page: search.page };
  const statusOptions = FINANCE_STATUSES[kind].map((value) => ({
    value,
    label:
      value === "all"
        ? es.finance.filters.all
        : value === "completed" || value === "no_show"
          ? copy[value]
          : copy.status[value],
  }));

  return (
    <SupplierFrame section={kind} {...props}>
      <div className="filter-bar supplier-filters">
        <div className="filter-bar-fields">
          <div className="filter-field filter-status">
            <SelectField
              label={copy.supplier}
              value={search.supplier ?? ""}
              options={[{ value: "", label: copy.all }, ...suppliers.options]}
              onChange={(e) => change({ supplier: e.target.value || undefined })}
            />
          </div>
          <FinanceDateRange from={from} to={to} onChange={change} />
          {kind !== "supplierChanges" && (
            <>
              <div className="filter-field filter-status">
                <SelectField
                  label={billing.filters.currency}
                  value={search.currency ?? ""}
                  options={[
                    { value: "", label: billing.situations.all },
                    ...(["DOP", "USD"] as const).map((value) => ({
                      value,
                      label: billing.currencies[value],
                    })),
                  ]}
                  onChange={(e) =>
                    change({
                      currency: (e.target.value || undefined) as Search<K>["currency"],
                    })
                  }
                />
              </div>
              <div className="filter-field filter-status">
                <SelectField
                  label={payable ? copy.execution : es.patterns.filters.statusLabel}
                  value={search.status}
                  options={statusOptions}
                  onChange={(e) => change({ status: e.target.value as Search<K>["status"] })}
                />
              </div>
            </>
          )}
          {payable && !membership.scope.branch_id && (
            <div className="filter-field filter-status">
              <SelectField
                label={treasury.branch}
                value={branch ?? ""}
                options={[
                  { value: "", label: treasury.allBranches },
                  ...Array.from(
                    new Set([
                      ...(branch ? [branch] : []),
                      ...(branches.data ?? []).map((b) => b.branch_id),
                    ]),
                    (value) => ({ value, label: value }),
                  ),
                ]}
                onChange={(e) => change({ branch: e.target.value || undefined })}
              />
            </div>
          )}
        </div>
        <p className="help">{invoices ? copy.invoiceDates : copy.range}</p>
        {suppliers.notice}
        {payable && branches.isError && <p role="alert">{es.finance.errors.read}</p>}
        {invalid && (
          <p className="error" role="alert">
            {invoices ? copy.invalidDates : copy.invalid}
          </p>
        )}
      </div>
      {payable ? (
        <PayableServices
          {...props}
          filters={{
            ...filters,
            currency: search.currency,
            branch_id: branch,
            execution_status: search.status === "no_show" ? "no_show" : "completed",
          }}
          invalid={invalid}
          onPageChange={onPageChange}
        />
      ) : (
        !invalid &&
        (invoices ? (
          <SupplierInvoices
            {...props}
            filters={{
              ...filters,
              currency: search.currency,
              status:
                search.status === "all" ||
                search.status === "completed" ||
                search.status === "no_show"
                  ? undefined
                  : search.status,
            }}
            onPageChange={onPageChange}
          />
        ) : (
          <SupplierChanges
            {...props}
            filters={filters}
            names={suppliers.names}
            onPageChange={onPageChange}
          />
        ))
      )}
    </SupplierFrame>
  );
}
