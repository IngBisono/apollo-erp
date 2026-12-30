import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type {
  FinanceApi,
  FinanceSupplierInvoiceBalance,
  FinanceSupplierPayment,
  FinanceSupplierPaymentRequest,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { useAttemptCheck } from "./attempt-check";
import {
  compareAmounts,
  explainedConflict,
  fieldError,
  formatAmount,
  readAmount,
  subtractAmount,
  sumAmounts,
} from "./finance-helpers";
import { usePostingObstacles } from "./posting-obstacles";
import { hasCardNumber } from "./receipt-helpers";
import { SelectField } from "./SelectField";
import { ownInvoiceRestriction } from "./supplier-shared";

const paymentsCopy = es.finance.suppliers.payments;
const copy = paymentsCopy.form;
const MAX_ALLOCATIONS = 50;

type Values = {
  supplier_id: string;
  method: "" | FinanceSupplierPayment["method"];
  branch_id: string;
  currency: "" | FinanceSupplierPayment["currency"];
  payment_date: string;
  amount: string;
  reference: string;
};
type Body = Omit<FinanceSupplierPaymentRequest, "operation_id">;
type ChosenAllocation = { invoice: FinanceSupplierInvoiceBalance; raw: string };

const allowedFields = new Set<keyof Values>([
  "supplier_id",
  "method",
  "branch_id",
  "currency",
  "payment_date",
  "amount",
  "reference",
]);

function invoiceTitle(invoice: Pick<FinanceSupplierInvoiceBalance, "number">) {
  return invoice.number ?? es.finance.suppliers.undocumented;
}

export function SupplierPaymentForm({
  financeApi,
  membership,
  csrfToken,
  userId,
  suppliers,
  initialInvoiceId,
  initialSupplier,
  initialCurrency,
  initialBranch,
  onSaved,
  onCancel,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  userId: number;
  suppliers: readonly { value: string; label: string }[];
  initialInvoiceId?: string;
  initialSupplier?: string;
  initialCurrency?: "DOP" | "USD";
  initialBranch?: string;
  onSaved: (payment: Pick<FinanceSupplierPayment, "id" | "amount" | "currency">) => void;
  onCancel: () => void;
}) {
  const queryClient = useQueryClient();
  const [today] = useBusinessToday();
  const [page, setPage] = useState(1);
  const [chosen, setChosen] = useState<Record<string, ChosenAllocation>>({});
  const [latestById, setLatestById] = useState<Record<string, FinanceSupplierInvoiceBalance>>({});
  const [settledIds, setSettledIds] = useState<ReadonlySet<string>>(() => new Set());
  const [prefilledId, setPrefilledId] = useState("");

  const scopedBranch = membership.scope.branch_id;
  const branchesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
    enabled: scopedBranch === null,
  });
  const branches = scopedBranch ? [{ branch_id: scopedBranch }] : (branchesQuery.data ?? []);
  const onlyBranch = branches.length === 1 ? branches[0].branch_id : "";

  const mutation = useMutation({
    mutationFn: (vars: FinanceSupplierPaymentRequest) =>
      financeApi.registerSupplierPayment(membership, csrfToken, vars),
  });
  const check = useAttemptCheck({
    read: (id) => financeApi.getSupplierPayment(membership, id),
    onFound: onSaved,
    copy: copy.check,
  });

  const controller = useServerValidatedForm<Values, FinanceSupplierPayment, Body>({
    defaultValues: {
      supplier_id: initialSupplier ?? "",
      method: "",
      branch_id: scopedBranch ?? initialBranch ?? "",
      currency: initialCurrency ?? "",
      payment_date: today,
      amount: "",
      reference: "",
    },
    allowedFields,
    prepareCommandPayload: (values) => {
      const reject = (field: keyof Values, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      if (!values.supplier_id) throw reject("supplier_id", copy.missing.supplier);
      if (!values.method) throw reject("method", copy.missing.method);
      const branch_id = scopedBranch ?? (values.branch_id || onlyBranch);
      if (!branch_id) throw reject("branch_id", copy.missing.branch);
      if (!values.currency) throw reject("currency", copy.missing.currency);
      if (!isFinanceDate(values.payment_date)) throw reject("payment_date", copy.missing.date);
      if (values.payment_date > today) throw reject("payment_date", copy.missing.date);
      const amount = readAmount(values.amount);
      if ("error" in amount) throw reject("amount", amount.error);
      const reference = values.reference.replace(/\s+/g, " ").trim();
      if (values.method === "transfer" && !reference) {
        throw reject("reference", copy.missing.reference);
      }
      if (hasCardNumber(reference)) throw reject("reference", copy.missing.card);

      const entries = Object.values(chosen);
      if (entries.length > MAX_ALLOCATIONS) {
        throw explainedConflict(copy.missing.tooManyInvoices);
      }
      const allocations: { invoice_id: string; amount: string }[] = [];
      for (const item of entries) {
        const latest = latestById[item.invoice.invoice_id] ?? item.invoice;
        if (
          settledIds.has(latest.invoice_id) ||
          latest.status !== "open" ||
          compareAmounts(latest.balance, "0.00") <= 0
        ) {
          throw explainedConflict(`${invoiceTitle(latest)}: ${copy.settledNoBalance}`);
        }
        if (latest.invoice_date > values.payment_date) {
          throw explainedConflict(copy.missing.futureInvoice);
        }
        const parsed = readAmount(item.raw);
        if ("error" in parsed) {
          throw explainedConflict(`${invoiceTitle(latest)}: ${parsed.error}`);
        }
        if (compareAmounts(parsed.value, latest.balance) > 0) {
          throw explainedConflict(`${invoiceTitle(latest)}: ${copy.missing.exceedsBalance}`);
        }
        allocations.push({ invoice_id: latest.invoice_id, amount: parsed.value });
      }
      const allocatedTotal = sumAmounts(allocations.map((line) => line.amount));
      if (compareAmounts(allocatedTotal, amount.value) > 0) {
        throw reject("amount", copy.missing.exceedsPayment);
      }

      return {
        expected_revision: 0,
        supplier_id: values.supplier_id,
        branch_id,
        currency: values.currency,
        method: values.method,
        payment_date: values.payment_date,
        amount: amount.value,
        ...(reference ? { reference } : {}),
        allocations,
      };
    },
    onSubmitCommand: async (body, operationId) => {
      check.begin(operationId);
      try {
        return await mutation.mutateAsync({ ...body, operation_id: operationId });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 409) throw error;
        void queryClient.invalidateQueries({
          queryKey: scopedQueryKey(membership, "finance", "supplier-invoice-balances"),
        });
        const chosenIds = Object.keys(chosen);
        const [refreshed, perInvoice] = await Promise.all([
          balancesQuery.refetch().catch(() => null),
          Promise.all(
            chosenIds.map(async (invoiceId) => {
              try {
                const res = await financeApi.listSupplierInvoiceBalances(membership, {
                  invoice_id: invoiceId,
                });
                return { invoiceId, row: res.data[0] ?? null };
              } catch {
                return { invoiceId, row: undefined };
              }
            }),
          ),
        ]);
        const updatedRows: FinanceSupplierInvoiceBalance[] = [
          ...(refreshed?.data?.data ?? []),
          ...perInvoice.flatMap((entry) => (entry.row ? [entry.row] : [])),
        ];
        if (updatedRows.length > 0) {
          setLatestById((current) => {
            const next = { ...current };
            for (const row of updatedRows) next[row.invoice_id] = row;
            return next;
          });
        }
        setSettledIds((current) => {
          const next = new Set(current);
          for (const row of refreshed?.data?.data ?? []) {
            if (row.status === "open" && compareAmounts(row.balance, "0.00") > 0) {
              next.delete(row.invoice_id);
            } else {
              next.add(row.invoice_id);
            }
          }
          for (const entry of perInvoice) {
            if (entry.row === undefined) continue;
            if (
              entry.row === null ||
              entry.row.status !== "open" ||
              compareAmounts(entry.row.balance, "0.00") <= 0
            ) {
              next.add(entry.invoiceId);
            } else {
              next.delete(entry.invoiceId);
            }
          }
          return next;
        });
        if (error.code === "supplier_invoice_registered_by_payer") {
          throw explainedConflict(copy.conflicts.ownInvoice);
        }
        const sent = {
          day: body.payment_date,
          currency: body.currency,
          ...(body.method === "cash" ? { cashBranch: body.branch_id } : {}),
        };
        const fallback =
          error.code === "conflict" ? copy.conflicts.balanceChanged : copy.conflicts.generic;
        throw await obstacles.explain(error, sent, "payment_date", fallback);
      }
    },
    onSuccess: onSaved,
  });

  const {
    register,
    watch,
    setValue,
    formState: { errors, isDirty },
  } = controller.form;
  const values = watch();
  const chosenEntries = Object.values(chosen);
  useUnsavedChangesRegistry("finance-supplier-payment-editor", isDirty || chosenEntries.length > 0);

  const branch = scopedBranch ?? (values.branch_id || onlyBranch);
  useEffect(() => {
    if (onlyBranch && !values.branch_id) {
      setValue("branch_id", onlyBranch);
    }
  }, [onlyBranch, setValue, values.branch_id]);

  const day = isFinanceDate(values.payment_date) ? values.payment_date : "";
  const obstacles = usePostingObstacles({
    financeApi,
    membership,
    posting: {
      day,
      currency: values.currency,
      ...(values.method === "cash" && branch ? { cashBranch: branch } : {}),
    },
    enabled: Boolean(day && day <= today && values.currency),
  });

  const balancesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "supplier-invoice-balances",
      values.supplier_id,
      values.currency,
      day,
      page,
    ),
    queryFn: ({ signal }) =>
      financeApi.listSupplierInvoiceBalances(
        membership,
        {
          supplier_id: values.supplier_id,
          currency: values.currency as "DOP" | "USD",
          status: "open",
          ...(day && day <= today ? { to: day } : {}),
          page,
        },
        signal,
      ),
    enabled: Boolean(values.supplier_id && values.currency),
    staleTime: 0,
  });

  useEffect(() => {
    const rows = balancesQuery.data?.data;
    if (!rows?.length) return;
    setLatestById((current) => {
      const next = { ...current };
      for (const row of rows) next[row.invoice_id] = row;
      return next;
    });
    setSettledIds((current) => {
      if (current.size === 0) return current;
      const next = new Set(current);
      for (const row of rows) {
        if (row.status === "open" && compareAmounts(row.balance, "0.00") > 0) {
          next.delete(row.invoice_id);
        }
      }
      return next;
    });
  }, [balancesQuery.data]);

  const initialInvoiceQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "supplier-invoice-balance-init",
      initialInvoiceId,
    ),
    queryFn: async ({ signal }) => {
      const res = await financeApi.listSupplierInvoiceBalances(
        membership,
        { invoice_id: initialInvoiceId },
        signal,
      );
      return res.data[0] ?? null;
    },
    enabled: Boolean(initialInvoiceId && prefilledId !== initialInvoiceId),
  });

  useEffect(() => {
    const inv = initialInvoiceQuery.data;
    if (!inv || prefilledId === inv.invoice_id) return;
    setPrefilledId(inv.invoice_id);
    if (!values.supplier_id) setValue("supplier_id", inv.supplier.id);
    if (!values.currency) setValue("currency", inv.currency);
    if (!scopedBranch && inv.branch_id && !values.branch_id) setValue("branch_id", inv.branch_id);
    if (inv.balance !== "0.00" && ownInvoiceRestriction(inv, userId) === null) {
      setLatestById((current) => ({ ...current, [inv.invoice_id]: inv }));
      setChosen((current) =>
        inv.invoice_id in current
          ? current
          : { ...current, [inv.invoice_id]: { invoice: inv, raw: inv.balance } },
      );
      if (!values.amount) setValue("amount", inv.balance);
    }
  }, [
    initialInvoiceQuery.data,
    prefilledId,
    scopedBranch,
    setValue,
    userId,
    values.amount,
    values.branch_id,
    values.currency,
    values.supplier_id,
  ]);

  if (
    scopedBranch === null &&
    (branchesQuery.isError || (branchesQuery.data && branches.length === 0))
  ) {
    return (
      <section className="editor catalog-editor" aria-label={copy.heading}>
        <StatePanel
          kind={branchesQuery.isError ? "error" : "empty"}
          title={
            branchesQuery.isError
              ? es.finance.receipts.form.branchesError
              : es.finance.receipts.form.noBranches
          }
          description={
            branchesQuery.isError
              ? branchesQuery.error.message
              : es.finance.receipts.form.noBranchesHelp
          }
          onRetry={() => void branchesQuery.refetch()}
        />
        <div className="actions catalog-form-actions">
          <Button onClick={onCancel}>{es.finance.actions.close}</Button>
        </div>
      </section>
    );
  }

  const parsedPayment = readAmount(values.amount);
  const paymentValid = "value" in parsedPayment;
  const allocatedAmounts = chosenEntries.map((item) => {
    const parsed = readAmount(item.raw);
    return "value" in parsed ? parsed.value : "0.00";
  });
  const allocatedTotal = sumAmounts(allocatedAmounts);
  const exceedsPayment = paymentValid && compareAmounts(allocatedTotal, parsedPayment.value) > 0;
  const advanceLeft =
    paymentValid && !exceedsPayment ? subtractAmount(parsedPayment.value, allocatedTotal) : null;

  function toggleInvoice(invoice: FinanceSupplierInvoiceBalance) {
    if (invoice.invoice_id in chosen) {
      setSettledIds((current) => {
        if (!current.has(invoice.invoice_id)) return current;
        const next = new Set(current);
        next.delete(invoice.invoice_id);
        return next;
      });
    }
    setChosen((current) => {
      if (invoice.invoice_id in current) {
        const next = { ...current };
        delete next[invoice.invoice_id];
        return next;
      }
      if (Object.keys(current).length >= MAX_ALLOCATIONS) return current;
      const used = sumAmounts(
        Object.values(current).map((item) => {
          const parsed = readAmount(item.raw);
          return "value" in parsed ? parsed.value : "0.00";
        }),
      );
      let suggested = invoice.balance;
      if (paymentValid && compareAmounts(parsedPayment.value, used) > 0) {
        const remaining = subtractAmount(parsedPayment.value, used);
        if (compareAmounts(remaining, invoice.balance) < 0) {
          suggested = remaining;
        }
      }
      return { ...current, [invoice.invoice_id]: { invoice, raw: suggested } };
    });
  }

  const invoiceColumns: readonly DataTableColumn<FinanceSupplierInvoiceBalance>[] = [
    {
      key: "invoice",
      header: copy.invoiceCol,
      isRowHeader: true,
      render: (inv) => (
        <div className="place-name-cell">
          <span>{invoiceTitle(inv)}</span>
          <span className="help">
            {formatCalendarDate(inv.invoice_date)}
            {inv.branch_id ? ` · ${inv.branch_id}` : ""}
          </span>
        </div>
      ),
    },
    {
      key: "total",
      header: copy.totalCol,
      align: "right",
      className: "tabular-amount",
      render: (inv) => formatAmount(inv.total_amount, inv.currency),
    },
    {
      key: "paid",
      header: copy.paidCol,
      align: "right",
      className: "tabular-amount",
      render: (inv) => formatAmount(inv.paid_amount, inv.currency),
    },
    {
      key: "pending",
      header: copy.pendingCol,
      align: "right",
      render: (inv) =>
        inv.pending_amount === "0.00" ? (
          formatAmount("0.00", inv.currency)
        ) : (
          <div className="place-name-cell application-left">
            <strong className="tabular-amount">
              {formatAmount(inv.pending_amount, inv.currency)}
            </strong>
            <span className="help">
              {copy.pendingWarning(formatAmount(inv.pending_amount, inv.currency))}
            </span>
          </div>
        ),
    },
    {
      key: "balance",
      header: copy.balanceCol,
      align: "right",
      className: "tabular-amount",
      render: (inv) => <strong>{formatAmount(inv.balance, inv.currency)}</strong>,
    },
    {
      key: "apply",
      header: copy.applyCol,
      render: (inv) => {
        const restricted = ownInvoiceRestriction(inv, userId);
        if (restricted) {
          return <span className="help">{restricted}</span>;
        }
        const latest = latestById[inv.invoice_id] ?? inv;
        const entry = chosen[inv.invoice_id];
        const selected = Boolean(entry);
        const atLimit = !selected && chosenEntries.length >= MAX_ALLOCATIONS;
        if (atLimit) {
          return <span className="help">{copy.limitReached}</span>;
        }
        const parsed = entry ? readAmount(entry.raw) : null;
        const rowSettled =
          Boolean(entry) &&
          (settledIds.has(inv.invoice_id) ||
            latest.status !== "open" ||
            compareAmounts(latest.balance, "0.00") <= 0);
        const rowError = !entry
          ? undefined
          : rowSettled
            ? copy.settledNoBalance
            : day && latest.invoice_date > day
              ? copy.futureInvoice
              : parsed && "error" in parsed
                ? parsed.error
                : parsed && compareAmounts(parsed.value, latest.balance) > 0
                  ? copy.missing.exceedsBalance
                  : undefined;
        const label = invoiceTitle(inv);
        return (
          <div className="place-name-cell">
            <label className="catalog-checkbox">
              <input
                type="checkbox"
                aria-label={`${es.finance.billing.list.choose} ${label}`}
                checked={selected}
                onChange={() => toggleInvoice(inv)}
              />
              <span>{es.finance.billing.list.choose}</span>
            </label>
            {entry && (
              <div className="field">
                <Input
                  className="amount-input"
                  aria-label={`${copy.applyCol} ${label}`}
                  inputMode="decimal"
                  value={entry.raw}
                  aria-invalid={Boolean(rowError)}
                  aria-describedby={rowError ? `alloc-err-${inv.invoice_id}` : undefined}
                  onChange={(e) =>
                    setChosen((current) => ({
                      ...current,
                      [inv.invoice_id]: { invoice: inv, raw: e.target.value },
                    }))
                  }
                />
                {rowError && (
                  <span id={`alloc-err-${inv.invoice_id}`} className="field-error" role="alert">
                    {rowError}
                  </span>
                )}
              </div>
            )}
          </div>
        );
      },
    },
  ];

  const resetOnScopeChange = () => {
    setChosen({});
    setLatestById({});
    setSettledIds(new Set());
    setPage(1);
  };

  function removeInvoice(invoiceId: string) {
    setSettledIds((current) => {
      if (!current.has(invoiceId)) return current;
      const next = new Set(current);
      next.delete(invoiceId);
      return next;
    });
    setChosen((current) => {
      if (!(invoiceId in current)) return current;
      const next = { ...current };
      delete next[invoiceId];
      return next;
    });
  }

  return (
    <CatalogEditorSection
      heading={copy.heading}
      mode="create"
      editingRecord={null}
      controller={controller as never}
      errorFallback={es.finance.errors.read}
      fetchLatest={() => Promise.reject(new Error(es.finance.errors.read))}
      buildConflictComparison={() => []}
      onReloadRecord={() => {}}
      focusHeadingOnMount
      extraFeedback={check.feedback(controller)}
    >
      {({ disabling }) => (
        <fieldset disabled={disabling || controller.uncertain} className="story-stack">
          <legend className="sr-only">{copy.heading}</legend>
          <p className="help">{copy.help}</p>
          <div className="catalog-form-grid">
            <div className="field">
              <SelectField
                label={copy.supplier}
                required
                error={errors.supplier_id?.message}
                options={[{ value: "", label: copy.choose }, ...suppliers]}
                {...register("supplier_id", { onChange: resetOnScopeChange })}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.method}
                required
                error={errors.method?.message}
                options={[
                  { value: "", label: copy.choose },
                  { value: "cash", label: paymentsCopy.methods.cash },
                  { value: "transfer", label: paymentsCopy.methods.transfer },
                ]}
                {...register("method")}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.branch}
                required
                disabled={scopedBranch !== null || branchesQuery.isPending}
                error={errors.branch_id?.message}
                options={[
                  ...(onlyBranch || scopedBranch ? [] : [{ value: "", label: copy.choose }]),
                  ...branches.map((b) => ({ value: b.branch_id, label: b.branch_id })),
                ]}
                {...register("branch_id")}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.currency}
                required
                error={errors.currency?.message}
                options={[
                  { value: "", label: copy.choose },
                  { value: "DOP", label: es.finance.billing.currencies.DOP },
                  { value: "USD", label: es.finance.billing.currencies.USD },
                ]}
                {...register("currency", { onChange: resetOnScopeChange })}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.date}
                type="date"
                required
                max={today}
                error={errors.payment_date?.message}
                {...register("payment_date", { onChange: () => setPage(1) })}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.amount}
                required
                inputMode="decimal"
                autoComplete="off"
                className="amount-input"
                hint={copy.amountHint}
                error={errors.amount?.message}
                {...register("amount")}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.reference}
                required={values.method === "transfer"}
                autoComplete="off"
                maxLength={120}
                hint={
                  values.method === "transfer"
                    ? copy.referenceRequiredHint
                    : copy.referenceOptionalHint
                }
                error={errors.reference?.message}
                {...register("reference")}
              />
            </div>
          </div>

          {obstacles.notice}

          <section className="story-stack" aria-label={copy.invoicesTitle}>
            {(!values.supplier_id || !values.currency) && <h3>{copy.invoicesTitle}</h3>}
            <p className="help">{copy.invoicesHint}</p>
            {!values.supplier_id || !values.currency ? (
              <p className="help">{copy.invoicesNeedSelection}</p>
            ) : (
              <DataTable
                title={copy.invoicesTitle}
                caption={copy.invoicesCaption}
                ariaLabel={copy.invoicesTitle}
                columns={invoiceColumns}
                rows={balancesQuery.data?.data ?? []}
                getRowKey={(inv) => inv.invoice_id}
                status={
                  balancesQuery.isPending ? "loading" : balancesQuery.isError ? "error" : "ready"
                }
                loadingTitle={copy.invoicesLoading}
                emptyTitle={copy.invoicesEmpty}
                errorDescription={balancesQuery.error?.message}
                onRetry={() => void balancesQuery.refetch()}
                pagination={
                  balancesQuery.data
                    ? {
                        page: balancesQuery.data.page,
                        hasMore: balancesQuery.data.has_more,
                        onPageChange: setPage,
                        disabled: balancesQuery.isFetching,
                      }
                    : undefined
                }
              />
            )}
          </section>

          {values.currency && (
            <div className="editor" role="status" aria-live="polite">
              <p>
                <strong>{copy.chosenCount(chosenEntries.length)}</strong>
              </p>
              <dl className="context-details amounts">
                <dt>{copy.summaryPayment}</dt>
                <dd>{paymentValid ? formatAmount(parsedPayment.value, values.currency) : "—"}</dd>
                <dt>{copy.summaryAllocated}</dt>
                <dd>{formatAmount(allocatedTotal, values.currency)}</dd>
                <dt>{copy.summaryAdvance}</dt>
                <dd>
                  <strong>
                    {advanceLeft !== null ? formatAmount(advanceLeft, values.currency) : "—"}
                  </strong>
                </dd>
              </dl>
              {exceedsPayment && (
                <p className="error" role="alert">
                  {copy.summaryExceeded}
                </p>
              )}
              {chosenEntries.length > 0 && (
                <ul className="reconciliation-items" aria-label={copy.chosenListLabel}>
                  {chosenEntries.map((item) => {
                    const latest = latestById[item.invoice.invoice_id] ?? item.invoice;
                    const parsed = readAmount(item.raw);
                    const isSettled =
                      settledIds.has(latest.invoice_id) ||
                      latest.status !== "open" ||
                      compareAmounts(latest.balance, "0.00") <= 0;
                    const itemError = isSettled
                      ? copy.settledNoBalance
                      : day && latest.invoice_date > day
                        ? copy.futureInvoice
                        : "error" in parsed
                          ? parsed.error
                          : compareAmounts(parsed.value, latest.balance) > 0
                            ? copy.missing.exceedsBalance
                            : undefined;
                    const label = invoiceTitle(latest);
                    return (
                      <li key={latest.invoice_id}>
                        <div className="place-name-cell">
                          <span>
                            <strong>{label}</strong> · {formatCalendarDate(latest.invoice_date)} ·{" "}
                            <span className="tabular-amount">
                              {"value" in parsed
                                ? formatAmount(parsed.value, values.currency)
                                : item.raw || "—"}
                            </span>
                          </span>
                          {itemError && <span className="field-error">{itemError}</span>}
                        </div>
                        <Button
                          aria-label={`${es.finance.suppliers.remove} ${label}`}
                          onClick={() => removeInvoice(latest.invoice_id)}
                        >
                          {es.finance.suppliers.remove}
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          <div className="status lab-notice">
            <p>
              <strong>{copy.beforeSendTitle}</strong>
            </p>
            <ul>
              <li>{copy.beforeSendNoPosting}</li>
              <li>{copy.beforeSendNoMoney}</li>
            </ul>
          </div>

          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              pending={controller.pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {copy.submit}
            </Button>
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}
