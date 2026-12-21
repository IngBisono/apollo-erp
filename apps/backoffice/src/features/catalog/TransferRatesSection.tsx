import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, ExternalLink, History, Pencil, Plus, Power, RotateCw } from "lucide-react";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import {
  type CatalogApi,
  type CatalogPlace,
  loadOriginsDirectory,
  loadZonesDirectory,
} from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { loadAgenciesDirectory, type PartiesApi } from "../../api/parties-api";
import type {
  RatesApi,
  TransferChargeUnit,
  TransferCurrency,
  TransferMode,
  TransferRate,
  TransferRateCreate,
} from "../../api/rates-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController, useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isUncertainWriteOutcome } from "../../lib/idempotency";
import { ApiRequestError, isRateOverlapError } from "../../lib/server-errors";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { AgencyPicker } from "./AgencyPicker";
import { TransferRateHistoryPanel } from "./CatalogHistoryPanel";
import {
  addCalendarDays,
  exclusiveEndToInclusiveLastDay,
  formatCalendarDate,
  inclusiveLastDayToExclusiveEnd,
  isValidCalendarDate,
  previousCalendarDay,
  todayInSantoDomingo,
} from "./catalog-format";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import {
  buildTransferRateConflictComparison,
  findNewValidityInactiveReasons,
  findVisibleOverlappingRate,
  formatChargeUnitLong,
  formatTransferAmountDisplay,
  formatTransferModeLabel,
  formatTransferValidityWindow,
  normalizeDecimalAmountInput,
  parsePositivePassengerCount,
  type TransferRateNameResolvers,
} from "./rates-helpers";
import { ZonePicker } from "./ZonePicker";

type RateFormValues = {
  origin_id: string;
  zone_id: string;
  mode: TransferMode;
  vehicle: string;
  max_passengers: string;
  charge_unit: TransferChargeUnit;
  currency: TransferCurrency;
  amount: string;
  starts_on: string;
  last_valid_on: string;
  agency_id: string;
  active: boolean;
  applies_both_directions: boolean;
};

type RateEditorState =
  | { mode: "closed" }
  | { mode: "create"; instanceKey: string }
  | { mode: "edit"; rate: TransferRate; reloadSeq: number }
  | { mode: "new_validity"; rate: TransferRate; instanceKey: string };

const TRANSFER_MODES: readonly TransferMode[] = ["private", "shared"];
const CHARGE_UNITS: readonly TransferChargeUnit[] = ["service", "person"];
const CURRENCIES: readonly TransferCurrency[] = ["USD", "DOP", "EUR"];

const allowedRateFields = new Set<keyof RateFormValues>([
  "origin_id",
  "zone_id",
  "mode",
  "vehicle",
  "max_passengers",
  "charge_unit",
  "currency",
  "amount",
  "starts_on",
  "last_valid_on",
  "agency_id",
  "active",
  "applies_both_directions",
]);

const rateFieldAliases: Readonly<Record<string, keyof RateFormValues>> = {
  ends_on: "last_valid_on",
};

function RateOverlapBanner({
  ratesApi,
  membership,
  existingId,
  initialRate = null,
  resolveAgencyName,
  onOpenExisting,
}: {
  ratesApi: RatesApi;
  membership: Membership;
  existingId: string;
  initialRate?: TransferRate | null;
  resolveAgencyName: (agencyId: string | null) => string;
  onOpenExisting: (id: string) => void;
}) {
  const overlapQuery = useQuery({
    queryKey: scopedQueryKey(membership, "rates", "overlap-detail", existingId),
    queryFn: ({ signal }) => ratesApi.getTransferRate(membership, existingId, signal),
  });

  const existingRate = overlapQuery.data ?? initialRate;

  return (
    <div className="conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <div>
          <p>
            <strong>{es.catalog.rates.overlapBannerTitle}</strong>
          </p>
          {overlapQuery.isPending && !existingRate ? (
            <p className="muted">{es.catalog.rates.overlapBannerLoading}</p>
          ) : existingRate ? (
            <p>
              {es.catalog.rates.overlapBannerDetail(
                existingRate.vehicle,
                formatTransferValidityWindow(existingRate.starts_on, existingRate.ends_on),
                formatTransferAmountDisplay(existingRate),
                existingRate.agency_id
                  ? resolveAgencyName(existingRate.agency_id)
                  : es.catalog.rates.generalAgency,
              )}
            </p>
          ) : (
            <p className="muted">{es.catalog.rates.overlapBannerFallback}</p>
          )}
        </div>
      </div>
      <div className="actions">
        <Button onClick={() => onOpenExisting(existingId)}>
          <ExternalLink aria-hidden="true" />
          {es.catalog.rates.openOverlappingRate}
        </Button>
      </div>
    </div>
  );
}

function TransferRateEditorForm({
  ratesApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  mode,
  editingRate,
  origins,
  originsLoading,
  originsError,
  onRetryOrigins,
  zonesById,
  agenciesById,
  resolvers,
  onSaved,
  onCancel,
  onReloadRate,
  onOpenExisting,
}: {
  ratesApi: RatesApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingRate: TransferRate | null;
  origins: readonly { id: string; name: string; active: boolean; type: CatalogPlace["type"] }[];
  originsLoading: boolean;
  originsError: boolean;
  onRetryOrigins: () => void;
  zonesById: ReadonlyMap<
    string,
    { id: string; code: string; name: string; active: boolean; revision: number }
  >;
  agenciesById: ReadonlyMap<
    string,
    { id: string; name: string | null; active: boolean; available: boolean }
  >;
  resolvers: TransferRateNameResolvers;
  onSaved: (rate: TransferRate, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadRate: (rate: TransferRate) => void;
  onOpenExisting: (id: string) => void;
}) {
  const originSelectId = useId();
  const originHelpId = useId();
  const originErrorId = useId();
  const modeSelectId = useId();
  const unitSelectId = useId();
  const currencySelectId = useId();

  const initialLastDay = editingRate?.ends_on
    ? (exclusiveEndToInclusiveLastDay(editingRate.ends_on) ?? "")
    : "";

  const writeMutation = useMutation({
    mutationFn: async (vars: { values: RateFormValues; operationId: string }) => {
      const { values, operationId } = vars;
      const amountResult = normalizeDecimalAmountInput(values.amount);
      if (!amountResult.ok) {
        throw new ApiRequestError(422, "validation_failed", amountResult.error, {
          fieldErrors: { amount: amountResult.error },
          uncertain: false,
        });
      }
      const paxResult = parsePositivePassengerCount(values.max_passengers);
      if (!paxResult.ok) {
        throw new ApiRequestError(422, "validation_failed", paxResult.error, {
          fieldErrors: { max_passengers: paxResult.error },
          uncertain: false,
        });
      }

      const exclusiveEndsOn = inclusiveLastDayToExclusiveEnd(values.last_valid_on);
      const agencyId = values.agency_id.trim() ? values.agency_id.trim() : null;

      if (mode === "edit" && editingRate) {
        return ratesApi.reviseTransferRate(membership, csrfToken, editingRate.id, {
          operation_id: operationId,
          expected_revision: editingRate.revision,
          origin_id: values.origin_id,
          zone_id: values.zone_id,
          mode: values.mode,
          vehicle: values.vehicle.trim(),
          max_passengers: paxResult.value,
          charge_unit: values.charge_unit,
          currency: values.currency,
          amount: amountResult.value,
          starts_on: values.starts_on,
          ends_on: exclusiveEndsOn,
          agency_id: agencyId,
          active: values.active,
          applies_both_directions: values.applies_both_directions,
        });
      }

      return ratesApi.createTransferRate(membership, csrfToken, {
        operation_id: operationId,
        expected_revision: 0,
        origin_id: values.origin_id,
        zone_id: values.zone_id,
        mode: values.mode,
        vehicle: values.vehicle.trim(),
        max_passengers: paxResult.value,
        charge_unit: values.charge_unit,
        currency: values.currency,
        amount: amountResult.value,
        starts_on: values.starts_on,
        ends_on: exclusiveEndsOn,
        agency_id: agencyId,
        active: values.active,
        applies_both_directions: values.applies_both_directions,
      });
    },
  });

  const directionHelpId = useId();
  const controller = useServerValidatedForm<RateFormValues, TransferRate>({
    defaultValues: {
      origin_id: editingRate?.origin_id ?? "",
      zone_id: editingRate?.zone_id ?? "",
      mode: editingRate?.mode ?? "private",
      vehicle: editingRate?.vehicle ?? "",
      max_passengers: editingRate ? String(editingRate.max_passengers) : "4",
      charge_unit: editingRate?.charge_unit ?? "service",
      currency: editingRate?.currency ?? "USD",
      amount: editingRate?.amount ?? "",
      starts_on: editingRate?.starts_on ?? todayInSantoDomingo(),
      last_valid_on: initialLastDay,
      agency_id: editingRate?.agency_id ?? "",
      active: editingRate?.active ?? true,
      applies_both_directions: editingRate?.applies_both_directions ?? false,
    },
    allowedFields: allowedRateFields,
    fieldAliases: rateFieldAliases,
    expectedRevision: mode === "edit" && editingRate ? editingRate.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      const fieldErrors: Record<string, string> = {};
      if (!values.origin_id.trim()) {
        fieldErrors.origin_id = es.catalog.rates.originRequired;
      }
      if (!values.zone_id.trim()) {
        fieldErrors.zone_id = es.catalog.rates.zoneRequired;
      }
      if (!values.vehicle.trim()) {
        fieldErrors.vehicle = es.catalog.rates.vehicleRequired;
      }
      const paxCheck = parsePositivePassengerCount(values.max_passengers);
      if (!paxCheck.ok) {
        fieldErrors.max_passengers = paxCheck.error;
      }
      const amountCheck = normalizeDecimalAmountInput(values.amount);
      if (!amountCheck.ok) {
        fieldErrors.amount = amountCheck.error;
      }
      if (!values.starts_on.trim() || !isValidCalendarDate(values.starts_on.trim())) {
        fieldErrors.starts_on = es.catalog.rates.startsOnRequired;
      }
      const lastDay = values.last_valid_on.trim();
      if (lastDay) {
        if (!isValidCalendarDate(lastDay)) {
          fieldErrors.last_valid_on = es.catalog.rates.lastValidBeforeStart;
        } else if (values.starts_on.trim() && lastDay < values.starts_on.trim()) {
          fieldErrors.last_valid_on = es.catalog.rates.lastValidBeforeStart;
        }
      }

      if (Object.keys(fieldErrors).length > 0) {
        const firstMessage = Object.values(fieldErrors)[0];
        throw new ApiRequestError(422, "validation_failed", firstMessage, {
          fieldErrors,
          uncertain: false,
        });
      }

      if (values.active || mode === "create") {
        const chosenOrigin =
          origins.find((item) => item.id === values.origin_id) ??
          (fallbackOriginQuery.data?.id === values.origin_id
            ? fallbackOriginQuery.data
            : undefined);
        const chosenZone =
          zonesById.get(values.zone_id) ??
          (fallbackZoneQuery.data?.id === values.zone_id ? fallbackZoneQuery.data : undefined);
        const chosenAgency = values.agency_id
          ? (agenciesById.get(values.agency_id) ??
            (fallbackAgencyQuery.data?.id === values.agency_id
              ? fallbackAgencyQuery.data
              : undefined))
          : undefined;
        if (chosenOrigin && !chosenOrigin.active) {
          throw new ApiRequestError(
            422,
            "validation_failed",
            es.catalog.rates.inactiveReferenceOnActiveSaveError,
            {
              fieldErrors: { origin_id: es.catalog.rates.inactiveReferenceOnActiveSaveError },
              uncertain: false,
            },
          );
        }
        if (chosenZone && !chosenZone.active) {
          throw new ApiRequestError(
            422,
            "validation_failed",
            es.catalog.rates.inactiveReferenceOnActiveSaveError,
            {
              fieldErrors: { zone_id: es.catalog.rates.inactiveReferenceOnActiveSaveError },
              uncertain: false,
            },
          );
        }
        if (chosenAgency && !chosenAgency.available) {
          throw new ApiRequestError(
            422,
            "validation_failed",
            es.catalog.rates.inactiveReferenceOnActiveSaveError,
            {
              fieldErrors: { agency_id: es.catalog.rates.inactiveReferenceOnActiveSaveError },
              uncertain: false,
            },
          );
        }
      }

      return writeMutation.mutateAsync({ values, operationId });
    },
    onSuccess: (saved) => {
      onSaved(saved, mode === "edit");
    },
  });

  const {
    form: {
      register,
      watch,
      setValue,
      formState: { errors, isDirty },
    },
    pending,
  } = controller;

  const draftValues = watch();

  useUnsavedChangesRegistry("catalog-rates-editor", isDirty);

  const editingOriginId = editingRate?.origin_id ?? "";
  const referencedOrigin = editingRate
    ? origins.find((item) => item.id === editingRate.origin_id)
    : undefined;
  const fallbackOriginQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "origin-detail", editingOriginId),
    queryFn: ({ signal }) => catalogApi.getPlace(membership, editingOriginId, signal),
    enabled: Boolean(mode === "edit" && editingOriginId && !referencedOrigin),
  });
  const effectiveOrigin = referencedOrigin ?? fallbackOriginQuery.data;

  const originOptions = useMemo(() => {
    const activeOnly = origins.filter((item) => item.active);
    if (
      mode === "edit" &&
      effectiveOrigin &&
      (!effectiveOrigin.active || !activeOnly.some((item) => item.id === effectiveOrigin.id))
    ) {
      return [effectiveOrigin, ...activeOnly];
    }
    return activeOnly;
  }, [effectiveOrigin, mode, origins]);

  const editingZoneId = editingRate?.zone_id ?? "";
  const referencedZone = editingRate ? zonesById.get(editingRate.zone_id) : undefined;
  const fallbackZoneQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zone-detail", editingZoneId),
    queryFn: ({ signal }) => catalogApi.getZone(membership, editingZoneId, signal),
    enabled: Boolean(mode === "edit" && editingZoneId && !referencedZone),
  });
  const effectiveZone = referencedZone ?? fallbackZoneQuery.data;
  const currentInactiveZone =
    mode === "edit" && effectiveZone && !effectiveZone.active ? effectiveZone : null;

  const editingAgencyId = editingRate?.agency_id ?? "";
  const referencedAgency = editingAgencyId ? agenciesById.get(editingAgencyId) : undefined;
  const fallbackAgencyQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agency-detail", editingAgencyId),
    queryFn: ({ signal }) => partiesApi.getAgency(membership, editingAgencyId, signal),
    enabled: Boolean(mode === "edit" && editingAgencyId && !referencedAgency),
  });
  const effectiveAgency = referencedAgency ?? fallbackAgencyQuery.data;
  const currentInactiveAgency =
    mode === "edit" && effectiveAgency && !effectiveAgency.available
      ? {
          id: effectiveAgency.id,
          name: effectiveAgency.name,
          active: effectiveAgency.active,
          available: effectiveAgency.available,
        }
      : null;

  const selectedOriginRecord =
    originOptions.find((item) => item.id === draftValues.origin_id) ??
    (effectiveOrigin?.id === draftValues.origin_id ? effectiveOrigin : undefined);

  const heading =
    mode === "edit" && editingRate
      ? es.catalog.rates.editHeading(
          `${resolvers.resolveOriginName(editingRate.origin_id)} → ${resolvers.resolveZoneName(editingRate.zone_id)} · ${editingRate.vehicle}`,
        )
      : es.catalog.rates.createHeading;

  const overlapBanner = controller.rateOverlapExistingId ? (
    <RateOverlapBanner
      ratesApi={ratesApi}
      membership={membership}
      existingId={controller.rateOverlapExistingId}
      resolveAgencyName={resolvers.resolveAgencyName}
      onOpenExisting={onOpenExisting}
    />
  ) : null;

  return (
    <CatalogEditorSection<RateFormValues, TransferRate>
      heading={heading}
      mode={mode}
      editingRecord={editingRate}
      controller={controller}
      errorFallback={es.catalog.rates.errorTitle}
      fetchLatest={(id, signal) => ratesApi.getTransferRate(membership, id, signal)}
      buildConflictComparison={(serverRecord) =>
        buildTransferRateConflictComparison(draftValues, serverRecord, resolvers)
      }
      onReloadRecord={onReloadRate}
      extraFeedback={overlapBanner}
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          <p className="help">{es.catalog.rates.bookingPricePolicyNotice}</p>

          {mode === "edit" &&
            effectiveOrigin &&
            !effectiveOrigin.active &&
            draftValues.origin_id === effectiveOrigin.id && (
              <p className="status lab-notice" role="status">
                {es.catalog.rates.inactiveOriginNotice(effectiveOrigin.name)}
              </p>
            )}

          {mode === "edit" && (
            <p className="status lab-notice" role="status">
              {es.catalog.rates.editAmountCorrectionNotice}
            </p>
          )}

          <div className="catalog-form-grid">
            <div className="field">
              <label htmlFor={originSelectId}>{es.catalog.rates.fields.origin_id}</label>
              <select
                id={originSelectId}
                className="input"
                aria-invalid={errors.origin_id ? "true" : undefined}
                aria-describedby={errors.origin_id ? originErrorId : originHelpId}
                {...register("origin_id")}
              >
                <option value="">{es.catalog.rates.originPickerEmptyOption}</option>
                {draftValues.origin_id &&
                  !originOptions.some((origin) => origin.id === draftValues.origin_id) && (
                    <option value={draftValues.origin_id}>
                      {originsLoading || fallbackOriginQuery.isPending
                        ? es.catalog.rates.directoryLoadingLabel
                        : es.catalog.rates.directoryUnavailableName}
                    </option>
                  )}
                {originOptions.map((origin) => (
                  <option key={origin.id} value={origin.id}>
                    {origin.name}
                    {!origin.active ? ` (${es.catalog.places.statusInactive})` : ""}
                  </option>
                ))}
              </select>
              {errors.origin_id && (
                <p id={originErrorId} className="field-error" role="alert">
                  {errors.origin_id.message}
                </p>
              )}
              {originsError ? (
                <div id={originHelpId} className="zone-picker-error" role="alert">
                  <span>{es.catalog.rates.originPickerError}</span>
                  <Button onClick={onRetryOrigins}>{es.catalog.actions.retry}</Button>
                </div>
              ) : (
                !errors.origin_id && (
                  <p id={originHelpId} className="help">
                    {originsLoading && originOptions.length === 0
                      ? es.catalog.rates.originPickerLoading
                      : originOptions.length === 0
                        ? es.catalog.rates.originPickerEmptyList
                        : selectedOriginRecord
                          ? selectedOriginRecord.type === "seaport"
                            ? es.catalog.places.types.seaport
                            : es.catalog.places.types.airport
                          : es.catalog.rates.originPickerHelp}
                  </p>
                )
              )}
            </div>

            <div className="field">
              <label htmlFor={modeSelectId}>{es.catalog.rates.fields.mode}</label>
              <select id={modeSelectId} className="input" {...register("mode")}>
                {TRANSFER_MODES.map((m) => (
                  <option key={m} value={m}>
                    {formatTransferModeLabel(m)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="place-zone-subform">
            <ZonePicker
              catalogApi={catalogApi}
              membership={membership}
              value={draftValues.zone_id}
              selectedZone={effectiveZone}
              currentInactiveZone={currentInactiveZone}
              disabled={disabling}
              error={errors.zone_id?.message}
              onChange={(zoneId) =>
                setValue("zone_id", zoneId, { shouldDirty: true, shouldValidate: true })
              }
            />
          </div>

          <div className="catalog-form-grid">
            <div>
              <FormField
                label={es.catalog.rates.fields.vehicle}
                required
                maxLength={80}
                hint={es.catalog.rates.vehicleHint}
                error={errors.vehicle?.message}
                {...register("vehicle")}
              />
            </div>

            <div>
              <FormField
                label={es.catalog.rates.fields.max_passengers}
                required
                inputMode="numeric"
                error={errors.max_passengers?.message}
                {...register("max_passengers")}
              />
            </div>
          </div>

          <div className="catalog-form-grid">
            <div className="field">
              <label htmlFor={unitSelectId}>{es.catalog.rates.fields.charge_unit}</label>
              <select id={unitSelectId} className="input" {...register("charge_unit")}>
                {CHARGE_UNITS.map((unit) => (
                  <option key={unit} value={unit}>
                    {unit === "service"
                      ? es.catalog.rates.units.serviceShort
                      : es.catalog.rates.units.personShort}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor={currencySelectId}>{es.catalog.rates.fields.currency}</label>
              <select id={currencySelectId} className="input" {...register("currency")}>
                {CURRENCIES.map((cur) => (
                  <option key={cur} value={cur}>
                    {cur}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <FormField
                label={es.catalog.rates.fields.amount}
                required
                inputMode="decimal"
                className="amount-input"
                hint={es.catalog.rates.amountHint}
                error={errors.amount?.message}
                {...register("amount")}
              />
            </div>
          </div>

          <div className="catalog-form-grid">
            <div>
              <FormField
                label={es.catalog.rates.fields.starts_on}
                type="date"
                required
                hint={es.catalog.rates.startsOnHint}
                error={errors.starts_on?.message}
                {...register("starts_on")}
              />
            </div>

            <div>
              <FormField
                label={es.catalog.rates.fields.last_valid_on}
                type="date"
                hint={es.catalog.rates.lastValidOnHint}
                error={errors.last_valid_on?.message}
                {...register("last_valid_on")}
              />
            </div>
          </div>

          <div className="place-zone-subform">
            <AgencyPicker
              partiesApi={partiesApi}
              membership={membership}
              value={draftValues.agency_id}
              selectedAgency={effectiveAgency}
              currentInactiveAgency={currentInactiveAgency}
              disabled={disabling}
              error={errors.agency_id?.message}
              onChange={(agencyId) =>
                setValue("agency_id", agencyId, { shouldDirty: true, shouldValidate: true })
              }
            />
          </div>

          <label className="catalog-checkbox">
            <input
              type="checkbox"
              aria-describedby={directionHelpId}
              {...register("applies_both_directions")}
            />
            {es.catalog.rates.fields.applies_both_directions}
          </label>
          <p className="help" id={directionHelpId}>
            {es.catalog.rates.directionHelp}
          </p>
          <label className="catalog-checkbox">
            <input type="checkbox" {...register("active")} />
            <span>{es.catalog.rates.activeCheckboxLabel}</span>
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

function TransferRateNewValidityPanel({
  ratesApi,
  membership,
  csrfToken,
  sourceRate,
  routeLabel,
  visibleRates,
  inactiveReasons,
  resolvers,
  onCompleted,
  onStep1Closed,
  onCancel,
  onOpenExisting,
}: {
  ratesApi: RatesApi;
  membership: Membership;
  csrfToken: string;
  sourceRate: TransferRate;
  routeLabel: string;
  visibleRates: readonly TransferRate[];
  inactiveReasons: readonly string[];
  resolvers: TransferRateNameResolvers;
  onCompleted: (closedLastDay: string, newStart: string) => void;
  onStep1Closed: (closedRate: TransferRate) => void;
  onCancel: () => void;
  onOpenExisting: (existingId: string) => void;
}) {
  const headingId = useId();
  const amountId = useId();
  const amountHelpId = useId();
  const amountErrorId = useId();
  const startsOnId = useId();
  const startsOnErrorId = useId();

  const today = todayInSantoDomingo();
  const defaultStartsOn =
    today > sourceRate.starts_on ? today : addCalendarDays(sourceRate.starts_on, 1);

  const [newAmount, setNewAmount] = useState("");
  const [newStartsOn, setNewStartsOn] = useState(defaultStartsOn);
  const [fieldErrors, setFieldErrors] = useState<{ amount?: string; starts_on?: string }>({});
  const [pending, setPending] = useState(false);

  // Two-step idempotent state:
  // - If Step 1 fails with an uncertain outcome, `step1Uncertain` freezes amount,
  //   starts_on and both operation_ids so retry replays the exact Step 1 payload.
  // - Once Step 1 (closing the previous rate) succeeds, `step1Closed` freezes
  //   `step2OperationId` so every retry executes ONLY Step 2.
  const [step1Uncertain, setStep1Uncertain] = useState<{
    step1OperationId: string;
    step2OperationId: string;
    startsOn: string;
    step2Payload: Omit<TransferRateCreate, "operation_id">;
  } | null>(null);
  const [step1Closed, setStep1Closed] = useState<{
    closedRate: TransferRate;
    step2OperationId: string;
    step2Payload: Omit<TransferRateCreate, "operation_id">;
  } | null>(null);
  const [stepError, setStepError] = useState("");
  const [stepOverlapId, setStepOverlapId] = useState<string | null>(null);
  const [prefetchedOverlapRate, setPrefetchedOverlapRate] = useState<TransferRate | null>(null);

  const step1OpRef = useRef<{ signature: string; opId: string } | null>(null);
  const step2PendingOpIdRef = useRef<string | null>(null);

  const isDirty = Boolean(newAmount.trim()) || step1Closed !== null || step1Uncertain !== null;
  const leavePrompt =
    step1Closed !== null
      ? {
          title: es.catalog.rates.newValidityLeaveTitle,
          description: es.catalog.rates.newValidityLeaveDescription,
          confirmLabel: es.catalog.rates.newValidityLeaveConfirm,
        }
      : undefined;
  const unsaved = useUnsavedChangesRegistry("catalog-rates-new-validity", isDirty, leavePrompt);

  const parsedAmount = normalizeDecimalAmountInput(newAmount);
  const previewNewAmount = parsedAmount.ok
    ? `${parsedAmount.value} ${sourceRate.currency} ${formatChargeUnitLong(sourceRate.charge_unit)}`
    : `— ${sourceRate.currency} ${formatChargeUnitLong(sourceRate.charge_unit)}`;
  const previewClosedLastDay = isValidCalendarDate(newStartsOn)
    ? formatCalendarDate(previousCalendarDay(newStartsOn))
    : "—";
  const previewNewStart = isValidCalendarDate(newStartsOn) ? formatCalendarDate(newStartsOn) : "—";
  const previewNewEnd = sourceRate.ends_on
    ? formatCalendarDate(exclusiveEndToInclusiveLastDay(sourceRate.ends_on) ?? sourceRate.ends_on)
    : es.catalog.rates.noEndDate;

  async function executeStep2Only(
    step2OpId: string,
    step2Payload: Omit<TransferRateCreate, "operation_id">,
  ) {
    setPending(true);
    setStepError("");
    setStepOverlapId(null);
    setPrefetchedOverlapRate(null);
    try {
      await ratesApi.createTransferRate(membership, csrfToken, {
        ...step2Payload,
        operation_id: step2OpId,
      });
      unsaved.setDirty("catalog-rates-new-validity", false);
      onCompleted(
        formatCalendarDate(previousCalendarDay(step2Payload.starts_on)),
        formatCalendarDate(step2Payload.starts_on),
      );
    } catch (error) {
      if (isRateOverlapError(error)) {
        setStepOverlapId(error.existingId);
      }
      if (isUncertainWriteOutcome(error)) {
        setStepError(es.patterns.form.uncertainDescription);
      } else {
        const nextStep2OpId = crypto.randomUUID();
        step2PendingOpIdRef.current = nextStep2OpId;
        setStep1Closed((prev) => (prev ? { ...prev, step2OperationId: nextStep2OpId } : prev));
        setStepError(error instanceof Error ? error.message : es.catalog.rates.errorTitle);
      }
    } finally {
      setPending(false);
    }
  }

  async function executeStep1ThenStep2(
    step1OpId: string,
    step2OpId: string,
    cleanStartsOn: string,
    step2Payload: Omit<TransferRateCreate, "operation_id">,
  ) {
    setStepError("");
    setStepOverlapId(null);
    setPrefetchedOverlapRate(null);
    setPending(true);

    let closedRate: TransferRate;
    try {
      // Step 1: Close current rate with exclusive ends_on = newStartsOn (i.e. inclusive day before).
      closedRate = await ratesApi.reviseTransferRate(membership, csrfToken, sourceRate.id, {
        operation_id: step1OpId,
        expected_revision: sourceRate.revision,
        origin_id: sourceRate.origin_id,
        zone_id: sourceRate.zone_id,
        mode: sourceRate.mode,
        vehicle: sourceRate.vehicle,
        max_passengers: sourceRate.max_passengers,
        charge_unit: sourceRate.charge_unit,
        currency: sourceRate.currency,
        amount: sourceRate.amount,
        starts_on: sourceRate.starts_on,
        ends_on: cleanStartsOn,
        agency_id: sourceRate.agency_id,
        active: sourceRate.active,
        applies_both_directions: sourceRate.applies_both_directions,
      });
    } catch (error) {
      if (isUncertainWriteOutcome(error)) {
        setStep1Uncertain({
          step1OperationId: step1OpId,
          step2OperationId: step2OpId,
          startsOn: cleanStartsOn,
          step2Payload,
        });
        setStepError("");
      } else {
        setStep1Uncertain(null);
        step1OpRef.current = null;
        step2PendingOpIdRef.current = null;
        setStepError(error instanceof Error ? error.message : es.catalog.rates.errorTitle);
      }
      setPending(false);
      return;
    }

    step1OpRef.current = null;
    setStep1Uncertain(null);
    setStep1Closed({ closedRate, step2OperationId: step2OpId, step2Payload });
    onStep1Closed(closedRate);
    await executeStep2Only(step2OpId, step2Payload);
  }

  function handleDiscardStep1Uncertain() {
    setStep1Uncertain(null);
    setStepError("");
    step1OpRef.current = null;
    step2PendingOpIdRef.current = null;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;

    if (step1Closed) {
      await executeStep2Only(step1Closed.step2OperationId, step1Closed.step2Payload);
      return;
    }
    if (step1Uncertain) {
      await executeStep1ThenStep2(
        step1Uncertain.step1OperationId,
        step1Uncertain.step2OperationId,
        step1Uncertain.startsOn,
        step1Uncertain.step2Payload,
      );
      return;
    }

    const errors: { amount?: string; starts_on?: string } = {};
    const amountRes = normalizeDecimalAmountInput(newAmount);
    if (!amountRes.ok) {
      errors.amount = amountRes.error;
    }
    const cleanStartsOn = newStartsOn.trim();
    if (!isValidCalendarDate(cleanStartsOn)) {
      errors.starts_on = es.catalog.rates.startsOnRequired;
    } else if (cleanStartsOn <= sourceRate.starts_on) {
      errors.starts_on = es.catalog.rates.newValidityStartsMustFollow(
        formatCalendarDate(sourceRate.starts_on),
      );
    } else if (sourceRate.ends_on !== null && cleanStartsOn >= sourceRate.ends_on) {
      const currentLast = exclusiveEndToInclusiveLastDay(sourceRate.ends_on) ?? sourceRate.ends_on;
      errors.starts_on = es.catalog.rates.newValidityExceedsCurrentEnd(
        formatCalendarDate(currentLast),
      );
    }

    if (Object.keys(errors).length > 0 || !amountRes.ok) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setStepError("");
    setStepOverlapId(null);
    setPrefetchedOverlapRate(null);

    if (inactiveReasons.length > 0) {
      setStepError(es.catalog.rates.newValidityInactiveRefsBlocked(inactiveReasons.join(", ")));
      return;
    }

    const visibleOverlap = findVisibleOverlappingRate(
      sourceRate,
      cleanStartsOn,
      sourceRate.ends_on,
      visibleRates,
    );
    if (visibleOverlap) {
      setPrefetchedOverlapRate(visibleOverlap);
      setStepOverlapId(visibleOverlap.id);
      setStepError(es.catalog.rates.newValidityOverlapBlocked);
      return;
    }

    const signature = `${sourceRate.id}:${sourceRate.revision}:${cleanStartsOn}:${amountRes.value}`;
    if (!step1OpRef.current || step1OpRef.current.signature !== signature) {
      step1OpRef.current = { signature, opId: crypto.randomUUID() };
      step2PendingOpIdRef.current = crypto.randomUUID();
    }
    const step1OpId = step1OpRef.current.opId;
    const step2OpId = step2PendingOpIdRef.current ?? crypto.randomUUID();
    step2PendingOpIdRef.current = step2OpId;

    const step2Payload: Omit<TransferRateCreate, "operation_id"> = {
      expected_revision: 0,
      origin_id: sourceRate.origin_id,
      zone_id: sourceRate.zone_id,
      mode: sourceRate.mode,
      vehicle: sourceRate.vehicle,
      max_passengers: sourceRate.max_passengers,
      charge_unit: sourceRate.charge_unit,
      currency: sourceRate.currency,
      amount: amountRes.value,
      starts_on: cleanStartsOn,
      ends_on: sourceRate.ends_on,
      agency_id: sourceRate.agency_id,
      active: true,
      applies_both_directions: sourceRate.applies_both_directions,
    };

    await executeStep1ThenStep2(step1OpId, step2OpId, cleanStartsOn, step2Payload);
  }

  return (
    <section className="editor catalog-editor" aria-labelledby={headingId}>
      <div className="catalog-editor-header">
        <h2 id={headingId}>{es.catalog.rates.newValidityHeading(routeLabel)}</h2>
      </div>
      <p className="help">{es.catalog.rates.bookingPricePolicyNotice}</p>
      <p className="status lab-notice">
        {es.catalog.rates.newValiditySummary(
          formatTransferAmountDisplay(sourceRate),
          previewClosedLastDay,
          previewNewAmount,
          previewNewStart,
          previewNewEnd,
        )}
      </p>

      {step1Uncertain && !step1Closed && (
        <UncertainOperationBanner
          blockedByEdit={false}
          pending={pending}
          onRetryOriginal={() =>
            void executeStep1ThenStep2(
              step1Uncertain.step1OperationId,
              step1Uncertain.step2OperationId,
              step1Uncertain.startsOn,
              step1Uncertain.step2Payload,
            )
          }
          onDiscard={handleDiscardStep1Uncertain}
        />
      )}

      {step1Closed && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <div>
              <p>
                <strong>{es.catalog.rates.newValidityStep1ClosedTitle}</strong>
              </p>
              <p>
                {es.catalog.rates.newValidityStep1ClosedBody(
                  formatCalendarDate(previousCalendarDay(step1Closed.step2Payload.starts_on)),
                  step1Closed.closedRate.revision,
                )}
              </p>
              {stepError && <p className="error">{stepError}</p>}
            </div>
          </div>
          <div className="actions">
            <Button
              variant="primary"
              disabled={pending}
              onClick={() =>
                void executeStep2Only(step1Closed.step2OperationId, step1Closed.step2Payload)
              }
            >
              <RotateCw aria-hidden="true" />
              {es.catalog.rates.newValidityRetrySecondStep}
            </Button>
          </div>
        </div>
      )}

      {stepOverlapId && (
        <RateOverlapBanner
          ratesApi={ratesApi}
          membership={membership}
          existingId={stepOverlapId}
          initialRate={prefetchedOverlapRate}
          resolveAgencyName={resolvers.resolveAgencyName}
          onOpenExisting={onOpenExisting}
        />
      )}

      {!step1Closed && !step1Uncertain && stepError && (
        <p className="error" role="alert">
          {stepError}
        </p>
      )}

      <p className="help">{es.catalog.rates.directionLabel(sourceRate.applies_both_directions)}</p>
      <form className="catalog-editor" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div className="catalog-form-grid">
          <div className="field">
            <label htmlFor={amountId}>
              {es.catalog.rates.fields.amount} ({sourceRate.currency} ·{" "}
              {formatChargeUnitLong(sourceRate.charge_unit)})
            </label>
            <Input
              id={amountId}
              className="amount-input"
              inputMode="decimal"
              value={newAmount}
              disabled={pending || step1Closed !== null || step1Uncertain !== null}
              aria-invalid={fieldErrors.amount ? "true" : undefined}
              aria-describedby={fieldErrors.amount ? amountErrorId : amountHelpId}
              onChange={(event) => {
                setNewAmount(event.target.value);
                setFieldErrors((prev) => ({ ...prev, amount: undefined }));
              }}
            />
            {fieldErrors.amount ? (
              <p id={amountErrorId} className="field-error" role="alert">
                {fieldErrors.amount}
              </p>
            ) : (
              <p id={amountHelpId} className="help">
                {es.catalog.rates.amountHint}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor={startsOnId}>{es.catalog.rates.fields.starts_on}</label>
            <Input
              id={startsOnId}
              type="date"
              value={newStartsOn}
              disabled={pending || step1Closed !== null || step1Uncertain !== null}
              aria-invalid={fieldErrors.starts_on ? "true" : undefined}
              aria-describedby={fieldErrors.starts_on ? startsOnErrorId : undefined}
              onChange={(event) => {
                setNewStartsOn(event.target.value);
                setFieldErrors((prev) => ({ ...prev, starts_on: undefined }));
              }}
            />
            {fieldErrors.starts_on && (
              <p id={startsOnErrorId} className="field-error" role="alert">
                {fieldErrors.starts_on}
              </p>
            )}
          </div>
        </div>

        <div className="actions catalog-form-actions">
          {!step1Closed && !step1Uncertain && (
            <Button type="submit" variant="primary" disabled={pending}>
              {es.catalog.rates.newValidityStartButton}
            </Button>
          )}
          <Button onClick={onCancel} disabled={pending}>
            {es.catalog.actions.cancelForm}
          </Button>
        </div>
      </form>
    </section>
  );
}

export function TransferRatesSection({
  ratesApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
}: {
  ratesApi: RatesApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  search: CatalogUrlSearch;
  onSearchChange: (next: CatalogUrlSearch) => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = hasCapability(membership, "configuration.manage");
  const validOnFilterId = useId();

  const [editorState, setEditorState] = useState<RateEditorState>({ mode: "closed" });
  const [historyRate, setHistoryRate] = useState<TransferRate | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState("");
  const [toggleOverlapId, setToggleOverlapId] = useState<string | null>(null);
  const unsaved = useUnsavedChangesController();
  const blocker = useCatalogUnsavedBlocker();

  const activeFilterValue: "true" | "false" | undefined =
    search.status === "active" ? "true" : search.status === "inactive" ? "false" : undefined;
  const originFilterValue = search.origin_id !== "all" ? search.origin_id : undefined;
  const zoneFilterValue = search.zone_id !== "all" ? search.zone_id : undefined;
  const modeFilterValue = search.mode !== "all" ? search.mode : undefined;
  const agencyFilterValue = search.agency_id !== "all" ? search.agency_id : undefined;
  const validOnFilterValue = search.valid_on || undefined;

  const ratesQueryKey = scopedQueryKey(
    membership,
    "rates",
    "transfers",
    originFilterValue ?? "",
    zoneFilterValue ?? "",
    modeFilterValue ?? "",
    agencyFilterValue ?? "",
    activeFilterValue ?? "",
    validOnFilterValue ?? "",
    search.page,
  );

  const ratesQuery = useQuery({
    queryKey: ratesQueryKey,
    queryFn: ({ signal }) =>
      ratesApi.listTransferRates(
        membership,
        {
          origin_id: originFilterValue,
          zone_id: zoneFilterValue,
          mode: modeFilterValue,
          agency_id: agencyFilterValue,
          active: activeFilterValue,
          valid_on: validOnFilterValue,
          page: search.page,
        },
        signal,
      ),
  });

  const originsDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "origins-directory"),
    queryFn: ({ signal }) => loadOriginsDirectory(catalogApi, membership, signal),
  });

  const zonesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zones-directory"),
    queryFn: ({ signal }) => loadZonesDirectory(catalogApi, membership, signal),
  });

  const agenciesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agencies-directory"),
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
  });

  async function invalidateRatesCache() {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "rates"),
    });
  }

  const originById = originsDirectoryQuery.data?.byId;
  const zoneById = zonesDirectoryQuery.data?.byId;
  const agencyById = agenciesDirectoryQuery.data?.byId;

  const resolveOriginName = useCallback(
    (originId: string) => {
      const origin = originById?.get(originId);
      if (origin) {
        return origin.active ? origin.name : `${origin.name} (${es.catalog.places.statusInactive})`;
      }
      if (originsDirectoryQuery.isPending) {
        return es.catalog.rates.directoryLoadingLabel;
      }
      return es.catalog.rates.directoryUnavailableName;
    },
    [originById, originsDirectoryQuery.isPending],
  );

  const resolveZoneName = useCallback(
    (zoneId: string) => {
      const zone = zoneById?.get(zoneId);
      if (zone) {
        const label = `${zone.code} · ${zone.name}`;
        return zone.active ? label : `${label} (${es.catalog.zones.statusInactive})`;
      }
      if (zonesDirectoryQuery.isPending) {
        return es.catalog.rates.directoryLoadingLabel;
      }
      return es.catalog.rates.directoryUnavailableName;
    },
    [zoneById, zonesDirectoryQuery.isPending],
  );

  const resolveAgencyName = useCallback(
    (agencyId: string | null) => {
      if (!agencyId) return es.catalog.rates.generalAgency;
      const agency = agencyById?.get(agencyId);
      if (agency) {
        const base = agency.name ?? es.catalog.rates.directoryUnavailableName;
        if (!agency.active) return `${base} (${es.catalog.agencies.statusInactive})`;
        if (!agency.available) return `${base} (${es.catalog.parties.unavailableBadge})`;
        return base;
      }
      if (agenciesDirectoryQuery.isPending) {
        return es.catalog.rates.directoryLoadingLabel;
      }
      return es.catalog.rates.directoryUnavailableName;
    },
    [agenciesDirectoryQuery.isPending, agencyById],
  );

  const resolvers: TransferRateNameResolvers = useMemo(
    () => ({ resolveOriginName, resolveZoneName, resolveAgencyName }),
    [resolveAgencyName, resolveOriginName, resolveZoneName],
  );

  function describeRateRoute(rate: TransferRate): string {
    return `${resolveOriginName(rate.origin_id)} → ${resolveZoneName(rate.zone_id)} · ${rate.vehicle}`;
  }

  const toggle = useCatalogActivationToggle<TransferRate>({
    executeToggle: (rate, nextActive, operationId) =>
      ratesApi.reviseTransferRate(membership, csrfToken, rate.id, {
        operation_id: operationId,
        expected_revision: rate.revision,
        origin_id: rate.origin_id,
        zone_id: rate.zone_id,
        mode: rate.mode,
        vehicle: rate.vehicle,
        max_passengers: rate.max_passengers,
        charge_unit: rate.charge_unit,
        currency: rate.currency,
        amount: rate.amount,
        starts_on: rate.starts_on,
        ends_on: rate.ends_on,
        agency_id: rate.agency_id,
        active: nextActive,
        applies_both_directions: rate.applies_both_directions,
      }),
    activeOf: (rate) => rate.active,
    onSuccess: (updated) => {
      setToggleOverlapId(null);
      setFeedbackMessage(es.catalog.rates.updatedNotice);
      if (editorState.mode === "edit" && editorState.rate.id === updated.id) {
        setEditorState({ mode: "edit", rate: updated, reloadSeq: editorState.reloadSeq + 1 });
      }
      void invalidateRatesCache();
    },
    onError: (error) => {
      setToggleOverlapId(isRateOverlapError(error) ? error.existingId : null);
    },
  });

  function openCreate() {
    unsaved.requestLeaveConfirmation(() => {
      setToggleOverlapId(null);
      setFeedbackMessage("");
      setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
    });
  }

  function openEdit(rate: TransferRate) {
    unsaved.requestLeaveConfirmation(() => {
      setToggleOverlapId(null);
      setFeedbackMessage("");
      setEditorState({ mode: "edit", rate, reloadSeq: 0 });
    });
  }

  function openNewValidity(rate: TransferRate) {
    unsaved.requestLeaveConfirmation(() => {
      setToggleOverlapId(null);
      setFeedbackMessage("");
      setEditorState({ mode: "new_validity", rate, instanceKey: crypto.randomUUID() });
    });
  }

  async function openRateById(id: string) {
    const loadAndOpen = async () => {
      try {
        const fresh = await ratesApi.getTransferRate(membership, id);
        setFeedbackMessage(es.catalog.rates.reloadedNotice);
        setEditorState({ mode: "edit", rate: fresh, reloadSeq: 0 });
      } catch (error) {
        setFeedbackMessage(error instanceof Error ? error.message : es.catalog.rates.errorTitle);
      }
    };
    if (editorState.mode !== "closed") {
      unsaved.requestLeaveConfirmation(() => {
        void loadAndOpen();
      });
      return;
    }
    await loadAndOpen();
  }

  function openHistory(rate: TransferRate) {
    setHistoryRate(rate);
  }

  const hasFilters = Boolean(
    originFilterValue ||
      zoneFilterValue ||
      modeFilterValue ||
      agencyFilterValue ||
      activeFilterValue ||
      validOnFilterValue,
  );

  const extraSelects = useMemo<readonly FilterSelectConfig[]>(() => {
    const origins = originsDirectoryQuery.data?.places ?? [];
    const zones = zonesDirectoryQuery.data?.zones ?? [];
    const agencies = agenciesDirectoryQuery.data?.agencies ?? [];
    return [
      {
        key: "origin_id",
        label: es.catalog.rates.fields.origin_id,
        value: search.origin_id,
        options: [
          { value: "all", label: es.catalog.rates.allOrigins },
          ...origins.map((origin) => ({
            value: origin.id,
            label: origin.active
              ? origin.name
              : `${origin.name} (${es.catalog.places.statusInactive})`,
          })),
        ],
        onChange: (origin_id) => onSearchChange({ ...search, origin_id, page: 1 }),
      },
      {
        key: "zone_id",
        label: es.catalog.filters.zoneLabel,
        value: search.zone_id,
        options: [
          { value: "all", label: es.catalog.filters.allZones },
          ...zones.map((zone) => ({
            value: zone.id,
            label: zone.active
              ? `${zone.code} · ${zone.name}`
              : `${zone.code} · ${zone.name} (${es.catalog.zones.statusInactive})`,
          })),
        ],
        onChange: (zone_id) => onSearchChange({ ...search, zone_id, page: 1 }),
      },
      {
        key: "mode",
        label: es.catalog.rates.fields.mode,
        value: search.mode,
        options: [
          { value: "all", label: es.catalog.rates.allModes },
          ...TRANSFER_MODES.map((m) => ({
            value: m,
            label: formatTransferModeLabel(m),
          })),
        ],
        onChange: (mode) =>
          onSearchChange({ ...search, mode: mode as CatalogUrlSearch["mode"], page: 1 }),
      },
      {
        key: "agency_id",
        label: es.catalog.rates.fields.agency_id,
        value: search.agency_id,
        options: [
          { value: "all", label: es.catalog.rates.allAgencies },
          ...agencies.map((agency) => ({
            value: agency.id,
            label: resolveAgencyName(agency.id),
          })),
        ],
        onChange: (agency_id) => onSearchChange({ ...search, agency_id, page: 1 }),
      },
    ];
  }, [
    agenciesDirectoryQuery.data?.agencies,
    onSearchChange,
    originsDirectoryQuery.data?.places,
    resolveAgencyName,
    search,
    zonesDirectoryQuery.data?.zones,
  ]);

  const columns: readonly DataTableColumn<TransferRate>[] = [
    {
      key: "origin",
      header: es.catalog.rates.columns.origin,
      isRowHeader: true,
      render: (rate) => resolveOriginName(rate.origin_id),
    },
    {
      key: "zone",
      header: es.catalog.rates.columns.zone,
      render: (rate) => resolveZoneName(rate.zone_id),
    },
    {
      key: "modeVehicle",
      header: es.catalog.rates.columns.modeVehicle,
      render: (rate) => (
        <div className="place-name-cell">
          <span>
            {formatTransferModeLabel(rate.mode)} · {rate.vehicle}
          </span>
          <span className="help">{es.catalog.rates.maxPassengersInline(rate.max_passengers)}</span>
          <span className="help">
            {es.catalog.rates.directionLabel(rate.applies_both_directions)}
          </span>
        </div>
      ),
    },
    {
      key: "amount",
      header: es.catalog.rates.columns.amount,
      align: "right",
      render: (rate) => <span className="tabular-amount">{formatTransferAmountDisplay(rate)}</span>,
    },
    {
      key: "validity",
      header: es.catalog.rates.columns.validity,
      render: (rate) => formatTransferValidityWindow(rate.starts_on, rate.ends_on),
    },
    {
      key: "agency",
      header: es.catalog.rates.columns.agency,
      render: (rate) => resolveAgencyName(rate.agency_id),
    },
    {
      key: "status",
      header: es.catalog.rates.columns.status,
      render: (rate) => (
        <span className={rate.active ? "badge badge-active" : "badge badge-inactive"}>
          {rate.active ? es.catalog.rates.statusActive : es.catalog.rates.statusInactive}
        </span>
      ),
    },
    {
      key: "actions",
      header: es.catalog.rates.columns.actions,
      align: "right",
      render: (rate) => (
        <div className="catalog-row-actions">
          {canWrite && (
            <>
              <Button onClick={() => openEdit(rate)}>
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              {rate.active && (
                <Button onClick={() => openNewValidity(rate)}>
                  <CalendarPlus aria-hidden="true" />
                  {es.catalog.actions.newValidity}
                </Button>
              )}
              <Button
                onClick={() => {
                  setToggleOverlapId(null);
                  toggle.requestToggle(rate);
                }}
              >
                <Power aria-hidden="true" />
                {rate.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            </>
          )}
          <Button onClick={() => openHistory(rate)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  const rows = ratesQuery.data?.data ?? [];
  const listStatus = ratesQuery.isPending ? "loading" : ratesQuery.isError ? "error" : "ready";
  const anyDirectoryError =
    originsDirectoryQuery.isError || zonesDirectoryQuery.isError || agenciesDirectoryQuery.isError;
  const anyDirectoryTruncated = Boolean(
    originsDirectoryQuery.data?.truncated ||
      zonesDirectoryQuery.data?.truncated ||
      agenciesDirectoryQuery.data?.truncated,
  );

  function handleRetryFailedDirectories() {
    if (originsDirectoryQuery.isError) void originsDirectoryQuery.refetch();
    if (zonesDirectoryQuery.isError) void zonesDirectoryQuery.refetch();
    if (agenciesDirectoryQuery.isError) void agenciesDirectoryQuery.refetch();
  }

  return (
    <div className="catalog-section">
      <p className="help">{es.catalog.rates.bookingPricePolicyNotice}</p>

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={[
          { value: "all", label: es.catalog.statuses.all },
          { value: "active", label: es.catalog.rates.statusActive },
          { value: "inactive", label: es.catalog.rates.statusInactive },
        ]}
        extraSelects={extraSelects}
        extraActiveCount={search.valid_on ? 1 : 0}
        extraFields={
          <div className="filter-field filter-date">
            <label htmlFor={validOnFilterId}>{es.catalog.rates.fields.valid_on}</label>
            <div className="filter-date-row">
              <Input
                id={validOnFilterId}
                type="date"
                value={search.valid_on}
                onChange={(event) =>
                  onSearchChange({
                    ...search,
                    valid_on: isValidCalendarDate(event.target.value) ? event.target.value : "",
                    page: 1,
                  })
                }
              />
              <Button
                onClick={() =>
                  onSearchChange({ ...search, valid_on: todayInSantoDomingo(), page: 1 })
                }
              >
                {es.catalog.rates.applyTodayFilter}
              </Button>
              {search.valid_on && (
                <Button onClick={() => onSearchChange({ ...search, valid_on: "", page: 1 })}>
                  {es.catalog.rates.clearDateFilter}
                </Button>
              )}
            </div>
          </div>
        }
        onChange={(next) =>
          onSearchChange({
            ...search,
            status: next.status as CatalogUrlSearch["status"],
            page: next.page,
          })
        }
        onClearAll={() =>
          onSearchChange({
            ...search,
            status: "all",
            origin_id: "all",
            zone_id: "all",
            mode: "all",
            agency_id: "all",
            valid_on: "",
            page: 1,
          })
        }
        disabled={ratesQuery.isPending}
      />

      {anyDirectoryError && (
        <div className="zone-picker-error" role="alert">
          <span>{es.catalog.rates.directoriesErrorNotice}</span>
          <Button onClick={handleRetryFailedDirectories}>{es.catalog.actions.retry}</Button>
        </div>
      )}

      {anyDirectoryTruncated && (
        <p className="status lab-notice" role="status">
          {es.catalog.rates.directoryTruncatedNotice}
        </p>
      )}

      {feedbackMessage && (
        <p className="status lab-notice" role="status">
          {feedbackMessage}
        </p>
      )}

      {toggle.command.uncertain && (
        <UncertainOperationBanner
          blockedByEdit={toggle.command.blockedByUncertain}
          pending={toggle.command.pending}
          onRetryOriginal={() => void toggle.retryToggle()}
          onDiscard={toggle.command.discardUncertain}
        />
      )}

      {toggle.errorMessage && (
        <p className="error" role="alert">
          {toggle.errorMessage}
        </p>
      )}

      {toggleOverlapId && (
        <RateOverlapBanner
          ratesApi={ratesApi}
          membership={membership}
          existingId={toggleOverlapId}
          initialRate={rows.find((item) => item.id === toggleOverlapId) ?? null}
          resolveAgencyName={resolveAgencyName}
          onOpenExisting={(existingId) => {
            setToggleOverlapId(null);
            void openRateById(existingId);
          }}
        />
      )}

      {(editorState.mode === "create" || editorState.mode === "edit") && canWrite && (
        <TransferRateEditorForm
          key={
            editorState.mode === "edit"
              ? `edit:${editorState.rate.id}:${editorState.rate.revision}:${editorState.reloadSeq}`
              : `create:${editorState.instanceKey}`
          }
          ratesApi={ratesApi}
          catalogApi={catalogApi}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={editorState.mode}
          editingRate={editorState.mode === "edit" ? editorState.rate : null}
          origins={originsDirectoryQuery.data?.places ?? []}
          originsLoading={originsDirectoryQuery.isPending}
          originsError={originsDirectoryQuery.isError}
          onRetryOrigins={() => void originsDirectoryQuery.refetch()}
          zonesById={
            (zoneById as ReadonlyMap<
              string,
              { id: string; code: string; name: string; active: boolean; revision: number }
            >) ?? new Map()
          }
          agenciesById={agencyById ?? new Map()}
          resolvers={resolvers}
          onSaved={(_saved, wasEdit) => {
            setEditorState({ mode: "closed" });
            setFeedbackMessage(
              wasEdit ? es.catalog.rates.updatedNotice : es.catalog.rates.createdNotice,
            );
            void invalidateRatesCache();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
            })
          }
          onReloadRate={(fresh) => {
            setFeedbackMessage(es.catalog.rates.reloadedNotice);
            setEditorState((prev) => ({
              mode: "edit",
              rate: fresh,
              reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
            }));
            void invalidateRatesCache();
          }}
          onOpenExisting={(existingId) => void openRateById(existingId)}
        />
      )}

      {editorState.mode === "new_validity" && canWrite && (
        <TransferRateNewValidityPanel
          key={`new-validity:${editorState.rate.id}:${editorState.instanceKey}`}
          ratesApi={ratesApi}
          membership={membership}
          csrfToken={csrfToken}
          sourceRate={editorState.rate}
          routeLabel={describeRateRoute(editorState.rate)}
          visibleRates={rows}
          inactiveReasons={findNewValidityInactiveReasons(editorState.rate, {
            originActive: originById?.get(editorState.rate.origin_id)?.active,
            zoneActive: zoneById?.get(editorState.rate.zone_id)?.active,
            agencyActive: editorState.rate.agency_id
              ? agencyById?.get(editorState.rate.agency_id)?.active
              : undefined,
            agencyAvailable: editorState.rate.agency_id
              ? agencyById?.get(editorState.rate.agency_id)?.available
              : undefined,
          })}
          resolvers={resolvers}
          onStep1Closed={() => {
            void invalidateRatesCache();
          }}
          onCompleted={(closedLastDay, newStart) => {
            setEditorState({ mode: "closed" });
            setFeedbackMessage(es.catalog.rates.newValiditySuccessNotice(closedLastDay, newStart));
            void invalidateRatesCache();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
            })
          }
          onOpenExisting={(existingId) => void openRateById(existingId)}
        />
      )}

      <DataTable
        title={es.catalog.rates.tableTitle}
        caption={es.catalog.rates.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(rate) => rate.id}
        status={listStatus}
        loadingTitle={es.catalog.rates.loadingTitle}
        emptyTitle={hasFilters ? es.catalog.rates.emptyFilteredTitle : es.catalog.rates.emptyTitle}
        emptyDescription={
          hasFilters ? es.catalog.rates.emptyFilteredDescription : es.catalog.rates.emptyDescription
        }
        errorTitle={es.catalog.rates.errorTitle}
        onRetry={() => void ratesQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <Button variant="primary" onClick={openCreate}>
              <Plus aria-hidden="true" />
              {es.catalog.actions.createRate}
            </Button>
          ) : undefined
        }
        pagination={
          ratesQuery.data
            ? {
                page: ratesQuery.data.page,
                hasMore: ratesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: ratesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyRate && (
        <TransferRateHistoryPanel
          ratesApi={ratesApi}
          membership={membership}
          rateId={historyRate.id}
          rateLabel={describeRateRoute(historyRate)}
          resolvers={resolvers}
          onClose={() => setHistoryRate(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(rate) => es.catalog.rates.confirmToggleTitle(rate.active)}
        description={(rate) =>
          es.catalog.rates.confirmToggleDescription(describeRateRoute(rate), rate.active)
        }
        confirmLabel={(rate) => es.catalog.rates.confirmToggleAction(rate.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
