import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationService } from "../../api/operations-api";
import type { ServiceCost, ServiceCostOption, ServiceCostsApi } from "../../api/service-costs-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isUncertainWriteOutcome } from "../../lib/idempotency";
import { ApiRequestError, isRevisionConflictError } from "../../lib/server-errors";
import { formatAmount } from "../finance/finance-helpers";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { formatOperationDateHeading, validateReasonDraft } from "./operations-helpers";
import { canHaveSupplierRate, supplierRatesSearch } from "./service-costs-helpers";
import { useErrorFocus } from "./use-error-focus";

const copy = es.operations.costs;
const texts = copy.choice;

type Values = { rate_id: string; reason: string };
type Choice = { rate_id: string; reason: string | null; expected_revision: number };

const allowedFields = new Set<keyof Values>(["rate_id", "reason"]);

function rejection(status: number, code: string, message: string, field?: keyof Values) {
  return new ApiRequestError(status, code, message, {
    fieldErrors: field ? { [field]: message } : undefined,
    uncertain: false,
  });
}

function optionLabel(option: ServiceCostOption): string {
  const unit = es.catalog.supplierRates.units[option.charge_unit];
  return texts.option(
    option.name ? `${option.name} · ${unit}` : unit,
    option.amount === null ? copy.noAmount : formatAmount(option.amount, option.currency),
  );
}

/** Commits one of the rates that fit. The amount always comes from the rate. */
export function ServiceCostChoiceDialog({
  costsApi,
  membership,
  csrfToken,
  service,
  current,
  reloadCurrent,
  onSaved,
  onClose,
  onCloseAutoFocus,
}: {
  costsApi: ServiceCostsApi;
  membership: Membership;
  csrfToken: string;
  service: OperationService;
  current: ServiceCost | null;
  /** Brings the cost shown behind and in this dialog up to date; rejects when it cannot. */
  reloadCurrent: () => Promise<unknown>;
  onSaved: (cost: ServiceCost) => void;
  onClose: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const id = useId();
  const queryClient = useQueryClient();
  const [readFailed, setReadFailed] = useState(false);
  // Outside the "operations" keys: those are invalidated together, and this list is only for this dialog.
  const options = useQuery({
    queryKey: scopedQueryKey(membership, "operation-cost-options", service.id),
    queryFn: async ({ signal }) => {
      const found = await costsApi.options(membership, service.id, signal);
      if (found.revision !== (current?.revision ?? 0)) await reloadCurrent();
      return found;
    },
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const rates = options.data?.rates ?? [];
  const reasonNeeded = current?.status === "agreed";

  async function explain(error: unknown): Promise<unknown> {
    if (isUncertainWriteOutcome(error)) {
      // Refresh what is visible, but keep the original error so the retry reuses the operation id.
      try {
        await reloadCurrent();
        setReadFailed(false);
      } catch {
        setReadFailed(true);
      }
      return error;
    }
    if (!(error instanceof ApiRequestError) || (error.status !== 409 && error.status !== 422)) {
      return error;
    }
    try {
      if (error.code === "invalid_transition") {
        void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
        return rejection(409, "not_owed", texts.notOwed);
      }
      const selected = rates.find((rate) => rate.rate_id === form.getValues("rate_id"));
      const latest = await options.refetch();
      if (!latest.isSuccess) return rejection(409, "stale_cost", texts.rereadFailed);
      // The options query already refreshes the cost when the revision has changed.
      if (latest.data.revision === (current?.revision ?? 0)) await reloadCurrent();
      const next = latest.data.rates.find((rate) => rate.rate_id === selected?.rate_id);
      if (
        !selected ||
        !next ||
        next.amount === null ||
        next.rate_revision !== selected.rate_revision ||
        next.amount !== selected.amount ||
        next.currency !== selected.currency
      ) {
        form.setValue("rate_id", "");
      }
      return isRevisionConflictError(error)
        ? rejection(409, "stale_cost", texts.conflict)
        : rejection(422, "rate_not_applicable", texts.noLongerFits);
    } catch {
      return rejection(409, "stale_cost", texts.rereadFailed);
    }
  }

  const controller = useServerValidatedForm<Values, ServiceCost, Choice>({
    defaultValues: { rate_id: "", reason: "" },
    allowedFields,
    prepareCommandPayload: (values) => {
      if (!rates.some((rate) => rate.rate_id === values.rate_id && rate.amount !== null)) {
        throw rejection(422, "missing", texts.rateRequired, "rate_id");
      }
      const reason = validateReasonDraft(values.reason, reasonNeeded);
      if (reason.error) throw rejection(422, "missing", reason.error, "reason");
      return {
        rate_id: values.rate_id,
        reason: reason.reason,
        expected_revision: options.data?.revision ?? 0,
      };
    },
    onSubmitCommand: async (choice, operationId) => {
      try {
        return await costsApi.choose(membership, csrfToken, service.id, {
          operation_id: operationId,
          ...choice,
        });
      } catch (error) {
        throw await explain(error);
      }
    },
    onSuccess: onSaved,
  });
  const { form, pending } = controller;
  const { errors, submitCount } = form.formState;
  const containerRef = useErrorFocus<HTMLDivElement>(submitCount);
  const chosen = form.watch("rate_id");
  const { uncertain } = controller;
  const busy = pending || uncertain || options.isFetching || options.isError;
  const latestAmount =
    current?.amount && current.currency
      ? formatAmount(current.amount, current.currency)
      : copy.noAmount;
  const people = current?.basis ?? service;

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={texts.title}
      description={texts.description}
      pending={pending}
      onOpenAutoFocus={(event) => {
        // The rates may still be loading: start at the dialog itself.
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div ref={containerRef}>
        <ValidatedForm controller={controller} className="story-stack">
          {uncertain && <p role="status">{readFailed ? texts.unconfirmed : texts.reread}</p>}
          {(uncertain ? !readFailed : current?.amount) && <p>{texts.current(latestAmount)}</p>}
          {options.isPending ? (
            <StatePanel kind="loading" title={texts.loading} />
          ) : options.isError ? (
            <StatePanel
              kind="error"
              title={texts.optionsError}
              description={
                options.error instanceof ApiRequestError &&
                options.error.code === "invalid_transition"
                  ? copy.choice.notOwed
                  : options.error.message
              }
              onRetry={() => void options.refetch()}
            />
          ) : rates.length === 0 ? (
            <StatePanel
              kind="empty"
              title={texts.emptyTitle}
              description={
                canHaveSupplierRate(service, current)
                  ? texts.emptyDescription(
                      formatOperationDateHeading(current?.basis?.date ?? service.business_date),
                      formatPassengersCompact(people.adults, people.children, people.infants),
                    )
                  : copy.situations.unsupported.explanation
              }
            />
          ) : (
            <fieldset
              className="rate-options-list"
              disabled={busy}
              data-invalid={errors.rate_id ? "true" : undefined}
              aria-describedby={errors.rate_id ? `${id}-rate-error` : undefined}
            >
              <legend>{texts.legend}</legend>
              {rates.map((option) => (
                <div key={option.rate_id} className="rate-option">
                  <label className="rate-option-card">
                    <input
                      type="radio"
                      value={option.rate_id}
                      checked={chosen === option.rate_id}
                      disabled={option.amount === null}
                      aria-describedby={
                        option.amount === null ? `${id}-${option.rate_id}` : undefined
                      }
                      {...form.register("rate_id")}
                    />
                    <span>{optionLabel(option)}</span>
                    {!(uncertain && readFailed) &&
                      option.rate_id === current?.rate_id &&
                      option.rate_revision === current.rate_revision && (
                        <span className="badge">{texts.currentOption}</span>
                      )}
                  </label>
                  {option.amount === null && (
                    <p id={`${id}-${option.rate_id}`} className="help">
                      {texts.incomplete}
                    </p>
                  )}
                </div>
              ))}
              {errors.rate_id && (
                <p id={`${id}-rate-error`} className="field-error" role="alert">
                  {errors.rate_id.message}
                </p>
              )}
            </fieldset>
          )}

          {!uncertain && rates.length > 0 && (
            <div className="field">
              <label htmlFor={`${id}-reason`}>
                {reasonNeeded ? `${texts.reasonLabel} *` : texts.reasonOptional}
              </label>
              <textarea
                id={`${id}-reason`}
                className="input"
                rows={3}
                maxLength={500}
                disabled={busy}
                aria-required={reasonNeeded}
                aria-invalid={errors.reason ? "true" : undefined}
                aria-describedby={`${id}-reason-hint${errors.reason ? ` ${id}-reason-error` : ""}`}
                {...form.register("reason")}
              />
              <p id={`${id}-reason-hint`} className="help">
                {reasonNeeded ? texts.reasonHint : texts.reasonOptionalHint}
              </p>
              {errors.reason && (
                <p id={`${id}-reason-error`} className="field-error" role="alert">
                  {errors.reason.message}
                </p>
              )}
            </div>
          )}

          <div className="actions dialog-actions">
            <Button onClick={onClose} disabled={pending}>
              {uncertain ? texts.close : es.patterns.dialog.defaultCancel}
            </Button>
            {options.data &&
              canHaveSupplierRate(service, current) &&
              rates.every((option) => option.amount === null) && (
                <Link
                  to="/app/catalogo"
                  search={supplierRatesSearch(service, current) as never}
                  className="button-link"
                >
                  {rates.length === 0 ? copy.actions.create : copy.actions.complete}
                </Link>
              )}
            {!uncertain && rates.some((option) => option.amount !== null) && (
              <Button
                type="submit"
                variant="primary"
                disabled={busy}
                pending={pending}
                pendingLabel={es.patterns.dialog.defaultPending}
              >
                {texts.save}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}
