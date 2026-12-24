import { useId } from "react";
import type { FieldErrors } from "react-hook-form";
import type { ExcursionRateOption } from "../../api/excursion-rates-api";
import type { ExcursionReservation } from "../../api/reservations-api";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { es } from "../../i18n/es";
import { ExcursionQuoteTable } from "../catalog/ExcursionQuoteTable";
import type { useExcursionPricing } from "./excursion-pricing";
import { RatePicker } from "./RatePicker";
import {
  type ExcursionDraft,
  formatExcursionRateLabel,
  formatExcursionRateTerms,
  formatExcursionUnits,
  formatReservationRouteTotal,
} from "./reservation-helpers";

const copy = es.reservations.excursion;
const rateCopy = es.catalog.excursionRates;

export function ExcursionRateFields({
  pricing,
  shifts,
  existing,
  reactivate,
  units,
  errors,
  pending,
}: {
  pricing: ReturnType<typeof useExcursionPricing>;
  shifts: readonly { id: string; name: string; departure_time: string }[];
  existing?: ExcursionReservation;
  reactivate: boolean;
  units: string;
  errors?: FieldErrors<ExcursionDraft>;
  pending: boolean;
}) {
  const id = useId();
  const saved = existing?.excursion;
  const error = errors?.rateSelection?.message ?? (pricing.choiceGone ? copy.rateGone : undefined);

  function scope(option: ExcursionRateOption) {
    if (option.shift_id === null) return rateCopy.allShifts;
    const shift = shifts.find((item) => item.id === option.shift_id);
    return shift
      ? rateCopy.shiftLabel(shift.name, shift.departure_time, true)
      : rateCopy.fields.shift_id;
  }

  function optionDetails(option: ExcursionRateOption, titleId: string) {
    const selected = pricing.selected === option;
    const quote = selected ? pricing.quote : option.quote;
    return (
      <div className="rate-option-details">
        {selected && pricing.minimum !== null && (
          <FormField
            label={copy.units}
            type="number"
            inputMode="numeric"
            min={pricing.minimum}
            step={1}
            value={units}
            hint={copy.unitsHint(pricing.minimum, option.unit_name ?? "")}
            error={
              errors?.units?.message ?? (pricing.unitsInvalid ? pricing.unitsError : undefined)
            }
            onChange={(event) => pricing.setUnits(event.target.value)}
          />
        )}
        {quote ? (
          <ExcursionQuoteTable
            quote={quote}
            rate={option}
            totalLabel={copy.estimatedTotal}
            aria-labelledby={titleId}
          />
        ) : pricing.quoteFailed ? (
          <div role="alert">
            <p>{copy.unitsQuoteError}</p>
            <Button onClick={pricing.refreshQuote}>{es.catalog.actions.retry}</Button>
          </div>
        ) : (
          !pricing.unitsInvalid && (
            <p className="help" role="status">
              {copy.unitsLoading}
            </p>
          )
        )}
      </div>
    );
  }

  return (
    <fieldset
      className="editor catalog-editor"
      disabled={pending}
      tabIndex={-1}
      data-invalid={errors?.rateSelection ? "true" : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
    >
      <legend>{copy.blocks.rate}</legend>
      <RatePicker
        id={id}
        name={`${id}-rate`}
        existing={Boolean(existing)}
        canKeep={pricing.canKeep}
        keep={pricing.keep}
        keepPending={saved?.rate_status === "pending"}
        reactivate={reactivate}
        keepLabel={
          saved &&
          [
            formatExcursionRateLabel(saved.rate),
            saved.rate?.units && formatExcursionUnits(saved.rate, saved.rate.units),
            saved.rate && formatReservationRouteTotal(saved),
          ]
            .filter(Boolean)
            .join(" · ")
        }
        keepActions={
          saved?.rate?.charge_unit === "unit" && (
            <Button onClick={pricing.changeUnits}>{copy.changeUnits}</Button>
          )
        }
        onConsult={pricing.consult}
        onKeep={pricing.keepSaved}
        paramsChanged={pricing.invalidated || (Boolean(existing) && !pricing.canKeep)}
        hint={!pricing.complete && copy.rateNeedsData}
        pendingNotice={pricing.pending && es.reservations.form.optionsEmptyPendingNotice}
        confirmation={
          pricing.pending && (
            <label className="catalog-checkbox">
              <input
                type="checkbox"
                checked={pricing.pendingConfirmed}
                onChange={(event) => pricing.confirmPending(event.target.checked)}
              />
              {copy.pendingConfirm}
            </label>
          )
        }
        loading={pricing.loading}
        failed={pricing.failed}
        onRetry={() => void pricing.options.refetch()}
        options={pricing.available.map((option) => {
          const key = pricing.optionKey(option);
          const titleId = `${id}-${key}`;
          return {
            key,
            label: (
              <>
                <strong id={titleId}>
                  {rateCopy.checker.optionTitle(
                    rateCopy.units[option.charge_unit],
                    scope(option),
                    option.currency,
                  )}
                </strong>
                <span className="rate-option-terms">{formatExcursionRateTerms(option)}</span>
              </>
            ),
            details: optionDetails(option, titleId),
          };
        })}
        selectedKey={pricing.selectedKey}
        onSelect={pricing.select}
        selectedSummary={pricing.selected && formatExcursionRateTerms(pricing.selected)}
        errorId={`${id}-error`}
        error={error}
      />
    </fieldset>
  );
}
