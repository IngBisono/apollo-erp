import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Wallet } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FinanceSupplierPayment, FinanceSupplierPaymentItem } from "../../api/finance-api";
import { createPartiesApi, loadSuppliersDirectory } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { formatAmount } from "./finance-helpers";
import { FinanceDateRange, useFinanceBlocker } from "./finance-shared";
import { SelectField } from "./SelectField";
import { SupplierPaymentForm } from "./SupplierPaymentForm";
import {
  PaymentLink,
  pageProps,
  paymentStatus,
  SupplierFrame,
  type SupplierProps,
} from "./supplier-shared";

const { suppliers: copy, treasury, billing } = es.finance;
const paymentsCopy = copy.payments;
type Search = FinanceUrlSearch<"supplierPayments">;
type SavedPayment = Pick<FinanceSupplierPayment, "id" | "amount" | "currency">;

export function SupplierPaymentsView({
  search,
  onNavigateSearch,
  userId,
  ...props
}: SupplierProps & {
  userId: number;
  search: Search;
  onNavigateSearch: (next: Search) => void;
}) {
  const { membership, financeApi, csrfToken } = props;
  const queryClient = useQueryClient();
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const canRegister = hasCapability(membership, "finance.treasury");
  const [registering, setRegistering] = useState(() => Boolean(canRegister && search.invoice));
  const [saved, setSaved] = useState<SavedPayment | null>(null);

  useEffect(() => {
    if (canRegister && search.invoice) setRegistering(true);
  }, [canRegister, search.invoice]);

  useEffect(() => {
    if (saved) noticeRef.current?.focus();
  }, [saved]);

  const parties = useMemo(() => createPartiesApi(), []);
  const suppliers = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "suppliers-directory"),
    queryFn: ({ signal }) => loadSuppliersDirectory(parties, membership, signal),
  });
  const branches = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
    enabled: !membership.scope.branch_id,
  });

  const names = new Map(
    suppliers.data?.suppliers.map((item) => [item.id, item.name ?? copy.unknown]),
  );
  const options = Array.from(names, ([value, label]) => ({ value, label }));
  if (search.supplier && !names.has(search.supplier)) {
    options.unshift({ value: search.supplier, label: copy.selected });
  }

  const branch = membership.scope.branch_id ?? search.branch;
  const invalid = Boolean(search.from && search.to && search.from > search.to);
  const filters = {
    from: search.from || undefined,
    to: search.to || undefined,
    supplier_id: search.supplier,
    branch_id: branch,
    currency: search.currency,
    status: search.status === "all" ? undefined : search.status,
    page: search.page,
  };
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "supplier-payments", filters),
    queryFn: ({ signal }) => financeApi.listSupplierPayments(membership, filters, signal),
    enabled: !invalid,
    staleTime: 0,
  });

  const change = (patch: Partial<Search>) => onNavigateSearch({ ...search, page: 1, ...patch });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const clearInvoiceParam = () => {
    if (search.invoice) onNavigateSearch({ ...search, invoice: undefined });
  };

  const columns: readonly DataTableColumn<FinanceSupplierPaymentItem>[] = [
    {
      key: "payment",
      header: paymentsCopy.columns.payment,
      isRowHeader: true,
      render: (p) => (
        <div className="place-name-cell">
          <PaymentLink id={p.id}>
            {formatCalendarDate(p.payment_date)} · {p.supplier.name}
          </PaymentLink>
          <span className="help">{p.branch_id}</span>
        </div>
      ),
    },
    { key: "status", header: paymentsCopy.columns.status, render: paymentStatus },
    {
      key: "method",
      header: paymentsCopy.columns.method,
      render: (p) => (
        <div className="place-name-cell">
          <span>{paymentsCopy.methods[p.method]}</span>
          {p.reference && <span className="help">{p.reference}</span>}
        </div>
      ),
    },
    {
      key: "recorded",
      header: paymentsCopy.columns.recorded,
      render: (p) => (
        <div className="place-name-cell">
          <span>{formatCatalogActorLabel(p.registered_by_user_id, p.registered_by_name)}</span>
          <span className="help">{formatCatalogInstant(p.registered_at)}</span>
        </div>
      ),
    },
    {
      key: "decided",
      header: paymentsCopy.columns.decided,
      render: (p) =>
        p.approval.decided_by_user_id !== null && p.approval.decided_at !== null ? (
          <div className="place-name-cell">
            <span>
              {formatCatalogActorLabel(p.approval.decided_by_user_id, p.approval.decided_by_name)}
            </span>
            <span className="help">{formatCatalogInstant(p.approval.decided_at)}</span>
          </div>
        ) : (
          es.finance.approvals.undecided
        ),
    },
    {
      key: "amount",
      header: paymentsCopy.columns.amount,
      align: "right",
      className: "tabular-amount",
      render: (p) => <strong>{formatAmount(p.amount, p.currency)}</strong>,
    },
  ];

  return (
    <SupplierFrame section="supplierPayments" title={paymentsCopy.title} {...props}>
      {saved && (
        <div ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {paymentsCopy.form.savedNotice(formatAmount(saved.amount, saved.currency))}{" "}
          <PaymentLink id={saved.id}>{paymentsCopy.form.seeSaved}</PaymentLink>
        </div>
      )}
      {registering && canRegister && (
        <SupplierPaymentForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          userId={userId}
          suppliers={options}
          initialInvoiceId={search.invoice}
          initialSupplier={search.supplier}
          initialCurrency={search.currency}
          initialBranch={branch}
          onSaved={(payment) => {
            setRegistering(false);
            setSaved(payment);
            clearInvoiceParam();
            refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setRegistering(false);
              clearInvoiceParam();
              refresh();
              window.setTimeout(() => triggerRef.current?.focus(), 0);
            })
          }
        />
      )}
      <div className="filter-bar supplier-filters">
        <div className="filter-bar-fields">
          <div className="filter-field filter-status">
            <SelectField
              label={copy.supplier}
              value={search.supplier ?? ""}
              options={[{ value: "", label: copy.all }, ...options]}
              onChange={(e) => change({ supplier: e.target.value || undefined })}
            />
          </div>
          <FinanceDateRange from={search.from} to={search.to} onChange={change} />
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
                change({ currency: (e.target.value || undefined) as Search["currency"] })
              }
            />
          </div>
          <div className="filter-field filter-status">
            <SelectField
              label={es.patterns.filters.statusLabel}
              value={search.status}
              options={FINANCE_STATUSES.supplierPayments.map((value) => ({
                value,
                label: value === "all" ? es.finance.filters.all : paymentsCopy.statuses[value],
              }))}
              onChange={(e) => change({ status: e.target.value as Search["status"] })}
            />
          </div>
          {!membership.scope.branch_id && (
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
        <p className="help">{paymentsCopy.dateHelp}</p>
        {(suppliers.isError || suppliers.data?.truncated) && (
          <p role="alert">{copy.directoryError}</p>
        )}
        {!membership.scope.branch_id && branches.isError && (
          <p role="alert">{es.finance.errors.read}</p>
        )}
        {invalid && (
          <p className="error" role="alert">
            {copy.invalidDates}
          </p>
        )}
      </div>
      {!invalid && (
        <DataTable
          {...pageProps(query, (page) => onNavigateSearch({ ...search, page }))}
          title={paymentsCopy.title}
          icon={<Wallet aria-hidden="true" />}
          caption={paymentsCopy.title}
          emptyTitle={paymentsCopy.empty}
          getRowKey={(p) => p.id}
          columns={columns}
          toolbarActions={
            canRegister ? (
              <Button
                ref={triggerRef}
                variant="primary"
                disabled={registering}
                onClick={() => {
                  setSaved(null);
                  setRegistering(true);
                }}
              >
                <Plus aria-hidden="true" />
                {paymentsCopy.register}
              </Button>
            ) : undefined
          }
        />
      )}
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </SupplierFrame>
  );
}
