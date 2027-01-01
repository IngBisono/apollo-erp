import { useMutation, useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useEffect, useState } from "react";
import type {
  FinanceApi,
  FinanceDirectSale,
  FinanceExpense,
  FinanceExpenseCategory,
  FinanceExpenseRequest,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { EXPENSE_CATEGORIES, isFinanceDate } from "../../lib/url-filters";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { useAttemptCheck } from "./attempt-check";
import { fieldError, formatAmount, readAmount } from "./finance-helpers";
import { usePostingObstacles } from "./posting-obstacles";
import { receiptBox } from "./receipt-helpers";
import { SelectField } from "./SelectField";

const copy = es.finance.expenses.form;
const expensesCopy = es.finance.expenses;

type Values = {
  branch_id: string;
  method: FinanceExpense["method"];
  currency: FinanceExpense["currency"];
  amount: string;
  expense_date: string;
  category: "" | FinanceExpenseCategory;
  description: string;
  recipient: string;
  code: string;
  receipt_mode: "with" | "without";
  merchant: string;
  receipt_number: string;
  no_receipt_reason: string;
};

type Body = Omit<FinanceExpenseRequest, "operation_id">;
export type SavedExpense = Pick<FinanceExpense, "id" | "number" | "amount" | "currency">;

type Props = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  onSaved: (expense: SavedExpense) => void;
  onCancel: () => void;
};

const allowedFields = new Set<keyof Values>([
  "branch_id",
  "method",
  "currency",
  "amount",
  "expense_date",
  "category",
  "description",
  "recipient",
  "code",
  "merchant",
  "receipt_number",
  "no_receipt_reason",
]);

export function ExpenseForm({ financeApi, membership, csrfToken, onSaved, onCancel }: Props) {
  const [today] = useBusinessToday();
  const [reservation, setReservation] = useState<FinanceDirectSale | null>(null);
  const branchesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
  });
  const branches = branchesQuery.data ?? [];
  const onlyBranch = branches.length === 1 ? branches[0].branch_id : "";

  const mutation = useMutation({
    mutationFn: (vars: FinanceExpenseRequest) =>
      financeApi.registerExpense(membership, csrfToken, vars),
  });
  const search = useMutation({
    mutationFn: (code: string) => financeApi.findExpenseReservation(membership, code),
  });
  const check = useAttemptCheck<SavedExpense>({
    read: (id) => financeApi.getExpense(membership, id),
    onFound: onSaved,
    copy: copy.check,
  });

  const controller = useServerValidatedForm<Values, SavedExpense, Body>({
    defaultValues: {
      branch_id: membership.scope.branch_id ?? "",
      method: "cash",
      currency: "DOP",
      amount: "",
      expense_date: today,
      category: "",
      description: "",
      recipient: "",
      code: "",
      receipt_mode: "with",
      merchant: "",
      receipt_number: "",
      no_receipt_reason: "",
    },
    allowedFields,
    prepareCommandPayload: (values) => {
      const reject = (field: keyof Values, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      const branch_id = values.branch_id || onlyBranch;
      if (!branch_id) throw reject("branch_id", copy.missing.branch);
      if (!values.method) throw reject("method", copy.missing.method);
      if (!values.currency) throw reject("currency", copy.missing.currency);
      const amount = readAmount(values.amount);
      if ("error" in amount) throw reject("amount", amount.error);
      if (!isFinanceDate(values.expense_date)) throw reject("expense_date", copy.missing.date);
      if (values.expense_date > today) throw reject("expense_date", copy.missing.future);
      if (!values.category) throw reject("category", copy.missing.category);
      const description = values.description.replace(/\s+/g, " ").trim();
      if (values.category === "other" && !description) {
        throw reject("description", copy.missing.description);
      }
      const recipient = values.recipient.replace(/\s+/g, " ").trim();
      if (!recipient) throw reject("recipient", copy.missing.recipient);
      if (values.code.trim() && !reservation) {
        throw reject("code", copy.missing.searchReservation);
      }

      let receiptFields:
        | { merchant: string; receipt_number: string }
        | { no_receipt_reason: string };
      if (values.receipt_mode === "with") {
        const merchant = values.merchant.replace(/\s+/g, " ").trim();
        if (!merchant) throw reject("merchant", copy.missing.merchant);
        const receipt_number = values.receipt_number.replace(/\s+/g, " ").trim();
        if (!receipt_number) throw reject("receipt_number", copy.missing.receiptNumber);
        receiptFields = { merchant, receipt_number };
      } else {
        const no_receipt_reason = values.no_receipt_reason.replace(/\s+/g, " ").trim();
        if (!no_receipt_reason) throw reject("no_receipt_reason", copy.missing.noReceiptReason);
        receiptFields = { no_receipt_reason };
      }

      return {
        expected_revision: 0,
        branch_id,
        method: values.method,
        currency: values.currency,
        amount: amount.value,
        expense_date: values.expense_date,
        category: values.category,
        ...(description ? { description } : {}),
        recipient,
        ...(reservation ? { reservation_id: reservation.reservation_id } : {}),
        ...receiptFields,
      };
    },
    onSubmitCommand: async (body, operationId) => {
      check.begin(operationId);
      try {
        return await mutation.mutateAsync({ ...body, operation_id: operationId });
      } catch (error) {
        if (error instanceof ApiRequestError && error.code === "cash_insufficient") {
          throw fieldError("amount", copy.insufficient);
        }
        if (error instanceof ApiRequestError && error.code === "expense_receipt_repeated") {
          throw fieldError("receipt_number", copy.receiptRepeated);
        }
        throw await obstacles.explain(
          error,
          {
            day: body.expense_date,
            currency: body.currency,
            ...(body.method === "cash" ? { cashBranch: body.branch_id } : {}),
          },
          "expense_date",
          copy.conflict,
        );
      }
    },
    onSuccess: onSaved,
  });

  const {
    register,
    watch,
    setValue,
    getValues,
    clearErrors,
    setError,
    setFocus,
    formState: { errors, isDirty },
  } = controller.form;
  useUnsavedChangesRegistry("finance-expense-editor", isDirty);
  const values = watch();
  const branch = values.branch_id || onlyBranch;
  useEffect(() => {
    if (onlyBranch && !getValues("branch_id")) setValue("branch_id", onlyBranch);
  }, [onlyBranch, getValues, setValue]);

  const day = isFinanceDate(values.expense_date) ? values.expense_date : "";
  const obstacles = usePostingObstacles({
    financeApi,
    membership,
    posting: {
      day,
      currency: values.currency,
      ...(values.method === "cash" && branch ? { cashBranch: branch } : {}),
    },
    enabled: day !== "" && day <= today,
  });

  const amount = readAmount(values.amount);
  const code = values.code.trim().toUpperCase();

  async function searchReservation() {
    clearErrors("code");
    setReservation(null);
    if (!code) {
      setError("code", { message: copy.missing.code });
      setFocus("code");
      return;
    }
    try {
      setReservation(await search.mutateAsync(code));
    } catch (error) {
      const missing = error instanceof ApiRequestError && [404, 422].includes(error.status);
      const notFoundMessage =
        membership.scope.branch_id === null
          ? copy.reservationNotFound
          : copy.reservationNotFoundBranch;
      setError("code", {
        message: missing || !(error instanceof Error) ? notFoundMessage : error.message,
      });
      setFocus("code");
    }
  }

  if (branchesQuery.isError || (branchesQuery.data && branches.length === 0)) {
    return (
      <section className="editor catalog-editor" aria-label={copy.heading}>
        <StatePanel
          kind={branchesQuery.isError ? "error" : "empty"}
          title={branchesQuery.isError ? copy.branchesError : copy.noBranches}
          description={branchesQuery.isError ? branchesQuery.error.message : copy.noBranchesHelp}
          onRetry={() => void branchesQuery.refetch()}
        />
        <div className="actions catalog-form-actions">
          <Button onClick={onCancel}>{es.finance.actions.close}</Button>
        </div>
      </section>
    );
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
        <fieldset disabled={disabling}>
          <legend className="sr-only">{copy.heading}</legend>
          <p className="help">{copy.help}</p>
          <div className="catalog-form-grid">
            <div className="field">
              <SelectField
                label={copy.branch}
                required
                disabled={branchesQuery.isPending}
                error={errors.branch_id?.message}
                options={[
                  ...(onlyBranch ? [] : [{ value: "", label: copy.choose }]),
                  ...branches.map(({ branch_id }) => ({ value: branch_id, label: branch_id })),
                ]}
                {...register("branch_id")}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.method}
                required
                error={errors.method?.message}
                options={[
                  { value: "cash", label: expensesCopy.methods.cash },
                  { value: "transfer", label: expensesCopy.methods.transfer },
                ]}
                {...register("method")}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.currency}
                required
                error={errors.currency?.message}
                options={[
                  { value: "DOP", label: es.finance.billing.currencies.DOP },
                  { value: "USD", label: es.finance.billing.currencies.USD },
                ]}
                {...register("currency")}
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
                label={copy.date}
                type="date"
                required
                max={today}
                hint={copy.dateHint}
                error={errors.expense_date?.message}
                {...register("expense_date")}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.category}
                required
                error={errors.category?.message}
                options={[
                  { value: "", label: copy.choose },
                  ...EXPENSE_CATEGORIES.map((value) => ({
                    value,
                    label: expensesCopy.categories[value],
                  })),
                ]}
                {...register("category", {
                  onChange: () => clearErrors("description"),
                })}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.recipient}
                required
                autoComplete="off"
                maxLength={120}
                hint={copy.recipientHint}
                error={errors.recipient?.message}
                {...register("recipient")}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.description}
                required={values.category === "other"}
                autoComplete="off"
                maxLength={200}
                hint={
                  values.category === "other"
                    ? copy.descriptionRequiredHint
                    : copy.descriptionOptionalHint
                }
                error={errors.description?.message}
                {...register("description")}
              />
            </div>
            <div className="field">
              <SelectField
                label={copy.receiptMode}
                required
                options={[
                  { value: "with", label: copy.receiptModes.with },
                  { value: "without", label: copy.receiptModes.without },
                ]}
                {...register("receipt_mode", {
                  onChange: () => clearErrors(["merchant", "receipt_number", "no_receipt_reason"]),
                })}
              />
            </div>
            {values.receipt_mode === "with" ? (
              <>
                <div className="field">
                  <FormField
                    label={copy.merchant}
                    required
                    autoComplete="off"
                    maxLength={120}
                    hint={copy.merchantHint}
                    error={errors.merchant?.message}
                    {...register("merchant")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={copy.receiptNumber}
                    required
                    autoComplete="off"
                    maxLength={60}
                    hint={copy.receiptNumberHint}
                    error={errors.receipt_number?.message}
                    {...register("receipt_number")}
                  />
                </div>
              </>
            ) : (
              <div className="field">
                <FormField
                  label={copy.noReceiptReason}
                  required
                  autoComplete="off"
                  maxLength={500}
                  hint={copy.noReceiptReasonHint}
                  error={errors.no_receipt_reason?.message}
                  {...register("no_receipt_reason")}
                />
              </div>
            )}
            <div className="field">
              <FormField
                label={copy.reservationCode}
                autoComplete="off"
                maxLength={32}
                hint={copy.reservationHint}
                error={errors.code?.message}
                {...register("code", { onChange: () => setReservation(null) })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  void searchReservation();
                }}
              />
              <div className="actions">
                <Button
                  pending={search.isPending}
                  pendingLabel={copy.searchingReservation}
                  onClick={() => void searchReservation()}
                >
                  <Search aria-hidden="true" />
                  {copy.searchReservation}
                </Button>
                {reservation && (
                  <Button
                    onClick={() => {
                      setReservation(null);
                      setValue("code", "");
                      clearErrors("code");
                    }}
                  >
                    <X aria-hidden="true" />
                    {copy.clearReservation}
                  </Button>
                )}
              </div>
              <p role="status">
                {reservation &&
                  copy.reservationFound(reservation.reservation_code, reservation.holder_name)}
              </p>
            </div>
          </div>
          {obstacles.notice}
          <p role="status">
            {branch
              ? copy.goesTo(
                  "error" in amount ? "" : formatAmount(amount.value, values.currency),
                  receiptBox({
                    method: values.method,
                    currency: values.currency,
                    branch_id: branch,
                  }),
                )
              : copy.goesToHint}
          </p>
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
