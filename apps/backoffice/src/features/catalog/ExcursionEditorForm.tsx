import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { type Path, useFieldArray } from "react-hook-form";
import type { Excursion, ExcursionsApi } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi, PartySupplierRead } from "../../api/parties-api";
import { hasCatalogTabAccess } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError, type ServerFieldErrors } from "../../lib/server-errors";
import {
  exclusiveEndToInclusiveLastDay,
  formatCalendarDate,
  inclusiveLastDayToExclusiveEnd,
} from "./catalog-format";
import { CatalogEditorSection } from "./catalog-shared";
import {
  buildExcursionConflictComparison,
  detectOverlappingSeasons,
  EXCURSION_MAX_DATE,
  EXCURSION_MAX_SEASON_END_INCLUSIVE,
  EXCURSION_MIN_DATE,
  hasExcursionSupplierVisibility,
  ISO_WEEKDAYS,
  isValidRdDate,
  isValidTimeHhMm,
  MAX_EXCURSION_CLOSED_DATES,
  MAX_EXCURSION_SEASONS,
  MAX_EXCURSION_SHIFTS,
  parseDurationInputs,
  splitDurationMinutes,
} from "./excursions-helpers";

export type ExcursionSeasonFormRow = {
  starts_on: string;
  ends_on: string;
};

export type ExcursionShiftFormRow = {
  shiftId: string | null;
  name: string;
  departure_time: string;
  active: boolean;
};

export type ExcursionFormValues = {
  name: string;
  description: string;
  duration_hours: string;
  duration_minutes: string;
  transport_included: boolean;
  children_allowed: boolean;
  infants_allowed: boolean;
  min_passengers: string;
  max_passengers: string;
  weekdays: number[];
  seasons: ExcursionSeasonFormRow[];
  closed_dates: string[];
  shifts: ExcursionShiftFormRow[];
  supplier_ids: string[];
  active: boolean;
};

const MAX_SUPPLIER_DIRECTORY_PAGES = 20;

async function loadActiveExcursionSuppliers(
  partiesApi: PartiesApi,
  membership: Membership,
  signal?: AbortSignal,
): Promise<readonly PartySupplierRead[]> {
  const byId = new Map<string, PartySupplierRead>();
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_SUPPLIER_DIRECTORY_PAGES) {
    const response = await partiesApi.listSuppliers(
      membership,
      { service: "excursion", active: "true", page },
      signal,
    );
    for (const supplier of response.data) {
      if (!byId.has(supplier.id)) {
        byId.set(supplier.id, supplier);
      }
    }
    hasMore = response.has_more;
    page += 1;
  }

  return Array.from(byId.values());
}

const allowedExcursionFields = new Set<Path<ExcursionFormValues>>([
  "name",
  "description",
  "duration_hours",
  "duration_minutes",
  "transport_included",
  "children_allowed",
  "infants_allowed",
  "min_passengers",
  "max_passengers",
  "weekdays",
  "seasons",
  "closed_dates",
  "shifts",
  "supplier_ids",
  "active",
  ...(Array.from({ length: MAX_EXCURSION_SHIFTS }, (_, index) => [
    `shifts.${index}.name`,
    `shifts.${index}.departure_time`,
  ]).flat() as Path<ExcursionFormValues>[]),
]);

const excursionFieldAliases: Readonly<Record<string, Path<ExcursionFormValues>>> = {
  duration_minutes: "duration_hours",
};

function buildDefaultExcursionValues(excursion: Excursion | null): ExcursionFormValues {
  const duration = splitDurationMinutes(excursion?.duration_minutes ?? null);
  return {
    name: excursion?.name ?? "",
    description: excursion?.description ?? "",
    duration_hours: duration.hours,
    duration_minutes: duration.minutes,
    transport_included: excursion?.transport_included ?? false,
    children_allowed: excursion?.children_allowed ?? true,
    infants_allowed: excursion?.infants_allowed ?? true,
    min_passengers: excursion?.min_passengers != null ? String(excursion.min_passengers) : "",
    max_passengers: excursion?.max_passengers != null ? String(excursion.max_passengers) : "",
    weekdays: excursion?.weekdays ? [...excursion.weekdays] : [...ISO_WEEKDAYS],
    seasons:
      excursion?.seasons.map((season) => ({
        starts_on: season.starts_on,
        ends_on: exclusiveEndToInclusiveLastDay(season.ends_on) ?? "",
      })) ?? [],
    closed_dates: excursion?.closed_dates ? [...excursion.closed_dates] : [],
    shifts:
      excursion && excursion.shifts.length > 0
        ? excursion.shifts.map((shift) => ({
            shiftId: shift.id,
            name: shift.name,
            departure_time: shift.departure_time,
            active: shift.active,
          }))
        : [{ shiftId: null, name: "", departure_time: "08:00", active: true }],
    supplier_ids: excursion?.supplier_ids ? [...excursion.supplier_ids] : [],
    active: excursion?.active ?? true,
  };
}

export function ExcursionEditorForm({
  excursionsApi,
  partiesApi,
  membership,
  csrfToken,
  mode,
  editingExcursion,
  onSaved,
  onReloadRecord,
  onCancel,
}: {
  excursionsApi: ExcursionsApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingExcursion: Excursion | null;
  onSaved: (excursion: Excursion, wasCreate: boolean) => void;
  onReloadRecord: (fresh: Excursion) => void;
  onCancel: () => void;
}) {
  const canSeeSuppliers =
    mode === "create"
      ? hasCatalogTabAccess(membership, "proveedores")
      : hasExcursionSupplierVisibility(editingExcursion);

  const suppliersQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "excursion-suppliers-directory"),
    enabled: canSeeSuppliers,
    queryFn: ({ signal }) => loadActiveExcursionSuppliers(partiesApi, membership, signal),
  });

  const supplierOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; active: boolean }>();
    for (const item of suppliersQuery.data ?? []) {
      map.set(item.id, { id: item.id, name: item.name ?? item.id, active: item.active });
    }
    for (const ref of editingExcursion?.suppliers ?? []) {
      if (!map.has(ref.id)) {
        map.set(ref.id, { id: ref.id, name: ref.name ?? ref.id, active: false });
      }
    }
    return Array.from(map.values());
  }, [editingExcursion?.suppliers, suppliersQuery.data]);

  const [closedDateDraft, setClosedDateDraft] = useState("");
  const [closedDateError, setClosedDateError] = useState("");
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const pendingFocusRef = useRef<(() => void) | null>(null);

  const addSeasonBtnRef = useRef<HTMLButtonElement | null>(null);
  const seasonStartRefs = useRef<Array<HTMLInputElement | null>>([]);
  const closedDateInputRef = useRef<HTMLInputElement | null>(null);
  const closedDateRemoveRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const addShiftBtnRef = useRef<HTMLButtonElement | null>(null);
  const shiftNameRefs = useRef<Array<HTMLInputElement | null>>([]);

  const nameId = useId();
  const descriptionId = useId();
  const closedDateInputId = useId();

  const defaultValues = useMemo(
    () => buildDefaultExcursionValues(editingExcursion),
    [editingExcursion],
  );

  const verifiedSuppliers = useRef<{ operationId: string; ids: string[] } | null>(null);
  const controller = useServerValidatedForm<ExcursionFormValues, Excursion>({
    defaultValues,
    allowedFields: allowedExcursionFields,
    fieldAliases: excursionFieldAliases,
    expectedRevision: mode === "edit" && editingExcursion ? editingExcursion.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      const clientErrors = collectExcursionValidationErrors(values);
      if (Object.keys(clientErrors).length > 0) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: clientErrors,
          uncertain: false,
        });
      }
      let supplierIds = canSeeSuppliers ? [...values.supplier_ids] : [];
      if (mode === "edit" && editingExcursion && !canSeeSuppliers) {
        if (verifiedSuppliers.current?.operationId !== operationId) {
          const fresh = await excursionsApi
            .getExcursion(membership, editingExcursion.id)
            .catch(() => {
              throw new ApiRequestError(
                422,
                "validation_failed",
                es.catalog.excursions.supplierVisibilityRequired,
                {
                  uncertain: false,
                },
              );
            });
          if (!hasExcursionSupplierVisibility(fresh)) {
            throw new ApiRequestError(
              422,
              "validation_failed",
              es.catalog.excursions.supplierVisibilityRequired,
              {
                uncertain: false,
              },
            );
          }
          if (fresh.revision !== editingExcursion.revision) {
            throw new ApiRequestError(409, "revision_conflict", es.patterns.conflict.title, {
              currentRevision: fresh.revision,
              uncertain: false,
            });
          }
          verifiedSuppliers.current = {
            operationId,
            ids: (fresh.suppliers ?? []).map(({ id }) => id),
          };
        }
        supplierIds = verifiedSuppliers.current.ids;
      }
      const duration = parseDurationInputs(values.duration_hours, values.duration_minutes);
      const minTrim = values.min_passengers.trim();
      const maxTrim = values.max_passengers.trim();
      const basePayload = {
        operation_id: operationId,
        name: values.name.trim(),
        description: values.description.trim() || null,
        active: values.active,
        duration_minutes: duration.value,
        transport_included: values.transport_included,
        children_allowed: values.children_allowed,
        infants_allowed: values.infants_allowed,
        min_passengers: minTrim ? Number(minTrim) : null,
        max_passengers: maxTrim ? Number(maxTrim) : null,
        weekdays: [...values.weekdays].sort((a, b) => a - b),
        seasons: values.seasons.map((season) => ({
          starts_on: season.starts_on.trim(),
          ends_on: inclusiveLastDayToExclusiveEnd(season.ends_on),
        })),
        closed_dates: [...values.closed_dates],
        shifts: values.shifts.map((shift) => ({
          id: shift.shiftId,
          name: shift.name.trim(),
          departure_time: shift.departure_time.trim(),
          active: shift.active,
        })),
        supplier_ids: supplierIds,
      };

      if (mode === "edit" && editingExcursion) {
        return excursionsApi.reviseExcursion(membership, csrfToken, editingExcursion.id, {
          ...basePayload,
          expected_revision: editingExcursion.revision,
        });
      }
      return excursionsApi.createExcursion(membership, csrfToken, {
        ...basePayload,
        expected_revision: 0,
      });
    },
    onSuccess: (saved) => {
      onSaved(saved, mode === "create");
    },
  });

  const { form } = controller;
  const {
    register,
    control,
    watch,
    setValue,
    clearErrors,
    formState: { errors, isDirty },
  } = form;

  // Single-hop registration directly in UnsavedChangesProvider (no parent callback hop).
  useUnsavedChangesRegistry("catalog-excursion-editor", isDirty);

  const seasonsArray = useFieldArray({ control, name: "seasons" });
  const shiftsArray = useFieldArray({ control, name: "shifts" });

  const watchedWeekdays = watch("weekdays");
  const watchedSeasons = watch("seasons");
  const watchedClosedDates = watch("closed_dates");
  const watchedShifts = watch("shifts");
  const watchedSuppliers = watch("supplier_ids");
  const hasOverlappingSeasons = detectOverlappingSeasons(watchedSeasons);

  useEffect(() => {
    const task = pendingFocusRef.current;
    if (!task) return;
    pendingFocusRef.current = null;
    task();
  });

  function toggleWeekday(day: number) {
    const current = form.getValues("weekdays");
    const next = current.includes(day)
      ? current.filter((item) => item !== day)
      : [...current, day].sort((a, b) => a - b);
    setValue("weekdays", next, { shouldDirty: true });
    if (next.length > 0) {
      clearErrors("weekdays");
    }
  }

  function toggleSupplier(supplierId: string) {
    const current = form.getValues("supplier_ids");
    const next = current.includes(supplierId)
      ? current.filter((item) => item !== supplierId)
      : [...current, supplierId];
    setValue("supplier_ids", next, { shouldDirty: true });
  }

  function handleAddSeason() {
    if (seasonsArray.fields.length >= MAX_EXCURSION_SEASONS) return;
    const nextIndex = seasonsArray.fields.length;
    pendingFocusRef.current = () => {
      seasonStartRefs.current[nextIndex]?.focus();
    };
    seasonsArray.append({ starts_on: "", ends_on: "" });
    clearErrors("seasons");
    setLiveAnnouncement(es.catalog.excursions.form.announcements.seasonAdded(nextIndex + 1));
  }

  function handleRemoveSeason(index: number) {
    const remaining = seasonsArray.fields.length - 1;
    const focusIndex = index < remaining ? index : remaining - 1;
    pendingFocusRef.current = () => {
      if (focusIndex >= 0) {
        seasonStartRefs.current[focusIndex]?.focus();
      } else {
        addSeasonBtnRef.current?.focus();
      }
    };
    seasonsArray.remove(index);
    clearErrors("seasons");
    setLiveAnnouncement(es.catalog.excursions.form.announcements.seasonRemoved(remaining));
  }

  function handleAddClosedDate() {
    const candidate = closedDateDraft.trim();
    const current = form.getValues("closed_dates");
    const v = es.catalog.excursions.form.validation;

    if (!isValidRdDate(candidate)) {
      setClosedDateError(v.closedDateInvalid);
      return;
    }
    if (current.includes(candidate)) {
      setClosedDateError(v.closedDateDuplicate);
      return;
    }
    if (current.length >= MAX_EXCURSION_CLOSED_DATES) {
      setClosedDateError(v.closedDatesMax);
      return;
    }

    const next = [...current, candidate].sort();
    setValue("closed_dates", next, { shouldDirty: true });
    setClosedDateDraft("");
    setClosedDateError("");
    clearErrors("closed_dates");
    setLiveAnnouncement(
      es.catalog.excursions.form.announcements.closedDateAdded(formatCalendarDate(candidate)),
    );
    closedDateInputRef.current?.focus();
  }

  function handleRemoveClosedDate(index: number) {
    const current = form.getValues("closed_dates");
    const target = current[index];
    const next = current.filter((_, idx) => idx !== index);
    const focusIndex = index < next.length ? index : next.length - 1;
    pendingFocusRef.current = () => {
      if (focusIndex >= 0) {
        closedDateRemoveRefs.current[focusIndex]?.focus();
      } else {
        closedDateInputRef.current?.focus();
      }
    };
    setValue("closed_dates", next, { shouldDirty: true });
    if (target) {
      setLiveAnnouncement(
        es.catalog.excursions.form.announcements.closedDateRemoved(formatCalendarDate(target)),
      );
    }
  }

  function handleAddShift() {
    if (shiftsArray.fields.length >= MAX_EXCURSION_SHIFTS) return;
    const nextIndex = shiftsArray.fields.length;
    pendingFocusRef.current = () => {
      shiftNameRefs.current[nextIndex]?.focus();
    };
    shiftsArray.append({ shiftId: null, name: "", departure_time: "", active: true });
    clearErrors("shifts");
    setLiveAnnouncement(es.catalog.excursions.form.announcements.shiftAdded(nextIndex + 1));
  }

  function handleShiftAction(index: number) {
    const row = form.getValues(`shifts.${index}`);
    if (row.shiftId) {
      const nextActive = !row.active;
      setValue(`shifts.${index}.active`, nextActive, { shouldDirty: true });
      clearErrors("shifts");
      setLiveAnnouncement(
        nextActive
          ? es.catalog.excursions.form.announcements.shiftReactivated(
              row.name.trim() || es.catalog.excursions.form.shiftItemLabel(index),
            )
          : es.catalog.excursions.form.announcements.shiftDeactivated(
              row.name.trim() || es.catalog.excursions.form.shiftItemLabel(index),
            ),
      );
      return;
    }

    const remaining = shiftsArray.fields.length - 1;
    const focusIndex = index < remaining ? index : remaining - 1;
    pendingFocusRef.current = () => {
      if (focusIndex >= 0) {
        shiftNameRefs.current[focusIndex]?.focus();
      } else {
        addShiftBtnRef.current?.focus();
      }
    };
    shiftsArray.remove(index);
    clearErrors("shifts");
    setLiveAnnouncement(es.catalog.excursions.form.announcements.shiftRemoved(remaining));
  }

  function collectExcursionValidationErrors(values: ExcursionFormValues): ServerFieldErrors {
    const out: ServerFieldErrors = {};
    const v = es.catalog.excursions.form.validation;

    const trimmedName = values.name.trim();
    if (!trimmedName) {
      out.name = v.nameRequired;
    } else if (trimmedName.length > 160) {
      out.name = v.nameTooLong;
    }

    if (values.description.trim().length > 2000) {
      out.description = v.descriptionTooLong;
    }

    const duration = parseDurationInputs(values.duration_hours, values.duration_minutes);
    if (duration.error) {
      out.duration_hours = duration.error;
    }

    const minTrim = values.min_passengers.trim();
    const maxTrim = values.max_passengers.trim();
    const minVal = minTrim ? Number(minTrim) : null;
    const maxVal = maxTrim ? Number(maxTrim) : null;

    if (minTrim && (!/^\d+$/.test(minTrim) || !minVal || minVal < 1 || minVal > 999)) {
      out.min_passengers = v.passengerRange;
    }
    if (maxTrim && (!/^\d+$/.test(maxTrim) || !maxVal || maxVal < 1 || maxVal > 999)) {
      out.max_passengers = v.passengerRange;
    } else if (minVal !== null && maxVal !== null && minVal >= 1 && minVal > maxVal) {
      out.max_passengers = v.passengerOrder;
    }

    if (values.weekdays.length === 0) {
      out.weekdays = v.weekdaysRequired;
    }

    if (values.seasons.length > MAX_EXCURSION_SEASONS) {
      out.seasons = v.seasonsMax;
    } else {
      for (const season of values.seasons) {
        const start = season.starts_on.trim();
        const end = season.ends_on.trim();
        if (!start) {
          out.seasons = v.seasonStartRequired;
          break;
        }
        if (!isValidRdDate(start) || (end && !isValidRdDate(end))) {
          out.seasons = v.seasonDateBounds;
          break;
        }
        if (end && end > EXCURSION_MAX_SEASON_END_INCLUSIVE) {
          out.seasons = v.seasonEndMaxBound;
          break;
        }
        if (end && start > end) {
          out.seasons = v.seasonOrder;
          break;
        }
      }
    }

    if (values.closed_dates.length > MAX_EXCURSION_CLOSED_DATES) {
      out.closed_dates = v.closedDatesMax;
    }

    if (values.shifts.length === 0) {
      out.shifts = v.shiftsRequired;
    } else if (values.shifts.length > MAX_EXCURSION_SHIFTS) {
      out.shifts = v.shiftsMax;
    } else {
      let activeCount = 0;
      for (let i = 0; i < values.shifts.length; i += 1) {
        const shift = values.shifts[i];
        const shiftName = shift.name.trim();
        if (!shiftName) {
          out[`shifts.${i}.name`] = v.shiftNameRequired;
        } else if (shiftName.length > 80) {
          out[`shifts.${i}.name`] = v.shiftNameTooLong;
        }
        if (!isValidTimeHhMm(shift.departure_time)) {
          out[`shifts.${i}.departure_time`] = v.shiftTimeInvalid;
        }
        if (shift.active) {
          activeCount += 1;
        }
      }
      if (values.active && activeCount === 0) {
        out.shifts = v.activeShiftRequired;
      }
    }

    return out;
  }

  const f = es.catalog.excursions.form;

  return (
    <CatalogEditorSection
      heading={
        mode === "edit" && editingExcursion ? f.editHeading(editingExcursion.name) : f.createHeading
      }
      mode={mode}
      editingRecord={editingExcursion}
      controller={controller}
      errorFallback={es.catalog.errors.unknownFailure}
      fetchLatest={(id, signal) => excursionsApi.getExcursion(membership, id, signal)}
      buildConflictComparison={(server) => {
        const values = form.getValues();
        const parsedDuration = parseDurationInputs(values.duration_hours, values.duration_minutes);
        return buildExcursionConflictComparison(
          {
            ...values,
            durationMinutes: parsedDuration.error ? null : parsedDuration.value,
          },
          server,
          (ids) =>
            ids.map((id) => supplierOptions.find((item) => item.id === id)?.name ?? id).join(", "),
        );
      }}
      onReloadRecord={onReloadRecord}
    >
      {({ disabling }) => (
        <div className="excursion-editor-form">
          <p className="sr-only" aria-live="polite">
            {liveAnnouncement}
          </p>

          <fieldset disabled={disabling}>
            <div className="excursion-form-grid">
              <div>
                <FormField
                  id={nameId}
                  label={f.nameLabel}
                  required
                  maxLength={160}
                  error={errors.name?.message}
                  {...register("name")}
                />
              </div>

              <div className="excursion-duration-group">
                <fieldset className="excursion-subfield">
                  <legend>{f.durationLegend}</legend>
                  <div className="excursion-inline-pair">
                    <div className="field-block">
                      <FormField
                        label={f.durationHoursLabel}
                        type="number"
                        min={0}
                        max={168}
                        step={1}
                        error={errors.duration_hours?.message}
                        {...register("duration_hours")}
                      />
                    </div>
                    <div className="field-block">
                      <FormField
                        label={f.durationMinutesLabel}
                        type="number"
                        min={0}
                        max={59}
                        step={1}
                        error={errors.duration_minutes?.message}
                        {...register("duration_minutes")}
                      />
                    </div>
                  </div>
                  <p className="help">{f.durationHint}</p>
                </fieldset>
              </div>
            </div>

            <div className="field-block">
              <label htmlFor={descriptionId}>{f.descriptionLabel}</label>
              <textarea
                id={descriptionId}
                className="input"
                rows={3}
                maxLength={2000}
                aria-invalid={errors.description ? "true" : undefined}
                {...register("description")}
              />
              <p className="help">{f.descriptionHint}</p>
              {errors.description?.message && (
                <p className="field-error" role="alert">
                  {errors.description.message}
                </p>
              )}
            </div>

            <div className="excursion-form-grid">
              <div className="field-block">
                <FormField
                  label={f.minPassengersLabel}
                  type="number"
                  min={1}
                  max={999}
                  step={1}
                  hint={f.passengersHint}
                  error={errors.min_passengers?.message}
                  {...register("min_passengers")}
                />
              </div>
              <div className="field-block">
                <FormField
                  label={f.maxPassengersLabel}
                  type="number"
                  min={1}
                  max={999}
                  step={1}
                  hint={f.passengersHint}
                  error={errors.max_passengers?.message}
                  {...register("max_passengers")}
                />
              </div>
            </div>

            <div className="excursion-checkbox-cluster">
              <label className="checkbox-row">
                <input type="checkbox" {...register("transport_included")} />
                <span>{f.transportIncludedLabel}</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" {...register("children_allowed")} />
                <span>{f.childrenAllowedLabel}</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" {...register("infants_allowed")} />
                <span>{f.infantsAllowedLabel}</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" {...register("active")} />
                <span>{f.activeLabel}</span>
              </label>
            </div>

            <fieldset className="excursion-subfield">
              <legend>{f.weekdaysLegend}</legend>
              <div className="excursion-weekdays-grid">
                {ISO_WEEKDAYS.map((day) => {
                  const checked = watchedWeekdays.includes(day);
                  return (
                    <label key={day} className="excursion-weekday-pill">
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-label={es.catalog.excursions.weekdaysFull[day]}
                        onChange={() => toggleWeekday(day)}
                      />
                      <span>{es.catalog.excursions.weekdaysShort[day]}</span>
                    </label>
                  );
                })}
              </div>
              {errors.weekdays?.message && (
                <p className="field-error" role="alert">
                  {errors.weekdays.message}
                </p>
              )}
            </fieldset>

            <fieldset className="excursion-subfield">
              <legend>{f.seasonsLegend}</legend>
              <p className="help">{f.seasonsHint}</p>

              {hasOverlappingSeasons && (
                <div className="status excursion-warning" role="status">
                  <AlertTriangle aria-hidden="true" />
                  <span>{f.seasonOverlapWarning}</span>
                </div>
              )}

              {seasonsArray.fields.length === 0 ? (
                <p className="muted">{f.seasonsEmpty}</p>
              ) : (
                <div className="excursion-dynamic-list">
                  {seasonsArray.fields.map((field, index) => {
                    const startReg = register(`seasons.${index}.starts_on`);
                    return (
                      <div key={field.id} className="excursion-dynamic-row">
                        <div>
                          <label htmlFor={`${field.id}-start`}>
                            {`${f.seasonItemLabel(index)} · ${f.seasonStartLabel}`}
                          </label>
                          <Input
                            id={`${field.id}-start`}
                            type="date"
                            min={EXCURSION_MIN_DATE}
                            max={EXCURSION_MAX_DATE}
                            {...startReg}
                            ref={(el) => {
                              startReg.ref(el);
                              seasonStartRefs.current[index] = el;
                            }}
                          />
                        </div>
                        <div>
                          <label htmlFor={`${field.id}-end`}>{f.seasonEndLabel}</label>
                          <Input
                            id={`${field.id}-end`}
                            type="date"
                            min={EXCURSION_MIN_DATE}
                            max={EXCURSION_MAX_SEASON_END_INCLUSIVE}
                            {...register(`seasons.${index}.ends_on`)}
                          />
                        </div>
                        <div className="excursion-row-action">
                          <Button
                            onClick={() => handleRemoveSeason(index)}
                            aria-label={`${f.removeSeason} ${index + 1}`}
                          >
                            <Trash2 aria-hidden="true" />
                            {f.removeSeason}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {errors.seasons?.message && (
                <p className="field-error" role="alert">
                  {errors.seasons.message}
                </p>
              )}

              <div className="actions">
                <Button
                  ref={addSeasonBtnRef}
                  disabled={seasonsArray.fields.length >= MAX_EXCURSION_SEASONS}
                  onClick={handleAddSeason}
                >
                  <Plus aria-hidden="true" />
                  {f.addSeason}
                </Button>
              </div>
            </fieldset>

            <fieldset className="excursion-subfield">
              <legend>{f.closedDatesLegend}</legend>
              <div className="excursion-inline-add">
                <div>
                  <label htmlFor={closedDateInputId}>{f.closedDateInputLabel}</label>
                  <Input
                    ref={closedDateInputRef}
                    id={closedDateInputId}
                    type="date"
                    min={EXCURSION_MIN_DATE}
                    max={EXCURSION_MAX_DATE}
                    value={closedDateDraft}
                    onChange={(event) => {
                      setClosedDateDraft(event.target.value);
                      if (closedDateError) setClosedDateError("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handleAddClosedDate();
                      }
                    }}
                  />
                </div>
                <Button
                  disabled={watchedClosedDates.length >= MAX_EXCURSION_CLOSED_DATES}
                  onClick={handleAddClosedDate}
                >
                  <Plus aria-hidden="true" />
                  {f.addClosedDate}
                </Button>
              </div>
              {closedDateError && (
                <p className="field-error" role="alert">
                  {closedDateError}
                </p>
              )}
              {errors.closed_dates?.message && (
                <p className="field-error" role="alert">
                  {errors.closed_dates.message}
                </p>
              )}
              {watchedClosedDates.length === 0 ? (
                <p className="muted">{f.closedDatesEmpty}</p>
              ) : (
                <ul className="excursion-closed-dates-list">
                  {watchedClosedDates.map((dateValue, index) => {
                    const formattedDate = formatCalendarDate(dateValue);
                    return (
                      <li key={dateValue} className="excursion-chip">
                        <span>{formattedDate}</span>
                        <Button
                          ref={(el) => {
                            closedDateRemoveRefs.current[index] = el;
                          }}
                          aria-label={f.removeClosedDate(formattedDate)}
                          onClick={() => handleRemoveClosedDate(index)}
                        >
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </fieldset>

            <fieldset className="excursion-subfield">
              <legend>{f.shiftsLegend}</legend>
              <p className="help">{f.shiftsHint}</p>

              <div className="excursion-dynamic-list">
                {shiftsArray.fields.map((field, index) => {
                  const row = watchedShifts[index];
                  const isSaved = Boolean(row?.shiftId);
                  const isShiftActive = row?.active ?? true;
                  const nameReg = register(`shifts.${index}.name`);
                  const nameErr = errors.shifts?.[index]?.name?.message;
                  const timeErr = errors.shifts?.[index]?.departure_time?.message;

                  return (
                    <div
                      key={field.id}
                      className={`excursion-dynamic-row ${!isShiftActive ? "excursion-row-inactive" : ""}`}
                    >
                      <div>
                        <label htmlFor={`${field.id}-shift-name`}>
                          {`${f.shiftItemLabel(index)} · ${f.shiftNameLabel}`}
                        </label>
                        <Input
                          id={`${field.id}-shift-name`}
                          maxLength={80}
                          aria-invalid={nameErr ? "true" : undefined}
                          {...nameReg}
                          ref={(el) => {
                            nameReg.ref(el);
                            shiftNameRefs.current[index] = el;
                          }}
                        />
                        {nameErr && (
                          <p className="field-error" role="alert">
                            {nameErr}
                          </p>
                        )}
                      </div>
                      <div>
                        <label htmlFor={`${field.id}-shift-time`}>{f.shiftTimeLabel}</label>
                        <Input
                          id={`${field.id}-shift-time`}
                          type="time"
                          aria-invalid={timeErr ? "true" : undefined}
                          {...register(`shifts.${index}.departure_time`)}
                        />
                        {timeErr && (
                          <p className="field-error" role="alert">
                            {timeErr}
                          </p>
                        )}
                      </div>
                      <div className="excursion-row-action">
                        {isSaved && !isShiftActive && (
                          <span className="badge badge-inactive">{f.shiftSavedInactiveBadge}</span>
                        )}
                        <Button
                          onClick={() => handleShiftAction(index)}
                          aria-label={
                            isSaved
                              ? isShiftActive
                                ? `${f.deactivateShift} ${index + 1}`
                                : `${f.reactivateShift} ${index + 1}`
                              : `${f.removeShift} ${index + 1}`
                          }
                        >
                          {isSaved ? (
                            isShiftActive ? (
                              <>
                                <Trash2 aria-hidden="true" />
                                {f.deactivateShift}
                              </>
                            ) : (
                              <>
                                <RotateCcw aria-hidden="true" />
                                {f.reactivateShift}
                              </>
                            )
                          ) : (
                            <>
                              <Trash2 aria-hidden="true" />
                              {f.removeShift}
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {errors.shifts?.message && (
                <p className="field-error" role="alert">
                  {errors.shifts.message}
                </p>
              )}

              <div className="actions">
                <Button
                  ref={addShiftBtnRef}
                  disabled={shiftsArray.fields.length >= MAX_EXCURSION_SHIFTS}
                  onClick={handleAddShift}
                >
                  <Plus aria-hidden="true" />
                  {f.addShift}
                </Button>
              </div>
            </fieldset>

            {canSeeSuppliers && (
              <fieldset className="excursion-subfield">
                <legend>{f.suppliersLegend}</legend>
                <p className="help">{f.suppliersHint}</p>
                {suppliersQuery.isPending ? (
                  <p className="muted" role="status">
                    {f.suppliersLoading}
                  </p>
                ) : suppliersQuery.isError ? (
                  <p className="error" role="alert">
                    {f.suppliersError}
                  </p>
                ) : supplierOptions.length === 0 ? (
                  <p className="muted">{f.suppliersEmpty}</p>
                ) : (
                  <div className="excursion-suppliers-grid">
                    {supplierOptions.map((supplier) => {
                      const checked = watchedSuppliers.includes(supplier.id);
                      return (
                        <label key={supplier.id} className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSupplier(supplier.id)}
                          />
                          <span>
                            {supplier.name}
                            {!supplier.active ? ` (${es.catalog.excursions.statusInactive})` : ""}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </fieldset>
            )}

            <div className="actions catalog-form-actions">
              <Button
                type="submit"
                variant="primary"
                pending={disabling}
                pendingLabel={es.patterns.form.submitting}
              >
                {es.catalog.actions.save}
              </Button>
              <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
            </div>
          </fieldset>
        </div>
      )}
    </CatalogEditorSection>
  );
}
