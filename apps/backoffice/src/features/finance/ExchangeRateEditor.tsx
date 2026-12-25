import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { FinanceApi, FinanceExchangeRate } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate, isValidCalendarDate } from "../../lib/calendar-date";
import { isRevisionConflictError } from "../../lib/server-errors";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import {
  describeRateStatus,
  explainedConflict,
  fieldError,
  formatExchangeRate,
  readExchangeRate,
} from "./finance-helpers";

const copy = es.finance.rates;

type RateValues = { rate_date: string; rate: string };
type RateBody = { rate_date: string; rate: string; expected_revision: number };

const allowedFields = new Set<keyof RateValues>(["rate_date", "rate"]);

type Props = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  /** Null proposes the rate of a day that has none. */
  rate: FinanceExchangeRate | null;
  initialDate: string;
  onSaved: (rate: FinanceExchangeRate) => void;
  onCancel: () => void;
  onReload: (rate: FinanceExchangeRate) => void;
};

/** Proposes or corrects a rate, or explains why it can no longer change. */
export function ExchangeRateEditor(props: Props) {
  const { financeApi, membership, rate, onCancel } = props;
  const mayBeUsed = rate?.status === "approved";
  // The contract does not mark a used rate. An entry in dollars always carries the rate of its own day, so the
  // entries of that day answer it before anyone types. Whatever this misses, the server still refuses.
  const usage = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "rate-usage", rate?.id ?? ""),
    queryFn: async ({ signal }) => {
      const day = rate?.rate_date;
      const { data } = await financeApi.listEntries(membership, { from: day, to: day }, signal);
      return data.some((entry) => entry.rate_id === rate?.id);
    },
    enabled: mayBeUsed,
    staleTime: 0,
  });

  if (rate && mayBeUsed && (usage.isPending || usage.data)) {
    return (
      <RateNotice
        heading={copy.editHeading(formatCalendarDate(rate.rate_date))}
        usedOn={usage.data ? rate.rate_date : null}
        onClose={onCancel}
      />
    );
  }
  return <ExchangeRateForm {...props} />;
}

function RateNotice({
  heading,
  usedOn,
  onClose,
}: {
  heading: string;
  usedOn: string | null;
  onClose: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section className="editor catalog-editor" aria-label={heading}>
      <div className="catalog-editor-header">
        <h2 ref={headingRef} tabIndex={-1}>
          {heading}
        </h2>
      </div>
      {usedOn ? (
        <>
          <p role="status">{copy.usedExplanation}</p>
          <p>
            <Link
              to="/app/finanzas/asientos"
              search={{ status: "all", from: usedOn, to: usedOn, journal: "", page: 1 }}
            >
              {copy.seeEntries}
            </Link>
          </p>
        </>
      ) : (
        <StatePanel kind="loading" title={copy.checkingUsage} />
      )}
      <div className="actions catalog-form-actions">
        <Button onClick={onClose}>{es.finance.actions.close}</Button>
      </div>
    </section>
  );
}

function ExchangeRateForm({
  financeApi,
  membership,
  csrfToken,
  rate,
  initialDate,
  onSaved,
  onCancel,
  onReload,
}: Props) {
  const mutation = useMutation({
    mutationFn: ({ rate_date, ...body }: RateBody & { operation_id: string }) =>
      rate
        ? financeApi.reviseExchangeRate(membership, csrfToken, rate.id, body)
        : financeApi.proposeExchangeRate(membership, csrfToken, {
            ...body,
            rate_date,
            expected_revision: 0,
          }),
  });

  const controller = useServerValidatedForm<RateValues, FinanceExchangeRate, RateBody>({
    defaultValues: { rate_date: rate?.rate_date ?? initialDate, rate: rate?.rate ?? "" },
    allowedFields,
    expectedRevision: rate?.revision ?? 0,
    prepareCommandPayload: ({ rate_date, rate: typed }) => {
      const reject = (field: keyof RateValues, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      if (!isValidCalendarDate(rate_date)) throw reject("rate_date", copy.validation.date);
      const read = readExchangeRate(typed);
      if ("error" in read) throw reject("rate", read.error);
      return { rate_date, rate: read.value, expected_revision: rate?.revision ?? 0 };
    },
    onSubmitCommand: async (payload, operationId) => {
      try {
        return await mutation.mutateAsync({ ...payload, operation_id: operationId });
      } catch (error) {
        if (!isRevisionConflictError(error)) throw error;
        if (!rate) throw fieldError("rate_date", copy.validation.dayTaken);
        // The same conflict covers a rate changed by someone else and one already used by an entry. If the
        // revision is still the one we sent, nobody changed it.
        const latest = await financeApi.getExchangeRate(membership, rate.id).catch(() => null);
        throw latest?.revision === rate.revision ? explainedConflict(copy.usedExplanation) : error;
      }
    },
    onSuccess: onSaved,
  });
  const {
    form: {
      register,
      watch,
      formState: { errors, isDirty },
    },
    pending,
  } = controller;
  useUnsavedChangesRegistry("finance-exchange-rate-editor", isDirty);

  const heading = rate ? copy.editHeading(formatCalendarDate(rate.rate_date)) : copy.proposeHeading;

  return (
    <CatalogEditorSection
      heading={heading}
      mode={rate ? "edit" : "create"}
      editingRecord={rate}
      controller={controller}
      errorFallback={es.finance.errors.read}
      fetchLatest={(id, signal) => financeApi.getExchangeRate(membership, id, signal)}
      buildConflictComparison={(latest) => [
        {
          label: copy.columns.rate,
          serverValue: formatExchangeRate(latest.rate),
          draftValue: formatExchangeRate(watch("rate").trim()),
        },
        {
          label: copy.columns.status,
          serverValue: describeRateStatus(latest.status),
          draftValue: describeRateStatus("proposed"),
        },
      ]}
      onReloadRecord={onReload}
      focusHeadingOnMount
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          {rate?.status === "approved" && (
            <p className="status lab-notice">{copy.approvalLostNotice}</p>
          )}
          <div className="catalog-form-grid">
            {!rate && (
              <div className="field">
                <FormField
                  label={copy.columns.date}
                  type="date"
                  required
                  hint={copy.dateHint}
                  error={errors.rate_date?.message}
                  {...register("rate_date")}
                />
              </div>
            )}
            <div className="field">
              <FormField
                label={copy.columns.rate}
                required
                inputMode="decimal"
                autoComplete="off"
                className="amount-input"
                hint={copy.rateHint}
                error={errors.rate?.message}
                {...register("rate")}
              />
            </div>
          </div>
          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              pending={pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {rate ? copy.saveCorrection : copy.propose}
            </Button>
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}
