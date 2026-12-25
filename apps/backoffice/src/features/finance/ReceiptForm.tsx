import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CircleAlert, RefreshCw, Search } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type {
  FinanceApi,
  FinanceDirectSale,
  FinanceReceipt,
  FinanceReceiptRequest,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import {
  explainedConflict,
  fieldError,
  formatAmount,
  readAmount,
  readPages,
} from "./finance-helpers";
import { useAgencyOptions } from "./finance-shared";
import { hasCardNumber, receiptBox } from "./receipt-helpers";
import { SelectField } from "./SelectField";

const copy = es.finance.receipts.form;
const receipts = es.finance.receipts;
const steps = es.finance.billing.preview.steps;

type Values = {
  customer: "agency" | "holder";
  agency_id: string;
  code: string;
  branch_id: string;
  method: "" | FinanceReceipt["method"];
  currency: "" | FinanceReceipt["currency"];
  amount: string;
  receipt_date: string;
  reference: string;
};
/** For each kind of customer, what is sent without the id of the attempt. */
type WithoutId<T> = T extends unknown ? Omit<T, "operation_id"> : never;
type Body = WithoutId<FinanceReceiptRequest>;
type Obstacle = keyof typeof copy.obstacles;
type Props = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  onSaved: (receipt: Pick<FinanceReceipt, "id" | "number" | "amount" | "currency">) => void;
  onCancel: () => void;
};

const allowedFields = new Set<keyof Values>([
  "agency_id",
  "code",
  "branch_id",
  "method",
  "currency",
  "amount",
  "receipt_date",
  "reference",
]);

/** What prevents posting on a day: its month is not open or, in dollars, it has no approved rate. */
async function readObstacles(
  financeApi: FinanceApi,
  membership: Membership,
  day: string,
  currency: string,
  signal?: AbortSignal,
): Promise<readonly Obstacle[]> {
  const month = day.slice(0, 7);
  const [periods, rates] = await Promise.all([
    readPages(
      (page) => financeApi.listPeriods(membership, { page }, signal),
      (period) => period.month <= month,
    ),
    currency === "USD"
      ? financeApi.listExchangeRates(membership, { from: day, to: day, status: "approved" }, signal)
      : null,
  ]);
  return [
    ...(periods.some((period) => period.month === month && period.status === "open")
      ? []
      : (["period_not_open"] as const)),
    ...(rates && rates.data.length === 0 ? (["rate_missing"] as const) : []),
  ];
}

export function ReceiptForm({ financeApi, membership, csrfToken, onSaved, onCancel }: Props) {
  const [today] = useBusinessToday();
  const customerId = useId();
  const [sale, setSale] = useState<FinanceDirectSale | null>(null);
  /** Id of the last attempt, which is also the id of its receipt if it was registered. */
  const attemptRef = useRef("");
  const branchesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
  });
  const branches = branchesQuery.data ?? [];
  const onlyBranch = branches.length === 1 ? branches[0].branch_id : "";

  const mutation = useMutation({
    mutationFn: (vars: FinanceReceiptRequest) =>
      financeApi.registerReceipt(membership, csrfToken, vars),
  });
  const search = useMutation({
    mutationFn: (code: string) => financeApi.findDirectSale(membership, code),
  });
  const check = useMutation({
    mutationFn: (id: string) => financeApi.getReceipt(membership, id),
  });

  const controller = useServerValidatedForm<Values, Parameters<typeof onSaved>[0], Body>({
    defaultValues: {
      customer: "agency",
      agency_id: "",
      code: "",
      branch_id: "",
      method: "",
      currency: "",
      amount: "",
      receipt_date: today,
      reference: "",
    },
    allowedFields,
    prepareCommandPayload: (values) => {
      const reject = (field: keyof Values, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      const agency = values.customer === "agency";
      if (agency && !values.agency_id) throw reject("agency_id", copy.missing.agency);
      if (!agency && !sale) throw reject("code", copy.missing.sale);
      const branch_id = values.branch_id || onlyBranch;
      if (!branch_id) throw reject("branch_id", copy.missing.branch);
      if (!values.method) throw reject("method", copy.missing.method);
      if (!values.currency) throw reject("currency", copy.missing.currency);
      const amount = readAmount(values.amount);
      if ("error" in amount) throw reject("amount", amount.error);
      if (!isFinanceDate(values.receipt_date)) throw reject("receipt_date", copy.missing.date);
      if (values.receipt_date > today) throw reject("receipt_date", copy.missing.future);
      const reference = values.reference.replace(/\s+/g, " ").trim();
      if (!reference && values.method !== "cash") throw reject("reference", copy.missing.reference);
      if (hasCardNumber(reference)) throw reject("reference", copy.missing.card);
      const body = {
        expected_revision: 0 as const,
        branch_id,
        method: values.method,
        currency: values.currency,
        amount: amount.value,
        receipt_date: values.receipt_date,
        ...(reference ? { reference } : {}),
      };
      return sale && !agency
        ? { ...body, reservation_id: sale.reservation_id }
        : { ...body, agency_id: values.agency_id };
    },
    onSubmitCommand: async (body, operationId) => {
      attemptRef.current = operationId;
      check.reset();
      try {
        return await mutation.mutateAsync({ ...body, operation_id: operationId });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 409) throw error;
        // A general conflict does not say why, so the usual reasons are read again.
        const known = (["rate_missing", "period_not_open"] as const).filter(
          (code) => code === error.code,
        );
        const found =
          known.length > 0
            ? known
            : await readObstacles(financeApi, membership, body.receipt_date, body.currency).catch(
                () => [],
              );
        void obstaclesQuery.refetch();
        throw found.length > 0
          ? fieldError("receipt_date", found.map((item) => copy.obstacles[item]).join(" "))
          : explainedConflict(copy.conflict);
      }
    },
    onSuccess: onSaved,
  });
  const {
    register,
    watch,
    setValue,
    clearErrors,
    setError,
    setFocus,
    formState: { errors, isDirty },
  } = controller.form;
  useUnsavedChangesRegistry("finance-receipt-editor", isDirty);
  const values = watch();
  const agencies = useAgencyOptions(membership, values.agency_id);
  const branch = values.branch_id || onlyBranch;
  useEffect(() => {
    if (onlyBranch) setValue("branch_id", onlyBranch);
  }, [onlyBranch, setValue]);

  const day = isFinanceDate(values.receipt_date) ? values.receipt_date : "";
  const obstaclesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-obstacles", day, values.currency),
    queryFn: ({ signal }) => readObstacles(financeApi, membership, day, values.currency, signal),
    enabled: day !== "" && day <= today,
    // Another person may approve the rate or open the month while the form waits.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const obstacles = obstaclesQuery.data ?? [];

  const amount = readAmount(values.amount);
  // The server only knows the code as it is printed.
  const code = values.code.trim().toUpperCase();

  async function searchSale() {
    clearErrors("code");
    setSale(null);
    if (!code) {
      setError("code", { message: copy.missing.code });
      setFocus("code");
      return;
    }
    try {
      setSale(await search.mutateAsync(code));
    } catch (error) {
      const missing = error instanceof ApiRequestError && [404, 422].includes(error.status);
      setError("code", {
        message: missing || !(error instanceof Error) ? copy.saleNotFound : error.message,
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

  const verified =
    check.error instanceof ApiRequestError && check.error.status === 404
      ? copy.check.missing
      : check.error?.message;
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
      extraFeedback={
        controller.uncertain && (
          <div className="status lab-notice">
            <p>{copy.check.hint}</p>
            <div className="actions">
              <Button
                pending={check.isPending}
                pendingLabel={copy.check.pending}
                disabled={controller.pending}
                onClick={() =>
                  check.mutate(attemptRef.current, { onSuccess: (receipt) => onSaved(receipt) })
                }
              >
                <Search aria-hidden="true" />
                {copy.check.action}
              </Button>
            </div>
            {verified && <p role="status">{verified}</p>}
          </div>
        )
      }
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{copy.heading}</legend>
          <p className="help">{copy.help}</p>
          <div className="catalog-form-grid">
            <div className="field">
              <SelectField
                id={customerId}
                label={copy.customer}
                options={[
                  { value: "agency", label: copy.customers.agency },
                  { value: "holder", label: copy.customers.holder },
                ]}
                {...register("customer", {
                  onChange: () => clearErrors(["agency_id", "code"]),
                })}
              />
            </div>
            {values.customer === "agency" ? (
              <div className="field">
                <SelectField
                  label={copy.agency}
                  required
                  error={errors.agency_id?.message}
                  options={[{ value: "", label: copy.choose }, ...agencies.options]}
                  {...register("agency_id")}
                />
                {agencies.notice}
              </div>
            ) : (
              <div className="field">
                <FormField
                  label={copy.code}
                  required
                  autoComplete="off"
                  maxLength={32}
                  hint={copy.codeHint}
                  error={errors.code?.message}
                  {...register("code", { onChange: () => setSale(null) })}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    void searchSale();
                  }}
                />
                <div className="actions">
                  <Button
                    pending={search.isPending}
                    pendingLabel={copy.searching}
                    onClick={() => void searchSale()}
                  >
                    <Search aria-hidden="true" />
                    {copy.search}
                  </Button>
                </div>
                <p role="status">
                  {sale && copy.saleFound(sale.reservation_code, sale.holder_name)}
                </p>
              </div>
            )}
            <div className="field">
              <SelectField
                label={receipts.filters.branch}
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
                label={receipts.columns.method}
                required
                error={errors.method?.message}
                options={[
                  { value: "", label: copy.choose },
                  ...(["cash", "transfer", "terminal"] as const).map((value) => ({
                    value,
                    label: receipts.methods[value],
                  })),
                ]}
                {...register("method")}
              />
            </div>
            <div className="field">
              <SelectField
                label={es.finance.billing.filters.currency}
                required
                error={errors.currency?.message}
                options={[
                  { value: "", label: copy.choose },
                  { value: "DOP", label: es.finance.billing.currencies.DOP },
                  { value: "USD", label: es.finance.billing.currencies.USD },
                ]}
                {...register("currency")}
              />
            </div>
            <div className="field">
              <FormField
                label={receipts.columns.amount}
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
                error={errors.receipt_date?.message}
                {...register("receipt_date")}
              />
            </div>
            <div className="field">
              <FormField
                label={receipts.reference}
                required={values.method !== "" && values.method !== "cash"}
                autoComplete="off"
                maxLength={120}
                hint={values.method === "cash" ? copy.referenceCash : copy.referenceHint}
                error={errors.reference?.message}
                {...register("reference")}
              />
            </div>
          </div>
          {obstacles.length > 0 && (
            <div role="status">
              <p>{copy.obstaclesTitle(formatCalendarDate(day))}</p>
              <ul className="finance-obstacles">
                {obstacles.map((obstacle) => (
                  <li key={obstacle}>
                    <CircleAlert aria-hidden="true" />
                    <span>{copy.obstacles[obstacle]}</span>
                    {obstacle === "rate_missing" ? (
                      <Link
                        to="/app/finanzas"
                        search={{ status: "all", from: day, to: day, journal: "", page: 1 }}
                        target="_blank"
                      >
                        {steps.rate_missing} {copy.newTab}
                      </Link>
                    ) : (
                      <Link to="/app/finanzas/meses" target="_blank">
                        {steps.period_not_open} {copy.newTab}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
              <p className="help">{copy.keeps}</p>
              <div className="actions">
                <Button
                  disabled={obstaclesQuery.isFetching}
                  onClick={() => void obstaclesQuery.refetch()}
                >
                  <RefreshCw aria-hidden="true" />
                  {copy.checkAgain}
                </Button>
              </div>
            </div>
          )}
          <p role="status">
            {branch && values.method && values.currency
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
