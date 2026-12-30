import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useRef, useState } from "react";
import type {
  FinancePayableService,
  FinanceSupplierInvoice,
  FinanceSupplierInvoiceRequest,
} from "../../api/finance-api";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { useErrorFocus } from "../operations/use-error-focus";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { useAttemptCheck } from "./attempt-check";
import {
  explainedConflict,
  fieldError,
  formatAmount,
  readAmount,
  sumAmounts,
} from "./finance-helpers";
import { PagedTable } from "./finance-shared";
import { usePostingObstacles } from "./posting-obstacles";
import {
  difference,
  InvoiceLink,
  type SupplierProps,
  serviceCell,
  serviceName,
} from "./supplier-shared";

const copy = es.finance.suppliers;
export type AgreedService = FinancePayableService & {
  currency: "DOP" | "USD";
  committed_amount: string;
  cost_revision: number;
};
type Values = { number: string; invoice_date: string; without_document: boolean; reason: string };
type Body = Omit<FinanceSupplierInvoiceRequest, "operation_id">;

function compare(chosen: AgreedService[], amounts: Record<string, string>) {
  const rows = chosen.map((service) => {
    const raw = amounts[service.service_id] ?? service.committed_amount;
    const parsed = readAmount(raw, { allowZero: true });
    return {
      ...service,
      raw,
      amount: "value" in parsed ? parsed.value : null,
      error: "error" in parsed ? parsed.error : undefined,
      no_show: service.execution_status === "no_show",
    };
  });
  const needsReview = rows.some(
    (row) => row.no_show || (row.amount !== null && row.amount !== row.committed_amount),
  );
  const total = sumAmounts(rows.map((row) => row.amount ?? "0.00"));
  const committed = sumAmounts(chosen.map((s) => s.committed_amount));
  const check = readAmount(total);
  const limit = readAmount(committed, { allowZero: true });
  const invalid = rows.some((r) => r.error)
    ? es.finance.amount.format
    : "error" in check
      ? check.error
      : "error" in limit
        ? limit.error
        : null;
  return { rows, total, committed, needsReview, invalid };
}

export function useSupplierDraft(
  { financeApi, membership, csrfToken, headingRef }: SupplierProps,
  editor: RefObject<HTMLHeadingElement | null>,
) {
  const [today] = useBusinessToday();
  const client = useQueryClient();
  const [chosen, setChosen] = useState<AgreedService[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<FinanceSupplierInvoice | null>(null);
  const savedRef = useRef<HTMLParagraphElement>(null);
  const first = chosen[0];
  const review = compare(chosen, amounts);
  const currency = first?.currency;
  const refresh = () =>
    void client.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const clear = () => {
    setChosen([]);
    setAmounts({});
    controller.form.reset({ ...defaults, invoice_date: today });
    controller.resetFeedback();
    controller.resetIdempotency();
    refresh();
    window.setTimeout(() => (savedRef.current ?? headingRef?.current)?.focus(), 0);
  };
  const done = (invoice: FinanceSupplierInvoice) => {
    setSaved(invoice);
    clear();
  };
  const check = useAttemptCheck({
    read: (id) => financeApi.getSupplierInvoice(membership, id),
    onFound: done,
    copy: copy.check,
  });
  const mutation = useMutation({
    mutationFn: (body: FinanceSupplierInvoiceRequest) =>
      financeApi.registerSupplierInvoice(membership, csrfToken, body),
  });
  const defaults = { invoice_date: today, number: "", without_document: false, reason: "" };
  const controller = useServerValidatedForm<Values, FinanceSupplierInvoice, Body>({
    defaultValues: defaults,
    allowedFields: new Set(["number", "invoice_date", "reason"] as const),
    prepareCommandPayload: (values) => {
      if (!first || review.invalid) throw explainedConflict(review.invalid ?? copy.add);
      const number = values.number.replace(/\p{Cf}/gu, "").trim();
      const reason = values.reason
        .replace(/\p{Cf}/gu, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!values.without_document && !number) throw fieldError("number", copy.missingNumber);
      if (!isFinanceDate(values.invoice_date) || values.invoice_date > today)
        throw fieldError("invoice_date", copy.missingDate);
      const needsReason = values.without_document || review.needsReview;
      if (needsReason && !reason) throw fieldError("reason", copy.reason);
      return {
        expected_revision: 0,
        supplier_id: first.supplier.id,
        currency: first.currency,
        invoice_date: values.invoice_date,
        total_amount: review.total,
        ...(values.without_document ? { without_document: true as const } : { number }),
        ...(needsReason ? { reason } : {}),
        lines: review.rows.map(({ service_id, amount, cost_revision, no_show }) => {
          if (amount === null) throw explainedConflict(es.finance.amount.format);
          return { service_id, amount, cost_revision, no_show };
        }),
      };
    },
    onSubmitCommand: async (body, operation_id) => {
      check.begin(operation_id);
      try {
        return await mutation.mutateAsync({ ...body, operation_id });
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 409) {
          const code = error.code;
          if (code === "invoice_number_repeated") throw fieldError("number", copy.conflicts[code]);
          if (code === "service_changed" || code === "service_invoiced") {
            refresh();
            throw explainedConflict(copy.conflicts[code]);
          }
          throw await obstacles.explain(
            error,
            { day: body.invoice_date, currency: body.currency },
            "invoice_date",
            copy.conflict,
          );
        }
        throw error;
      }
    },
    onSuccess: done,
  });
  const {
    register,
    watch,
    formState: { errors, submitCount, isDirty },
  } = controller.form;
  const values = watch();
  const needsReason = review.needsReview || values.without_document;
  const locked = controller.pending || controller.uncertain;
  const unsaved = useUnsavedChangesRegistry(
    "supplier-invoice",
    Boolean(first) || isDirty || locked,
  );
  const body = useErrorFocus<HTMLDivElement>(submitCount);
  const day = values.invoice_date;
  const obstacles = usePostingObstacles({
    financeApi,
    membership,
    posting: { day, currency },
    enabled: Boolean(first) && !needsReason && isFinanceDate(day) && day <= today,
  });
  const toggle = (service: AgreedService) => {
    setSaved(null);
    setChosen((current) =>
      current.some((s) => s.service_id === service.service_id)
        ? current.filter((s) => s.service_id !== service.service_id)
        : [...current, service],
    );
  };
  return {
    chosen,
    toggle,
    locked,
    notice: saved && (
      <p ref={savedRef} tabIndex={-1} role="status" className="status lab-notice">
        {saved.status === "pending"
          ? copy.proposed
          : saved.status === "registered"
            ? copy.saved
            : copy.status[saved.status]}{" "}
        <InvoiceLink id={saved.id}>{copy.see}</InvoiceLink>
      </p>
    ),
    editor: (first || isDirty) && (
      <section className="editor catalog-editor" aria-label={copy.form}>
        <h2 ref={editor} tabIndex={-1}>
          {copy.form}
          {first && ` · ${first.supplier.name} · ${currency}`}
        </h2>
        <div ref={body}>
          <ValidatedForm
            controller={controller}
            className="story-stack"
            extraFeedback={check.feedback(controller)}
          >
            <fieldset disabled={locked} className="story-stack">
              <legend className="sr-only">{copy.form}</legend>
              <div className="catalog-form-grid">
                <div className="field">
                  <FormField
                    label={copy.number}
                    maxLength={60}
                    disabled={values.without_document}
                    required={!values.without_document}
                    error={values.without_document ? undefined : errors.number?.message}
                    {...register("number")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={copy.date}
                    type="date"
                    max={today}
                    required
                    error={errors.invoice_date?.message}
                    {...register("invoice_date")}
                  />
                </div>
                <label className="catalog-checkbox">
                  <input type="checkbox" {...register("without_document")} />
                  {copy.without}
                </label>
              </div>
              {first && (
                <>
                  <PagedTable
                    title={copy.selection(chosen.length)}
                    caption={copy.charged}
                    rows={review.rows}
                    getRowKey={(s) => s.service_id}
                    status="ready"
                    emptyTitle={copy.add}
                    columns={[
                      {
                        key: "service",
                        header: copy.service,
                        isRowHeader: true,
                        render: serviceCell,
                      },
                      {
                        key: "committed",
                        header: copy.committed,
                        render: (s) => formatAmount(s.committed_amount, currency),
                      },
                      {
                        key: "amount",
                        header: copy.charged,
                        render: (s) => (
                          <div className="field">
                            <Input
                              className="amount-input"
                              aria-label={`${copy.charged} ${serviceName(s)}`}
                              inputMode="decimal"
                              value={s.raw}
                              required
                              aria-invalid={!!s.error}
                              aria-describedby={s.error ? `error-${s.service_id}` : undefined}
                              onChange={(e) =>
                                setAmounts({ ...amounts, [s.service_id]: e.target.value })
                              }
                            />
                            {s.error && (
                              <span id={`error-${s.service_id}`} className="field-error">
                                {s.error}
                              </span>
                            )}
                          </div>
                        ),
                      },
                      {
                        key: "difference",
                        header: copy.difference,
                        render: (s) =>
                          s.amount ? difference(s.amount, s.committed_amount, currency) : "—",
                      },
                      {
                        key: "actions",
                        header: es.finance.actions.column,
                        render: (s) => (
                          <Button
                            aria-label={`${copy.remove} ${serviceName(s)}`}
                            onClick={() => toggle(s)}
                          >
                            {copy.remove}
                          </Button>
                        ),
                      },
                    ]}
                  />
                  <div role="status">
                    {review.invalid ? (
                      <p className="error">{review.invalid}</p>
                    ) : (
                      <>
                        <p>
                          {copy.committed} · {formatAmount(review.committed, currency)}
                        </p>
                        <p>
                          <strong>
                            {copy.total} · {formatAmount(review.total, currency)}
                          </strong>
                        </p>
                        <p>{needsReason ? copy.needsApproval : copy.exact}</p>
                      </>
                    )}
                  </div>
                  {needsReason ? (
                    <div className="field">
                      <FormField
                        label={es.finance.reason.label}
                        maxLength={500}
                        required
                        hint={copy.reason}
                        error={errors.reason?.message}
                        {...register("reason")}
                      />
                    </div>
                  ) : (
                    obstacles.notice
                  )}
                </>
              )}
              <div className="actions">
                <Button onClick={() => unsaved.requestLeaveConfirmation(clear)}>
                  {es.catalog.actions.cancelForm}
                </Button>
                {first && (
                  <Button
                    variant="primary"
                    type="submit"
                    pending={controller.pending}
                    disabled={!!review.invalid}
                  >
                    {needsReason ? copy.propose : copy.submit}
                  </Button>
                )}
              </div>
            </fieldset>
          </ValidatedForm>
        </div>
      </section>
    ),
  };
}
