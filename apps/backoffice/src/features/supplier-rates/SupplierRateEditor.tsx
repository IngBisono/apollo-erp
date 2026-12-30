import { useId } from "react";
import type { CatalogApi } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import type {
  SupplierRate,
  SupplierRateKind,
  SupplierRatesApi,
} from "../../api/supplier-rates-api";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { RateOverlapBanner } from "../catalog/rate-shared";
import { ZonePicker } from "../catalog/ZonePicker";
import { AgreedAgeFields, RateSelect, SupplierSelect, withCurrent } from "./SupplierRateFields";
import {
  buildSupplierRateTerms,
  compareSupplierRateDraft,
  describeSupplierRate,
  EXCURSION_UNITS,
  SUPPLIER_RATE_CURRENCIES,
  type SupplierRateDraft,
  supplierRateDraft,
  supplierRateLabel,
  TRANSFER_UNITS,
} from "./supplier-rate-model";
import { offersService, type SupplierRateDirectories } from "./use-supplier-rate-directories";

const copy = es.catalog.supplierRates;
const saleCopy = es.catalog.rates;
const excursionCopy = es.catalog.excursionRates;

function invalid(fieldErrors: Record<string, string>): ApiRequestError {
  return new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
    fieldErrors,
    uncertain: false,
  });
}

export function SupplierRateEditor({
  kind,
  ratesApi,
  catalogApi,
  membership,
  csrfToken,
  editingRate,
  preset,
  directories,
  onSaved,
  onCancel,
  onReloadRate,
  onOpenExisting,
}: {
  kind: SupplierRateKind;
  ratesApi: SupplierRatesApi;
  catalogApi: CatalogApi;
  membership: Membership;
  csrfToken: string;
  editingRate: SupplierRate | null;
  /** What a new rate starts with when a service sent the user here. */
  preset?: Partial<SupplierRateDraft>;
  directories: SupplierRateDirectories;
  onSaved: (rate: SupplierRate) => void;
  onCancel: () => void;
  onReloadRate: (rate: SupplierRate) => void;
  onOpenExisting: (id: string) => void;
}) {
  const directionHelpId = useId();
  const activeHelpId = useId();
  const { names, suppliers, origins, zones, excursions } = directories;
  const defaults = supplierRateDraft(kind, editingRate, preset);

  function retiredReferences(values: SupplierRateDraft): Record<string, string> {
    const message = saleCopy.inactiveReferenceOnActiveSaveError;
    const errors: Record<string, string> = {};
    const supplier = suppliers?.byId.get(values.supplier_id);
    if (supplier && !offersService(supplier, kind)) {
      errors.supplier_id = copy.supplierInactiveError;
    }
    if (kind === "transfer") {
      if (origins?.byId.get(values.origin_id)?.active === false) errors.origin_id = message;
      if (zones?.byId.get(values.zone_id)?.active === false) errors.zone_id = message;
      return errors;
    }
    const excursion = excursions?.byId.get(values.excursion_id);
    if (excursion?.active === false) errors.excursion_id = message;
    const shift = excursion?.shifts.find((item) => item.id === values.shift_id);
    if (shift?.active === false) errors.shift_id = message;
    return errors;
  }

  const controller = useServerValidatedForm<SupplierRateDraft, SupplierRate>({
    defaultValues: defaults,
    allowedFields: new Set(Object.keys(defaults) as (keyof SupplierRateDraft)[]),
    fieldAliases: { ends_on: "last_valid_on" },
    expectedRevision: editingRate?.revision ?? 0,
    onSubmitCommand: async (values, operationId) => {
      const { terms, errors } = buildSupplierRateTerms(kind, values);
      if (!terms) throw invalid(errors);
      // An inactive rate may keep retired references, so it can still be withdrawn.
      const retired = values.active || !editingRate ? retiredReferences(values) : {};
      if (Object.keys(retired).length > 0) throw invalid(retired);
      return editingRate
        ? ratesApi.revise(membership, csrfToken, editingRate, terms, operationId)
        : ratesApi.create(membership, csrfToken, terms, operationId);
    },
    onSuccess: onSaved,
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
  useUnsavedChangesRegistry("supplier-rate-editor", isDirty);

  function patch(values: Partial<SupplierRateDraft>) {
    for (const [field, value] of Object.entries(values)) {
      setValue(field as keyof SupplierRateDraft, value, { shouldDirty: true });
      clearErrors(field as keyof SupplierRateDraft);
    }
  }

  function changeUnit(value: string) {
    const units = kind === "transfer" ? TRANSFER_UNITS : EXCURSION_UNITS;
    const unit = units.find((item) => item === value);
    if (!unit) return;
    // An amount means something else in another unit, so it starts empty unless that unit is the saved one.
    const saved = supplierRateDraft(kind, editingRate?.charge_unit === unit ? editingRate : null);
    patch({
      charge_unit: unit,
      amount: saved.amount,
      child_amount: saved.child_amount,
      infant_amount: saved.infant_amount,
      ...(kind === "excursion"
        ? {
            max_passengers: saved.max_passengers,
            unit_name: saved.unit_name,
            unit_capacity: saved.unit_capacity,
          }
        : {}),
    });
  }

  const heading = editingRate
    ? copy.editHeading(supplierRateLabel(editingRate, names))
    : copy.createHeading[kind];
  const savedSupplier = editingRate ? suppliers?.byId.get(editingRate.supplier_id) : undefined;
  const savedZone = editingRate?.kind === "transfer" ? zones?.byId.get(editingRate.zone_id) : null;
  const units = kind === "transfer" ? TRANSFER_UNITS : EXCURSION_UNITS;
  const activeOrigins = (origins?.places ?? []).filter((item) => item.active);
  const activeExcursions = (excursions?.excursions ?? []).filter((item) => item.active);
  const activeShifts = (excursions?.byId.get(draft.excursion_id)?.shifts ?? []).filter(
    (item) => item.active,
  );

  return (
    <CatalogEditorSection<SupplierRateDraft, SupplierRate>
      heading={heading}
      mode={editingRate ? "edit" : "create"}
      editingRecord={editingRate}
      controller={controller}
      errorFallback={copy.errorTitle}
      focusHeadingOnMount
      fetchLatest={(id, signal) => ratesApi.get(membership, kind, id, signal)}
      buildConflictComparison={(server) => compareSupplierRateDraft(draft, server, names)}
      onReloadRecord={onReloadRate}
      extraFeedback={
        controller.rateOverlapExistingId ? (
          <RateOverlapBanner
            resource="supplier-rates"
            membership={membership}
            existingId={controller.rateOverlapExistingId}
            fetchExisting={(id, signal) => ratesApi.get(membership, kind, id, signal)}
            describe={(rate) => describeSupplierRate(rate, names)}
            onOpenExisting={onOpenExisting}
          />
        ) : null
      }
    >
      {({ disabling }) => (
        <fieldset className="catalog-editor" disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          <p className="help">{copy.notice}</p>
          {editingRate && <p className="status lab-notice">{copy.editNotice}</p>}
          {savedSupplier && !offersService(savedSupplier, kind) && (
            <p className="status lab-notice">
              {copy.supplierInactiveNotice(savedSupplier.name ?? saleCopy.directoryUnavailableName)}
            </p>
          )}

          <div className="catalog-form-grid">
            <SupplierSelect
              kind={kind}
              directories={directories}
              value={draft.supplier_id}
              error={errors.supplier_id?.message}
              onChange={(supplier_id) => patch({ supplier_id })}
            />
            {kind === "transfer" ? (
              <>
                <RateSelect
                  label={saleCopy.fields.origin_id}
                  required
                  value={draft.origin_id}
                  emptyLabel={saleCopy.originPickerEmptyOption}
                  options={withCurrent(
                    activeOrigins.map((item) => ({ value: item.id, label: item.name })),
                    draft.origin_id,
                    names.origin,
                  )}
                  error={errors.origin_id?.message}
                  onChange={(origin_id) => patch({ origin_id })}
                />
                <RateSelect
                  label={saleCopy.fields.mode}
                  value={draft.mode}
                  options={(["private", "shared"] as const).map((mode) => ({
                    value: mode,
                    label: saleCopy.modes[mode],
                  }))}
                  onChange={(mode) => patch({ mode: mode === "shared" ? "shared" : "private" })}
                />
              </>
            ) : (
              <>
                <RateSelect
                  label={excursionCopy.fields.excursion_id}
                  required
                  value={draft.excursion_id}
                  emptyLabel={excursionCopy.excursionEmptyOption}
                  options={withCurrent(
                    activeExcursions.map((item) => ({ value: item.id, label: item.name })),
                    draft.excursion_id,
                    names.excursion,
                  )}
                  error={errors.excursion_id?.message}
                  onChange={(excursion_id) => patch({ excursion_id, shift_id: "" })}
                />
                <RateSelect
                  label={excursionCopy.fields.shift_id}
                  value={draft.shift_id}
                  emptyLabel={excursionCopy.allShifts}
                  options={withCurrent(
                    activeShifts.map((item) => ({
                      value: item.id,
                      label: names.shift(draft.excursion_id, item.id),
                    })),
                    draft.shift_id,
                    (id) => names.shift(draft.excursion_id, id),
                  )}
                  hint={excursionCopy.shiftHint}
                  error={errors.shift_id?.message}
                  onChange={(shift_id) => patch({ shift_id })}
                />
              </>
            )}
          </div>

          {kind === "transfer" && (
            <>
              <div className="place-zone-subform">
                <ZonePicker
                  catalogApi={catalogApi}
                  membership={membership}
                  value={draft.zone_id}
                  selectedZone={savedZone ?? zones?.byId.get(draft.zone_id)}
                  currentInactiveZone={savedZone && !savedZone.active ? savedZone : null}
                  disabled={disabling}
                  error={errors.zone_id?.message}
                  onChange={(zone_id) => patch({ zone_id })}
                />
              </div>
              <div className="catalog-form-grid">
                <div className="field">
                  <FormField
                    label={saleCopy.fields.vehicle}
                    required
                    maxLength={80}
                    hint={saleCopy.vehicleHint}
                    error={errors.vehicle?.message}
                    {...register("vehicle")}
                  />
                </div>
                <div className="field">
                  <FormField
                    label={saleCopy.fields.max_passengers}
                    required
                    inputMode="numeric"
                    error={errors.max_passengers?.message}
                    {...register("max_passengers")}
                  />
                </div>
              </div>
            </>
          )}

          <div className="catalog-form-grid">
            <RateSelect
              label={copy.fields.charge_unit}
              value={draft.charge_unit}
              options={units.map((unit) => ({ value: unit, label: copy.units[unit] }))}
              onChange={changeUnit}
            />
            <RateSelect
              label={saleCopy.fields.currency}
              value={draft.currency}
              options={SUPPLIER_RATE_CURRENCIES.map((item) => ({ value: item, label: item }))}
              onChange={(value) => patch({ currency: value === "DOP" ? "DOP" : "USD" })}
            />
            <div className="field">
              <FormField
                label={copy.amountLabels[draft.charge_unit]}
                required
                inputMode="decimal"
                className="amount-input"
                hint={saleCopy.amountHint}
                error={errors.amount?.message}
                {...register("amount")}
              />
            </div>
          </div>

          {draft.charge_unit === "person" && (
            <AgreedAgeFields
              value={draft}
              errors={{
                child_amount: errors.child_amount?.message,
                infant_amount: errors.infant_amount?.message,
              }}
              onChange={patch}
            />
          )}
          {draft.charge_unit === "group" && (
            <div className="catalog-form-grid">
              <div className="field">
                <FormField
                  label={excursionCopy.fields.max_passengers}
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
                  label={excursionCopy.fields.unit_name}
                  required
                  maxLength={80}
                  hint={excursionCopy.unitNameHint}
                  error={errors.unit_name?.message}
                  {...register("unit_name")}
                />
              </div>
              <div className="field">
                <FormField
                  label={excursionCopy.fields.unit_capacity}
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
                label={saleCopy.fields.starts_on}
                type="date"
                required
                hint={saleCopy.startsOnHint}
                error={errors.starts_on?.message}
                {...register("starts_on")}
              />
            </div>
            <div className="field">
              <FormField
                label={saleCopy.fields.last_valid_on}
                type="date"
                hint={saleCopy.lastValidOnHint}
                error={errors.last_valid_on?.message}
                {...register("last_valid_on")}
              />
            </div>
          </div>

          {kind === "transfer" && (
            <>
              <label className="catalog-checkbox">
                <input
                  type="checkbox"
                  aria-describedby={directionHelpId}
                  {...register("applies_both_directions")}
                />
                <span>{saleCopy.fields.applies_both_directions}</span>
              </label>
              <p className="help" id={directionHelpId}>
                {saleCopy.directionHelp}
              </p>
            </>
          )}
          <label className="catalog-checkbox">
            <input type="checkbox" aria-describedby={activeHelpId} {...register("active")} />
            <span>{copy.fields.active}</span>
          </label>
          <p className="help" id={activeHelpId}>
            {copy.activeHint}
          </p>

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
