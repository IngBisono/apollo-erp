import { useId } from "react";
import type { ExcursionRate, ExcursionRatesApi } from "../../api/excursion-rates-api";
import type { ExcursionDirectory } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi, PartyAgencyRead } from "../../api/parties-api";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { EXCURSION_CHARGE_UNITS, RATE_CURRENCIES } from "../../lib/url-filters";
import { AgencyPicker } from "./AgencyPicker";
import { CatalogEditorSection } from "./catalog-shared";
import {
  buildExcursionRateConflictComparison,
  buildExcursionRateTerms,
  type ExcursionRateFormValues,
  type ExcursionRateNameResolvers,
  excursionRateFormValues,
  excursionUnitValues,
} from "./excursion-rates-helpers";
import { AgeAmountFields, RateOverlapBanner } from "./rate-shared";

const copy = es.catalog.excursionRates;
const shared = es.catalog.rates;

const allowedFields = new Set<keyof ExcursionRateFormValues>([
  "excursion_id",
  "shift_id",
  "agency_id",
  "charge_unit",
  "currency",
  "amount",
  "child_amount",
  "infant_amount",
  "max_passengers",
  "unit_name",
  "unit_capacity",
  "starts_on",
  "last_valid_on",
  "active",
]);

function invalid(fieldErrors: Record<string, string>): ApiRequestError {
  return new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
    fieldErrors,
    uncertain: false,
  });
}

export function ExcursionRateEditorForm({
  ratesApi,
  partiesApi,
  membership,
  csrfToken,
  editingRate,
  excursions,
  agenciesById,
  resolvers,
  describeRate,
  onSaved,
  onCancel,
  onReloadRate,
  onOpenExisting,
}: {
  ratesApi: ExcursionRatesApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  editingRate: ExcursionRate | null;
  excursions: { directory?: ExcursionDirectory; loading: boolean };
  agenciesById?: ReadonlyMap<string, PartyAgencyRead>;
  resolvers: ExcursionRateNameResolvers;
  describeRate: (rate: ExcursionRate) => string;
  onSaved: (wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadRate: (rate: ExcursionRate) => void;
  onOpenExisting: (id: string) => void;
}) {
  const id = useId();
  const { directory, loading } = excursions;

  function inactiveReferences(values: ExcursionRateFormValues): Record<string, string> {
    const message = shared.inactiveReferenceOnActiveSaveError;
    const errors: Record<string, string> = {};
    const excursion = directory?.byId.get(values.excursion_id);
    if (excursion && !excursion.active) errors.excursion_id = message;
    const shift = excursion?.shifts.find((item) => item.id === values.shift_id);
    if (shift && !shift.active) errors.shift_id = message;
    if (agenciesById?.get(values.agency_id)?.available === false) errors.agency_id = message;
    return errors;
  }

  const controller = useServerValidatedForm<ExcursionRateFormValues, ExcursionRate>({
    defaultValues: excursionRateFormValues(editingRate),
    allowedFields,
    fieldAliases: { ends_on: "last_valid_on" },
    expectedRevision: editingRate?.revision ?? 0,
    onSubmitCommand: async (values, operationId) => {
      const { terms, errors } = buildExcursionRateTerms(values);
      if (!terms) throw invalid(errors);
      // An inactive rate may keep retired references, so it can still be withdrawn.
      const inactive = values.active || !editingRate ? inactiveReferences(values) : {};
      if (Object.keys(inactive).length > 0) throw invalid(inactive);

      return editingRate
        ? ratesApi.reviseExcursionRate(membership, csrfToken, editingRate.id, {
            ...terms,
            operation_id: operationId,
            expected_revision: editingRate.revision,
          })
        : ratesApi.createExcursionRate(membership, csrfToken, {
            ...terms,
            operation_id: operationId,
            expected_revision: 0,
          });
    },
    onSuccess: () => onSaved(editingRate !== null),
  });
  const {
    form: {
      register,
      watch,
      setValue,
      clearErrors,
      formState: { errors, isDirty },
    },
    pending,
  } = controller;
  const draft = watch();
  useUnsavedChangesRegistry("catalog-excursion-rates-editor", isDirty);

  function patchDraft(patch: Partial<ExcursionRateFormValues>) {
    for (const [field, value] of Object.entries(patch)) {
      setValue(field as keyof ExcursionRateFormValues, value, { shouldDirty: true });
    }
  }

  // Retired excursions and shifts stay readable on the rate that already uses them.
  const excursionOptions = (directory?.excursions ?? []).filter(
    (item) => item.active || item.id === editingRate?.excursion_id,
  );
  const shiftOptions = (directory?.byId.get(draft.excursion_id)?.shifts ?? []).filter(
    (item) => item.active || item.id === editingRate?.shift_id,
  );
  const savedAgency = editingRate?.agency_id ? agenciesById?.get(editingRate.agency_id) : undefined;
  const heading = editingRate ? shared.editHeading(describeRate(editingRate)) : copy.createHeading;
  const excursionError = errors.excursion_id?.message;
  const shiftError = errors.shift_id?.message;

  return (
    <CatalogEditorSection<ExcursionRateFormValues, ExcursionRate>
      heading={heading}
      mode={editingRate ? "edit" : "create"}
      editingRecord={editingRate}
      controller={controller}
      errorFallback={shared.errorTitle}
      focusHeadingOnMount
      fetchLatest={(rateId, signal) => ratesApi.getExcursionRate(membership, rateId, signal)}
      buildConflictComparison={(serverRecord) =>
        buildExcursionRateConflictComparison(draft, serverRecord, resolvers)
      }
      onReloadRecord={onReloadRate}
      extraFeedback={
        controller.rateOverlapExistingId ? (
          <RateOverlapBanner
            membership={membership}
            existingId={controller.rateOverlapExistingId}
            fetchExisting={(rateId, signal) =>
              ratesApi.getExcursionRate(membership, rateId, signal)
            }
            describe={describeRate}
            onOpenExisting={onOpenExisting}
          />
        ) : null
      }
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          <p className="help">{shared.bookingPricePolicyNotice}</p>
          {editingRate && (
            <p className="status lab-notice" role="status">
              {copy.editNotice}
            </p>
          )}

          <div className="catalog-form-grid">
            <div className="field">
              <label htmlFor={`${id}-excursion`}>{copy.fields.excursion_id}</label>
              <select
                id={`${id}-excursion`}
                className="input"
                required
                value={draft.excursion_id}
                aria-invalid={excursionError ? "true" : undefined}
                aria-describedby={excursionError ? `${id}-excursion-error` : undefined}
                onChange={(event) => {
                  patchDraft({ excursion_id: event.target.value, shift_id: "" });
                  clearErrors(["excursion_id", "shift_id"]);
                }}
              >
                <option value="">{copy.excursionEmptyOption}</option>
                {draft.excursion_id && !directory?.byId.has(draft.excursion_id) && (
                  <option value={draft.excursion_id}>
                    {resolvers.resolveExcursionName(draft.excursion_id)}
                  </option>
                )}
                {excursionOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {resolvers.resolveExcursionName(item.id)}
                  </option>
                ))}
              </select>
              {excursionError && (
                <p id={`${id}-excursion-error`} className="field-error" role="alert">
                  {excursionError}
                </p>
              )}
              {loading && (
                <p className="help" role="status">
                  {shared.directoryLoadingLabel}
                </p>
              )}
              {directory && excursionOptions.length === 0 && (
                <p className="help">{copy.excursionEmptyList}</p>
              )}
            </div>

            <div className="field">
              <label htmlFor={`${id}-shift`}>{copy.fields.shift_id}</label>
              <select
                id={`${id}-shift`}
                className="input"
                value={draft.shift_id}
                aria-invalid={shiftError ? "true" : undefined}
                aria-describedby={`${id}-shift-help${shiftError ? ` ${id}-shift-error` : ""}`}
                onChange={(event) => {
                  patchDraft({ shift_id: event.target.value });
                  clearErrors("shift_id");
                }}
              >
                <option value="">{copy.allShifts}</option>
                {draft.shift_id && !shiftOptions.some((item) => item.id === draft.shift_id) && (
                  <option value={draft.shift_id}>
                    {resolvers.resolveShiftName(draft.excursion_id, draft.shift_id)}
                  </option>
                )}
                {shiftOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {resolvers.resolveShiftName(draft.excursion_id, item.id)}
                  </option>
                ))}
              </select>
              <p id={`${id}-shift-help`} className="help">
                {copy.shiftHint}
              </p>
              {shiftError && (
                <p id={`${id}-shift-error`} className="field-error" role="alert">
                  {shiftError}
                </p>
              )}
            </div>
          </div>

          <div className="catalog-form-grid">
            <div className="field">
              <label htmlFor={`${id}-unit`}>{copy.fields.charge_unit}</label>
              <select
                id={`${id}-unit`}
                className="input"
                aria-describedby={`${id}-unit-help`}
                value={draft.charge_unit}
                onChange={(event) => {
                  const unit = EXCURSION_CHARGE_UNITS.find((item) => item === event.target.value);
                  if (!unit) return;
                  patchDraft({ charge_unit: unit, ...excursionUnitValues(editingRate, unit) });
                  clearErrors();
                }}
              >
                {EXCURSION_CHARGE_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {copy.units[unit]}
                  </option>
                ))}
              </select>
              <p id={`${id}-unit-help`} className="help">
                {copy.unitHelp[draft.charge_unit]}
              </p>
            </div>
            <div className="field">
              <label htmlFor={`${id}-currency`}>{shared.fields.currency}</label>
              <select id={`${id}-currency`} className="input" {...register("currency")}>
                {RATE_CURRENCIES.map((currency) => (
                  <option key={currency} value={currency}>
                    {currency}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <FormField
                label={copy.amountLabels[draft.charge_unit]}
                required
                inputMode="decimal"
                className="amount-input"
                hint={shared.amountHint}
                error={errors.amount?.message}
                {...register("amount")}
              />
            </div>
          </div>

          {draft.charge_unit === "person" && (
            <AgeAmountFields
              value={draft}
              errors={{
                child_amount: errors.child_amount?.message,
                infant_amount: errors.infant_amount?.message,
              }}
              onChange={(patch) => {
                patchDraft(patch);
                clearErrors(["child_amount", "infant_amount"]);
              }}
            />
          )}
          {draft.charge_unit === "group" && (
            <div className="catalog-form-grid">
              <div className="field">
                <FormField
                  label={copy.fields.max_passengers}
                  required
                  inputMode="numeric"
                  maxLength={3}
                  error={errors.max_passengers?.message}
                  {...register("max_passengers")}
                />
              </div>
            </div>
          )}
          {draft.charge_unit === "unit" && (
            <div className="catalog-form-grid">
              <div className="field">
                <FormField
                  label={copy.fields.unit_name}
                  required
                  maxLength={80}
                  hint={copy.unitNameHint}
                  error={errors.unit_name?.message}
                  {...register("unit_name")}
                />
              </div>
              <div className="field">
                <FormField
                  label={copy.fields.unit_capacity}
                  required
                  inputMode="numeric"
                  maxLength={3}
                  error={errors.unit_capacity?.message}
                  {...register("unit_capacity")}
                />
              </div>
            </div>
          )}

          <div className="catalog-form-grid">
            <div className="field">
              <FormField
                label={shared.fields.starts_on}
                type="date"
                required
                hint={shared.startsOnHint}
                error={errors.starts_on?.message}
                {...register("starts_on")}
              />
            </div>
            <div className="field">
              <FormField
                label={shared.fields.last_valid_on}
                type="date"
                hint={shared.lastValidOnHint}
                error={errors.last_valid_on?.message}
                {...register("last_valid_on")}
              />
            </div>
          </div>

          <AgencyPicker
            partiesApi={partiesApi}
            membership={membership}
            value={draft.agency_id}
            selectedAgency={savedAgency}
            currentInactiveAgency={savedAgency && !savedAgency.available ? savedAgency : null}
            disabled={disabling}
            error={errors.agency_id?.message}
            onChange={(agency_id) => {
              patchDraft({ agency_id });
              clearErrors("agency_id");
            }}
          />

          <label className="catalog-checkbox">
            <input type="checkbox" {...register("active")} />
            <span>{shared.activeCheckboxLabel}</span>
          </label>

          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              pending={pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {es.catalog.actions.save}
            </Button>
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}
