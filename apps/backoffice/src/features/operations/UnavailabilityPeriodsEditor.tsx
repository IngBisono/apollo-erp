import { Plus, Trash2 } from "lucide-react";
import { useCallback, useId, useRef } from "react";
import {
  type Control,
  type FieldErrors,
  type FieldValues,
  type Path,
  type UseFormRegister,
  type UseFormSetFocus,
  useFieldArray,
} from "react-hook-form";
import type { OperationUnavailability } from "../../api/operations-api";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";
import {
  emptyUnavailabilityPeriodDraft,
  FLEET_MAX_REASON_LENGTH,
  FLEET_MAX_UNAVAILABILITY_PERIODS,
  formatUnavailabilityPeriodRange,
  type UnavailabilityPeriodDraft,
} from "./fleet-helpers";

type WithUnavailability = FieldValues & {
  unavailability: UnavailabilityPeriodDraft[];
};

const copy = es.operations.fleet.unavailability;

export function UnavailabilityPeriodsEditor<TFieldValues extends WithUnavailability>({
  control,
  register,
  setFocus,
  errors,
  disabled = false,
}: {
  control: Control<TFieldValues>;
  register: UseFormRegister<TFieldValues>;
  setFocus: UseFormSetFocus<TFieldValues>;
  errors: FieldErrors<TFieldValues>;
  disabled?: boolean;
}) {
  const legendId = useId();
  const addButtonRef = useRef<HTMLButtonElement>(null);

  const { fields, append, remove } = useFieldArray({
    control,
    name: "unavailability" as never,
  });

  const handleAdd = useCallback(() => {
    if (fields.length >= FLEET_MAX_UNAVAILABILITY_PERIODS) return;
    const nextIndex = fields.length;
    append(emptyUnavailabilityPeriodDraft() as never);
    queueMicrotask(() => {
      setFocus(`unavailability.${nextIndex}.start_date` as Path<TFieldValues>);
    });
  }, [append, fields.length, setFocus]);

  const handleRemove = useCallback(
    (index: number) => {
      const remaining = fields.length - 1;
      remove(index);
      queueMicrotask(() => {
        if (remaining <= 0) {
          addButtonRef.current?.focus();
          return;
        }
        const focusIndex = Math.min(index, remaining - 1);
        setFocus(`unavailability.${focusIndex}.start_date` as Path<TFieldValues>);
      });
    },
    [fields.length, remove, setFocus],
  );

  const periodErrors = errors.unavailability as
    | ({ message?: string } & Array<
        Partial<Record<keyof UnavailabilityPeriodDraft, { message?: string }>> | undefined
      >)
    | undefined;

  return (
    <fieldset className="rate-options-box story-stack" aria-labelledby={legendId}>
      <legend id={legendId}>{copy.legend}</legend>
      <p className="help">{copy.description}</p>
      {typeof periodErrors?.message === "string" && (
        <p className="field-error" role="alert">
          {periodErrors.message}
        </p>
      )}
      {fields.length === 0 ? (
        <p className="help">{copy.emptyHint}</p>
      ) : (
        fields.map((field, index) => {
          const baseId = `${legendId}-${field.id}`;
          const startDateId = `${baseId}-start-date`;
          const startDateErrId = `${startDateId}-err`;
          const startTimeId = `${baseId}-start-time`;
          const startTimeErrId = `${startTimeId}-err`;
          const endDateId = `${baseId}-end-date`;
          const endDateErrId = `${endDateId}-err`;
          const endTimeId = `${baseId}-end-time`;
          const endTimeErrId = `${endTimeId}-err`;
          const reasonId = `${baseId}-reason`;
          const reasonHelpId = `${reasonId}-help`;
          const reasonErrId = `${reasonId}-err`;
          const rowError = periodErrors?.[index];

          return (
            <fieldset key={field.id} className="rate-options-box no-show-contact-card">
              <legend>{copy.periodLegend(index + 1)}</legend>
              <div className="fleet-period-grid">
                <div className="field">
                  <label htmlFor={startDateId}>{copy.startDateLabel} *</label>
                  <Input
                    id={startDateId}
                    type="date"
                    disabled={disabled}
                    aria-invalid={rowError?.start_date?.message ? "true" : undefined}
                    aria-describedby={rowError?.start_date?.message ? startDateErrId : undefined}
                    {...register(`unavailability.${index}.start_date` as Path<TFieldValues>)}
                  />
                  {rowError?.start_date?.message && (
                    <p id={startDateErrId} className="field-error" role="alert">
                      {rowError.start_date.message}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label htmlFor={startTimeId}>{copy.startTimeLabel} *</label>
                  <Input
                    id={startTimeId}
                    type="time"
                    disabled={disabled}
                    aria-invalid={rowError?.start_time?.message ? "true" : undefined}
                    aria-describedby={rowError?.start_time?.message ? startTimeErrId : undefined}
                    {...register(`unavailability.${index}.start_time` as Path<TFieldValues>)}
                  />
                  {rowError?.start_time?.message && (
                    <p id={startTimeErrId} className="field-error" role="alert">
                      {rowError.start_time.message}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label htmlFor={endDateId}>{copy.endDateLabel} *</label>
                  <Input
                    id={endDateId}
                    type="date"
                    disabled={disabled}
                    aria-invalid={rowError?.end_date?.message ? "true" : undefined}
                    aria-describedby={rowError?.end_date?.message ? endDateErrId : undefined}
                    {...register(`unavailability.${index}.end_date` as Path<TFieldValues>)}
                  />
                  {rowError?.end_date?.message && (
                    <p id={endDateErrId} className="field-error" role="alert">
                      {rowError.end_date.message}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label htmlFor={endTimeId}>{copy.endTimeLabel} *</label>
                  <Input
                    id={endTimeId}
                    type="time"
                    disabled={disabled}
                    aria-invalid={rowError?.end_time?.message ? "true" : undefined}
                    aria-describedby={rowError?.end_time?.message ? endTimeErrId : undefined}
                    {...register(`unavailability.${index}.end_time` as Path<TFieldValues>)}
                  />
                  {rowError?.end_time?.message && (
                    <p id={endTimeErrId} className="field-error" role="alert">
                      {rowError.end_time.message}
                    </p>
                  )}
                </div>
              </div>
              <div className="field">
                <label htmlFor={reasonId}>{copy.reasonLabel} *</label>
                <Input
                  id={reasonId}
                  type="text"
                  maxLength={FLEET_MAX_REASON_LENGTH}
                  disabled={disabled}
                  aria-invalid={rowError?.reason?.message ? "true" : undefined}
                  aria-describedby={
                    rowError?.reason?.message ? `${reasonErrId} ${reasonHelpId}` : reasonHelpId
                  }
                  {...register(`unavailability.${index}.reason` as Path<TFieldValues>)}
                />
                <p id={reasonHelpId} className="help">
                  {copy.reasonMedicalWarning}
                </p>
                {rowError?.reason?.message && (
                  <p id={reasonErrId} className="field-error" role="alert">
                    {rowError.reason.message}
                  </p>
                )}
              </div>
              <div className="actions">
                <Button disabled={disabled} className="danger" onClick={() => handleRemove(index)}>
                  <Trash2 size={14} aria-hidden="true" />
                  <span>{copy.removePeriod(index + 1)}</span>
                </Button>
              </div>
            </fieldset>
          );
        })
      )}
      <div className="actions">
        <Button
          ref={addButtonRef}
          disabled={disabled || fields.length >= FLEET_MAX_UNAVAILABILITY_PERIODS}
          onClick={handleAdd}
        >
          <Plus size={14} aria-hidden="true" />
          <span>{copy.addPeriod}</span>
        </Button>
      </div>
      {fields.length >= FLEET_MAX_UNAVAILABILITY_PERIODS && (
        <p className="help">{copy.maxPeriodsHint}</p>
      )}
    </fieldset>
  );
}

/** Shows only the count badge and date-time range in fleet tables; reason stays in the form and history. */
export function UnavailabilitySummaryCell({
  periods,
}: {
  periods: readonly Pick<OperationUnavailability, "starts_at" | "ends_at">[];
}) {
  if (periods.length === 0) {
    return <span className="muted">{copy.noneLabel}</span>;
  }
  return (
    <div className="place-name-cell">
      <span className="badge">{copy.countBadge(periods.length)}</span>
      <span className="help">{formatUnavailabilityPeriodRange(periods[0])}</span>
    </div>
  );
}
