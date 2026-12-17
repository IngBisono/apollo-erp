import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, History, MapPinned, Pencil, Plus, Power, Upload } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  type CatalogApi,
  type CatalogPlace,
  type CatalogPlaceType,
  type CatalogZone,
  loadZonesDirectory,
} from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { FormField } from "../../components/FormField";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { PlaceHistoryPanel } from "./CatalogHistoryPanel";
import {
  describePlaceStatusText,
  formatAssignmentWindow,
  formatCalendarDate,
  formatPlaceTypeLabel,
  isHubPlaceType,
  splitPlaceZoneAssignments,
  todayInSantoDomingo,
} from "./catalog-format";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import { CatalogImportPanel } from "./import/CatalogImportPanel";
import { createPlaceDuplicateVerifier } from "./import/duplicate-verifiers";
import { ZonePicker } from "./ZonePicker";

type PlaceFormValues = {
  type: CatalogPlaceType;
  name: string;
  iata_code: string;
  aliases_text: string;
  access_instructions: string;
  active: boolean;
  initial_zone_id: string;
  initial_starts_on: string;
};

type PlaceZoneAssignValues = {
  zone_id: string;
  starts_on: string;
};

const PLACE_TYPES: readonly CatalogPlaceType[] = [
  "airport",
  "seaport",
  "lodging",
  "point_of_interest",
];

const allowedPlaceFields = new Set<keyof PlaceFormValues>([
  "type",
  "name",
  "iata_code",
  "aliases_text",
  "access_instructions",
  "active",
  "initial_zone_id",
  "initial_starts_on",
]);

const allowedAssignFields = new Set<keyof PlaceZoneAssignValues>(["zone_id", "starts_on"]);

function parseAliasesInput(raw: string): { aliases?: string[]; error?: string } {
  const parts = raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length > 5) {
    return { error: es.catalog.places.aliasesTooMany };
  }
  if (parts.some((item) => item.length > 80)) {
    return { error: es.catalog.places.aliasTooLong };
  }
  return { aliases: parts };
}

function PlaceEditorForm({
  catalogApi,
  membership,
  csrfToken,
  mode,
  editingPlace,
  onSaved,
  onCancel,
  onReloadPlace,
  onOpenExisting,
  onDirtyChange,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingPlace: CatalogPlace | null;
  onSaved: (place: CatalogPlace, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadPlace: (place: CatalogPlace) => void;
  onOpenExisting: (existingId: string) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const typeSelectId = useId();
  const instructionsId = useId();
  const instructionsHelpId = useId();
  const [iataNotice, setIataNotice] = useState("");
  const prevTypeRef = useRef<CatalogPlaceType>(editingPlace?.type ?? "lodging");

  const writeMutation = useMutation({
    mutationFn: async (vars: { values: PlaceFormValues; operationId: string }) => {
      const { values, operationId } = vars;
      const isAirport = values.type === "airport";
      const trimmedIata = values.iata_code.trim().toUpperCase();
      const parsedAliases = parseAliasesInput(values.aliases_text);
      const aliases = parsedAliases.aliases ?? [];
      const instructions = values.access_instructions.trim();

      if (mode === "edit" && editingPlace) {
        // Editing place attributes must never attach zone_assignment.
        return catalogApi.revisePlace(membership, csrfToken, editingPlace.id, {
          operation_id: operationId,
          expected_revision: editingPlace.revision,
          type: values.type,
          name: values.name.trim(),
          iata_code: isAirport && trimmedIata ? trimmedIata : null,
          aliases,
          access_instructions: instructions ? instructions : null,
          active: values.active,
        });
      }

      const initialZoneId = values.initial_zone_id.trim();
      const attachInitialZone = !isHubPlaceType(values.type) && initialZoneId !== "";

      return catalogApi.createPlace(membership, csrfToken, {
        operation_id: operationId,
        expected_revision: 0,
        type: values.type,
        name: values.name.trim(),
        iata_code: isAirport && trimmedIata ? trimmedIata : null,
        aliases,
        access_instructions: instructions ? instructions : null,
        active: values.active,
        ...(attachInitialZone
          ? {
              zone_assignment: {
                zone_id: initialZoneId,
                starts_on: values.initial_starts_on || todayInSantoDomingo(),
              },
            }
          : {}),
      });
    },
  });

  const controller = useServerValidatedForm<PlaceFormValues, CatalogPlace>({
    defaultValues: {
      type: editingPlace?.type ?? "lodging",
      name: editingPlace?.name ?? "",
      iata_code: editingPlace?.iata_code ?? "",
      aliases_text: editingPlace?.aliases.join(", ") ?? "",
      access_instructions: editingPlace?.access_instructions ?? "",
      active: editingPlace?.active ?? true,
      initial_zone_id: "",
      initial_starts_on: todayInSantoDomingo(),
    },
    allowedFields: allowedPlaceFields,
    expectedRevision: mode === "edit" && editingPlace ? editingPlace.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      const name = values.name.trim();
      if (!name) {
        throw new ApiRequestError(422, "validation_failed", es.catalog.places.nameRequired, {
          fieldErrors: { name: es.catalog.places.nameRequired },
          uncertain: false,
        });
      }
      const trimmedIata = values.iata_code.trim().toUpperCase();
      if (values.type === "airport" && trimmedIata && !/^[A-Z]{3}$/.test(trimmedIata)) {
        throw new ApiRequestError(422, "validation_failed", es.catalog.places.iataInvalid, {
          fieldErrors: { iata_code: es.catalog.places.iataInvalid },
          uncertain: false,
        });
      }
      const parsedAliases = parseAliasesInput(values.aliases_text);
      if (parsedAliases.error) {
        throw new ApiRequestError(422, "validation_failed", parsedAliases.error, {
          fieldErrors: { aliases_text: parsedAliases.error },
          uncertain: false,
        });
      }
      if (
        mode === "edit" &&
        editingPlace &&
        editingPlace.zone_assignments.length > 0 &&
        isHubPlaceType(values.type)
      ) {
        throw new ApiRequestError(
          422,
          "validation_failed",
          es.catalog.places.hubZoneChangeRejected,
          {
            fieldErrors: { type: es.catalog.places.hubZoneChangeRejected },
            uncertain: false,
          },
        );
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
  const currentType = draftValues.type;
  const hasExistingAssignments =
    mode === "edit" && (editingPlace?.zone_assignments.length ?? 0) > 0;
  const invalidHubConversion = isHubPlaceType(currentType) && hasExistingAssignments;

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    const previousType = prevTypeRef.current;
    prevTypeRef.current = currentType;
    if (previousType === "airport" && currentType !== "airport") {
      if ((draftValues.iata_code ?? "").trim() !== "") {
        setValue("iata_code", "", { shouldDirty: true });
        setIataNotice(es.catalog.places.iataClearedNotice);
      } else {
        setIataNotice("");
      }
    } else if (currentType === "airport") {
      setIataNotice("");
    }
    if (isHubPlaceType(currentType) && draftValues.initial_zone_id) {
      setValue("initial_zone_id", "", { shouldDirty: true });
    }
  }, [currentType, draftValues.iata_code, draftValues.initial_zone_id, setValue]);

  const heading =
    mode === "edit" && editingPlace
      ? es.catalog.places.editHeading(editingPlace.name)
      : es.catalog.places.createHeading;

  const iataField = register("iata_code");

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingPlace}
      controller={controller}
      errorFallback={es.catalog.places.errorTitle}
      fetchLatest={(id, signal) => catalogApi.getPlace(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) => [
        {
          label: es.catalog.places.fields.type,
          serverValue: formatPlaceTypeLabel(serverSnapshot.type),
          draftValue: formatPlaceTypeLabel(draftValues.type),
        },
        {
          label: es.catalog.places.fields.name,
          serverValue: serverSnapshot.name,
          draftValue: draftValues.name ?? "",
        },
        {
          label: es.catalog.places.fields.iata_code,
          serverValue: serverSnapshot.iata_code ?? es.catalog.history.valueEmpty,
          draftValue:
            draftValues.type === "airport" && draftValues.iata_code.trim()
              ? draftValues.iata_code.trim().toUpperCase()
              : es.catalog.history.valueEmpty,
        },
        {
          label: es.catalog.places.fields.aliases,
          serverValue:
            serverSnapshot.aliases.length > 0
              ? serverSnapshot.aliases.join(", ")
              : es.catalog.places.noAliases,
          draftValue:
            parseAliasesInput(draftValues.aliases_text ?? "").aliases?.join(", ") ||
            es.catalog.places.noAliases,
        },
        {
          label: es.catalog.places.fields.access_instructions,
          serverValue: serverSnapshot.access_instructions ?? es.catalog.history.valueEmpty,
          draftValue: draftValues.access_instructions.trim() || es.catalog.history.valueEmpty,
        },
        {
          label: es.catalog.places.fields.active,
          serverValue: describePlaceStatusText(serverSnapshot),
          draftValue: draftValues.active
            ? es.catalog.places.statusActive
            : es.catalog.places.statusInactive,
        },
      ]}
      onReloadRecord={onReloadPlace}
      onOpenExisting={onOpenExisting}
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          <div className="catalog-form-grid">
            <div className="field">
              <label htmlFor={typeSelectId}>{es.catalog.places.typeLabel}</label>
              <select id={typeSelectId} className="input" {...register("type")}>
                {PLACE_TYPES.map((placeType) => (
                  <option key={placeType} value={placeType}>
                    {formatPlaceTypeLabel(placeType)}
                  </option>
                ))}
              </select>
              {errors.type?.message && (
                <p className="field-error" role="alert">
                  {errors.type.message}
                </p>
              )}
              {invalidHubConversion && !errors.type?.message && (
                <p className="field-error" role="alert">
                  {es.catalog.places.hubZoneChangeRejected}
                </p>
              )}
            </div>

            <div>
              <FormField
                label={es.catalog.places.nameLabel}
                hint={es.catalog.places.nameHint}
                error={errors.name?.message}
                maxLength={160}
                {...register("name")}
              />
            </div>

            {currentType === "airport" && (
              <div>
                <FormField
                  label={es.catalog.places.iataLabel}
                  hint={es.catalog.places.iataHint}
                  error={errors.iata_code?.message}
                  maxLength={3}
                  autoCapitalize="characters"
                  name={iataField.name}
                  ref={iataField.ref}
                  onBlur={iataField.onBlur}
                  onChange={(event) => {
                    event.target.value = event.target.value.toUpperCase();
                    void iataField.onChange(event);
                  }}
                />
              </div>
            )}

            <div>
              <FormField
                label={es.catalog.places.aliasesLabel}
                hint={es.catalog.places.aliasesHint}
                error={errors.aliases_text?.message}
                {...register("aliases_text")}
              />
            </div>
          </div>

          {iataNotice && (
            <p className="status lab-notice" role="status">
              {iataNotice}
            </p>
          )}

          <div className="field">
            <label htmlFor={instructionsId}>{es.catalog.places.instructionsLabel}</label>
            <p id={instructionsHelpId} className="help">
              {es.catalog.places.instructionsHint}
            </p>
            <textarea
              id={instructionsId}
              className="input"
              maxLength={500}
              aria-describedby={instructionsHelpId}
              {...register("access_instructions")}
            />
            {errors.access_instructions?.message && (
              <p className="field-error" role="alert">
                {errors.access_instructions.message}
              </p>
            )}
          </div>

          <label className="catalog-checkbox">
            <input type="checkbox" {...register("active")} />
            <span>{es.catalog.places.activeCheckboxLabel}</span>
          </label>

          {mode === "create" &&
            (isHubPlaceType(currentType) ? (
              <p className="help" role="status">
                {es.catalog.places.hubNoZoneHint}
              </p>
            ) : (
              <div className="place-zone-subform">
                <p className="help">{es.catalog.places.zoneInitialNote}</p>
                <ZonePicker
                  catalogApi={catalogApi}
                  membership={membership}
                  value={draftValues.initial_zone_id}
                  allowEmpty
                  disabled={disabling}
                  onChange={(zoneId) => setValue("initial_zone_id", zoneId, { shouldDirty: true })}
                />
                {draftValues.initial_zone_id && (
                  <FormField
                    type="date"
                    label={es.catalog.places.startsOnLabel}
                    error={errors.initial_starts_on?.message}
                    {...register("initial_starts_on")}
                  />
                )}
              </div>
            ))}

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

function PlaceZoneAssignmentPanel({
  catalogApi,
  membership,
  csrfToken,
  place,
  resolveZoneName,
  resolveZoneRecord,
  onSaved,
  onCancel,
  onReloadPlace,
  onDirtyChange,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  csrfToken: string;
  place: CatalogPlace;
  resolveZoneName: (zoneId: string) => string;
  resolveZoneRecord: (zoneId: string) => CatalogZone | null;
  onSaved: (place: CatalogPlace) => void;
  onCancel: () => void;
  onReloadPlace: (place: CatalogPlace) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const defaultStartsOn = todayInSantoDomingo();
  const lastAssignment = place.zone_assignments[place.zone_assignments.length - 1] ?? null;
  const { current, scheduled } = splitPlaceZoneAssignments(place.zone_assignments);
  const currentInactiveZone = current
    ? (() => {
        const record = resolveZoneRecord(current.zone_id);
        return record && !record.active ? record : null;
      })()
    : null;

  const assignMutation = useMutation({
    mutationFn: async (vars: { values: PlaceZoneAssignValues; operationId: string }) => {
      return catalogApi.revisePlace(membership, csrfToken, place.id, {
        operation_id: vars.operationId,
        expected_revision: place.revision,
        name: place.name,
        active: place.active,
        type: place.type,
        iata_code: place.iata_code,
        aliases: [...place.aliases],
        access_instructions: place.access_instructions,
        zone_assignment: {
          zone_id: vars.values.zone_id.trim(),
          starts_on: vars.values.starts_on,
        },
      });
    },
  });

  const controller = useServerValidatedForm<PlaceZoneAssignValues, CatalogPlace>({
    defaultValues: {
      zone_id: "",
      starts_on: defaultStartsOn,
    },
    allowedFields: allowedAssignFields,
    expectedRevision: place.revision,
    onSubmitCommand: async (values, operationId) => {
      if (!values.zone_id.trim()) {
        throw new ApiRequestError(
          422,
          "validation_failed",
          es.catalog.places.zoneRequiredForAssign,
          {
            fieldErrors: { zone_id: es.catalog.places.zoneRequiredForAssign },
            uncertain: false,
          },
        );
      }
      if (!values.starts_on.trim()) {
        throw new ApiRequestError(422, "validation_failed", es.catalog.places.startsOnRequired, {
          fieldErrors: { starts_on: es.catalog.places.startsOnRequired },
          uncertain: false,
        });
      }
      if (lastAssignment && values.starts_on < lastAssignment.starts_on) {
        const msg = es.catalog.places.zoneEarlierDateError(
          formatCalendarDate(lastAssignment.starts_on),
        );
        throw new ApiRequestError(422, "validation_failed", msg, {
          fieldErrors: { starts_on: msg },
          uncertain: false,
        });
      }
      return assignMutation.mutateAsync({ values, operationId });
    },
    onSuccess: (updated) => {
      onSaved(updated);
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

  const selectedZoneId = watch("zone_id");
  const startsOn = watch("starts_on");

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const isCorrectionSameStart =
    Boolean(lastAssignment) && Boolean(startsOn) && startsOn === lastAssignment?.starts_on;
  const isEarlierThanLast =
    Boolean(lastAssignment) && Boolean(startsOn) && startsOn < (lastAssignment?.starts_on ?? "");

  return (
    <CatalogEditorSection
      heading={es.catalog.places.assignZoneHeading(place.name)}
      mode="edit"
      editingRecord={place}
      controller={controller}
      errorFallback={es.catalog.places.errorTitle}
      fetchLatest={(id, signal) => catalogApi.getPlace(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) => [
        {
          label: es.catalog.places.fields.zone_assignments,
          serverValue:
            serverSnapshot.zone_assignments.length > 0
              ? serverSnapshot.zone_assignments
                  .map(
                    (item) => `${resolveZoneName(item.zone_id)} (${formatAssignmentWindow(item)})`,
                  )
                  .join("; ")
              : es.catalog.places.noZoneAssigned,
          draftValue: selectedZoneId
            ? `${resolveZoneName(selectedZoneId)} (${es.catalog.places.assignmentFromOnly(formatCalendarDate(startsOn))})`
            : es.catalog.places.noZoneAssigned,
        },
      ]}
      onReloadRecord={onReloadPlace}
      onOpenExisting={async () => {}}
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{es.catalog.places.assignZoneHeading(place.name)}</legend>

          {place.zone_assignments.length > 0 && (
            <ul className="assignment-list" aria-label={es.catalog.places.fields.zone_assignments}>
              {place.zone_assignments.map((assignment) => {
                const isCurrent = current === assignment;
                const isScheduled = scheduled.includes(assignment);
                const zoneRecord = resolveZoneRecord(assignment.zone_id);
                const isZoneInactive = zoneRecord ? !zoneRecord.active : false;
                return (
                  <li
                    key={`${assignment.zone_id}:${assignment.starts_on}`}
                    className="assignment-item"
                  >
                    <div className="assignment-item-badges">
                      {isCurrent && (
                        <span className="badge badge-active">
                          {es.catalog.places.currentZoneBadge}
                        </span>
                      )}
                      {isScheduled && (
                        <span className="badge">{es.catalog.places.scheduledZoneBadge}</span>
                      )}
                      <strong>{resolveZoneName(assignment.zone_id)}</strong>
                      {isZoneInactive && (
                        <span className="badge badge-inactive">
                          {es.catalog.places.inactiveZoneTag}
                        </span>
                      )}
                    </div>
                    <span className="muted">{formatAssignmentWindow(assignment)}</span>
                  </li>
                );
              })}
            </ul>
          )}

          <ZonePicker
            catalogApi={catalogApi}
            membership={membership}
            value={selectedZoneId}
            currentInactiveZone={currentInactiveZone}
            disabled={disabling}
            error={errors.zone_id?.message}
            onChange={(nextId) => setValue("zone_id", nextId, { shouldDirty: true })}
          />

          <FormField
            type="date"
            label={es.catalog.places.startsOnLabel}
            error={errors.starts_on?.message}
            {...register("starts_on")}
          />

          {isCorrectionSameStart && lastAssignment && (
            <p className="status lab-notice" role="status">
              {es.catalog.places.zoneCorrectSameDateWarning(
                formatCalendarDate(lastAssignment.starts_on),
              )}
            </p>
          )}
          {isEarlierThanLast && lastAssignment && !errors.starts_on?.message && (
            <p className="field-error" role="alert">
              {es.catalog.places.zoneEarlierDateError(formatCalendarDate(lastAssignment.starts_on))}
            </p>
          )}
          {!isCorrectionSameStart && !isEarlierThanLast && lastAssignment && (
            <p className="help" role="status">
              {startsOn > defaultStartsOn
                ? es.catalog.places.zoneScheduleFutureNote(formatCalendarDate(startsOn))
                : es.catalog.places.zoneHistoryChangeNote}
            </p>
          )}
          {!lastAssignment && (
            <p className="help" role="status">
              {es.catalog.places.zoneInitialNote}
            </p>
          )}

          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              pending={pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {es.catalog.actions.saveZoneAssignment}
            </Button>
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}

export function PlacesSection({
  catalogApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  csrfToken: string;
  search: CatalogUrlSearch;
  onSearchChange: (next: CatalogUrlSearch) => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = hasCapability(membership, "configuration.manage");
  const [panelState, setPanelState] = useState<
    | { mode: "closed" }
    | { mode: "create"; instanceKey: string }
    | { mode: "edit"; place: CatalogPlace; reloadSeq: number }
    | { mode: "assign_zone"; place: CatalogPlace; reloadSeq: number }
  >({ mode: "closed" });
  const [historyPlace, setHistoryPlace] = useState<CatalogPlace | null>(null);
  const [notice, setNotice] = useState("");
  const [formDirty, setFormDirty] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importDirty, setImportDirty] = useState(false);

  const isDirty = (panelState.mode !== "closed" && formDirty) || (importOpen && importDirty);
  const unsaved = useUnsavedChangesRegistry("catalog-places", isDirty);
  const blocker = useCatalogUnsavedBlocker(isDirty);

  const zonesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zones-directory"),
    queryFn: ({ signal }) => loadZonesDirectory(catalogApi, membership, signal),
    staleTime: 60_000,
  });

  const placesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "catalog",
      "places",
      search.q,
      search.status,
      search.type,
      search.zone_id,
      search.page,
    ),
    queryFn: ({ signal }) =>
      catalogApi.listPlaces(
        membership,
        {
          q: search.q || undefined,
          active:
            search.status === "all" ? undefined : search.status === "active" ? "true" : "false",
          type: search.type === "all" ? undefined : search.type,
          zone_id: search.zone_id === "all" ? undefined : search.zone_id,
          page: search.page,
        },
        signal,
      ),
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: { place: CatalogPlace; nextActive: boolean; operationId: string }) => {
      return catalogApi.revisePlace(membership, csrfToken, vars.place.id, {
        operation_id: vars.operationId,
        expected_revision: vars.place.revision,
        name: vars.place.name,
        active: vars.nextActive,
        type: vars.place.type,
        iata_code: vars.place.iata_code,
        aliases: [...vars.place.aliases],
        access_instructions: vars.place.access_instructions,
      });
    },
  });

  async function invalidatePlacesCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "places"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "place-history", targetId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<CatalogPlace>({
    executeToggle: (place, nextActive, operationId) =>
      toggleMutation.mutateAsync({ place, nextActive, operationId }),
    activeOf: (place) => place.active,
    onSuccess: (updated) => {
      setNotice(es.catalog.places.updatedNotice(updated.name));
      void invalidatePlacesCache(updated.id);
    },
  });

  const zoneById = zonesDirectoryQuery.data?.byId;
  const resolveZoneRecord = useMemo(
    () => (zoneId: string) => zoneById?.get(zoneId) ?? null,
    [zoneById],
  );
  const resolveZoneName = useMemo(
    () => (zoneId: string) => {
      const match = zoneById?.get(zoneId);
      if (match) return match.name;
      if (zonesDirectoryQuery.isPending) return "…";
      return es.catalog.places.unknownZoneFallback;
    },
    [zoneById, zonesDirectoryQuery.isPending],
  );

  function handlePlaceSaved(saved: CatalogPlace, wasEdit: boolean) {
    setFormDirty(false);
    setPanelState({ mode: "closed" });
    setNotice(
      wasEdit
        ? es.catalog.places.updatedNotice(saved.name)
        : es.catalog.places.createdNotice(saved.name),
    );
    void invalidatePlacesCache(saved.id);
  }

  function handleZoneAssigned(saved: CatalogPlace) {
    setFormDirty(false);
    setPanelState({ mode: "closed" });
    setNotice(es.catalog.places.zoneAssignedNotice(saved.name));
    void invalidatePlacesCache(saved.id);
  }

  function handleReloadPlace(fresh: CatalogPlace) {
    setFormDirty(false);
    setPanelState((prev) => ({
      mode: prev.mode === "assign_zone" ? "assign_zone" : "edit",
      place: fresh,
      reloadSeq: prev.mode === "edit" || prev.mode === "assign_zone" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.catalog.places.reloadedNotice(fresh.name));
  }

  async function openExistingPlace(existingId: string) {
    const existing = await catalogApi.getPlace(membership, existingId);
    setFormDirty(false);
    setPanelState({ mode: "edit", place: existing, reloadSeq: 1 });
    setNotice("");
  }

  async function handleOpenExisting(existingId: string) {
    if (panelState.mode === "edit") {
      unsaved.requestLeaveConfirmation(() => {
        void openExistingPlace(existingId).catch((error) => {
          setNotice(error instanceof Error ? error.message : es.catalog.places.errorTitle);
        });
      });
      return;
    }
    await openExistingPlace(existingId);
  }

  const zoneFilterOptions = useMemo(() => {
    const list = zonesDirectoryQuery.data?.zones ?? [];
    const options = [
      { value: "all", label: es.catalog.filters.allZones },
      ...list.map((zone) => ({
        value: zone.id,
        label: zone.active
          ? `${zone.code} · ${zone.name}`
          : `${zone.code} · ${zone.name} (${es.catalog.zones.statusInactive})`,
      })),
    ];
    if (search.zone_id !== "all" && !options.some((opt) => opt.value === search.zone_id)) {
      options.push({
        value: search.zone_id,
        label: es.catalog.places.unknownZoneFallback,
      });
    }
    return options;
  }, [search.zone_id, zonesDirectoryQuery.data?.zones]);

  const extraSelects: readonly FilterSelectConfig[] = [
    {
      key: "type",
      label: es.catalog.filters.typeLabel,
      value: search.type,
      defaultValue: "all",
      options: [
        { value: "all", label: es.catalog.filters.allTypes },
        ...PLACE_TYPES.map((placeType) => ({
          value: placeType,
          label: formatPlaceTypeLabel(placeType),
        })),
      ],
      onChange: (nextType) =>
        onSearchChange({
          ...search,
          type: nextType as CatalogUrlSearch["type"],
          page: 1,
        }),
    },
    {
      key: "zone",
      label: es.catalog.filters.zoneLabel,
      value: search.zone_id,
      defaultValue: "all",
      options: zoneFilterOptions,
      onChange: (nextZoneId) =>
        onSearchChange({
          ...search,
          zone_id: nextZoneId,
          page: 1,
        }),
    },
  ];

  const today = todayInSantoDomingo();

  const columns: readonly DataTableColumn<CatalogPlace>[] = [
    {
      key: "name",
      header: es.catalog.places.columns.name,
      isRowHeader: true,
      render: (row) => (
        <div className="place-name-cell">
          <span>{row.name}</span>
          {row.aliases.length > 0 && (
            <span className="help place-aliases-summary">{row.aliases.join(" · ")}</span>
          )}
        </div>
      ),
    },
    {
      key: "type",
      header: es.catalog.places.columns.type,
      render: (row) =>
        row.iata_code
          ? `${formatPlaceTypeLabel(row.type)} (${row.iata_code})`
          : formatPlaceTypeLabel(row.type),
    },
    {
      key: "zone",
      header: es.catalog.places.columns.zone,
      render: (row) => {
        if (isHubPlaceType(row.type)) {
          return <span className="muted">{es.catalog.places.notApplicableHub}</span>;
        }
        const { current, scheduled } = splitPlaceZoneAssignments(row.zone_assignments, today);
        if (!current && scheduled.length === 0) {
          return <span className="muted">{es.catalog.places.noZoneAssigned}</span>;
        }
        return (
          <div className="place-zone-cell">
            {current && (
              <div className="place-zone-line">
                <span className="badge badge-active">{es.catalog.places.currentZoneBadge}</span>
                <span>
                  {current.ends_on !== null
                    ? `${resolveZoneName(current.zone_id)} · ${formatAssignmentWindow(current)}`
                    : resolveZoneName(current.zone_id)}
                </span>
                {resolveZoneRecord(current.zone_id)?.active === false && (
                  <span className="badge badge-inactive">{es.catalog.places.inactiveZoneTag}</span>
                )}
              </div>
            )}
            {scheduled.map((item) => (
              <div key={`${item.zone_id}:${item.starts_on}`} className="place-zone-line">
                <span className="badge">{es.catalog.places.scheduledZoneBadge}</span>
                <span>
                  {resolveZoneName(item.zone_id)} · {formatAssignmentWindow(item)}
                </span>
              </div>
            ))}
          </div>
        );
      },
    },
    {
      key: "active",
      header: es.catalog.places.columns.status,
      render: (row) => (
        <span className={row.active ? "badge badge-active" : "badge badge-inactive"}>
          {describePlaceStatusText(row)}
        </span>
      ),
    },
    {
      key: "actions",
      header: es.catalog.places.columns.actions,
      align: "right",
      render: (row) => (
        <div className="catalog-row-actions">
          {canWrite && (
            <>
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setImportDirty(false);
                    setImportOpen(false);
                    setPanelState({ mode: "edit", place: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              {!isHubPlaceType(row.type) && (
                <Button
                  onClick={() =>
                    unsaved.requestLeaveConfirmation(() => {
                      setNotice("");
                      setImportDirty(false);
                      setImportOpen(false);
                      setPanelState({ mode: "assign_zone", place: row, reloadSeq: 0 });
                    })
                  }
                >
                  <MapPinned aria-hidden="true" />
                  {es.catalog.actions.assignZone}
                </Button>
              )}
              <Button onClick={() => toggle.requestToggle(row)}>
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            </>
          )}
          <Button onClick={() => setHistoryPlace(row)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  const hasActiveFilter =
    Boolean(search.q.trim()) ||
    search.status !== "all" ||
    search.type !== "all" ||
    search.zone_id !== "all";
  const listStatus = placesQuery.isPending ? "loading" : placesQuery.isError ? "error" : "ready";
  const rows = placesQuery.data?.data ?? [];

  return (
    <div className="catalog-section">
      {!canWrite && (
        <p className="status lab-notice" role="status">
          {es.catalog.readOnlyNotice}
        </p>
      )}

      {notice && (
        <p className="status lab-notice" role="status">
          {notice}
        </p>
      )}

      {zonesDirectoryQuery.isError && (
        <div className="conflict-banner" role="alert">
          <p>{es.catalog.places.directoryErrorNotice}</p>
          <div className="actions">
            <Button onClick={() => void zonesDirectoryQuery.refetch()}>
              {es.catalog.actions.retry}
            </Button>
          </div>
        </div>
      )}

      {zonesDirectoryQuery.data?.truncated && (
        <p className="status lab-notice" role="status">
          {es.catalog.places.directoryTruncatedNotice}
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

      {importOpen && canWrite && (
        <CatalogImportPanel
          kind="places"
          zoneDirectoryState={{
            zones: zonesDirectoryQuery.data?.zones ?? [],
            status: zonesDirectoryQuery.isPending
              ? "loading"
              : zonesDirectoryQuery.isError
                ? "error"
                : "ready",
            truncated: zonesDirectoryQuery.data?.truncated ?? false,
            onRetry: () => {
              void zonesDirectoryQuery.refetch();
            },
          }}
          executeCreate={(payload, operationId, signal) =>
            catalogApi.createPlace(
              membership,
              csrfToken,
              { ...payload, operation_id: operationId },
              signal,
            )
          }
          verifyDuplicate={createPlaceDuplicateVerifier(catalogApi, membership)}
          onAnyCreated={() => void invalidatePlacesCache()}
          onDirtyChange={setImportDirty}
          onRequestClose={() =>
            unsaved.requestLeaveConfirmation(() => {
              setImportDirty(false);
              setImportOpen(false);
            })
          }
        />
      )}

      {(panelState.mode === "create" || panelState.mode === "edit") && canWrite && (
        <PlaceEditorForm
          key={
            panelState.mode === "edit"
              ? `edit:${panelState.place.id}:${panelState.place.revision}:${panelState.reloadSeq}`
              : `create:${panelState.instanceKey}`
          }
          catalogApi={catalogApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={panelState.mode}
          editingPlace={panelState.mode === "edit" ? panelState.place : null}
          onSaved={handlePlaceSaved}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setFormDirty(false);
              setPanelState({ mode: "closed" });
            })
          }
          onReloadPlace={handleReloadPlace}
          onOpenExisting={handleOpenExisting}
          onDirtyChange={setFormDirty}
        />
      )}

      {panelState.mode === "assign_zone" && canWrite && (
        <PlaceZoneAssignmentPanel
          key={`assign:${panelState.place.id}:${panelState.place.revision}:${panelState.reloadSeq}`}
          catalogApi={catalogApi}
          membership={membership}
          csrfToken={csrfToken}
          place={panelState.place}
          resolveZoneName={resolveZoneName}
          resolveZoneRecord={resolveZoneRecord}
          onSaved={handleZoneAssigned}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setFormDirty(false);
              setPanelState({ mode: "closed" });
            })
          }
          onReloadPlace={handleReloadPlace}
          onDirtyChange={setFormDirty}
        />
      )}

      <FilterBar
        values={{ q: search.q, status: search.status, page: search.page }}
        searchPlaceholder={es.catalog.filters.searchPlaceholder}
        statusOptions={[
          { value: "all", label: es.catalog.statuses.all },
          { value: "active", label: es.catalog.statuses.active },
          { value: "inactive", label: es.catalog.statuses.inactive },
        ]}
        extraSelects={extraSelects}
        onChange={(next) =>
          onSearchChange({
            ...search,
            q: next.q,
            status: next.status as CatalogUrlSearch["status"],
            page: next.page,
          })
        }
        onClearAll={() =>
          onSearchChange({
            ...search,
            q: "",
            status: "all",
            type: "all",
            zone_id: "all",
            page: 1,
          })
        }
      />

      <DataTable
        title={es.catalog.places.tableTitle}
        icon={<Building2 aria-hidden="true" />}
        caption={es.catalog.places.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.catalog.places.loadingTitle}
        emptyTitle={
          hasActiveFilter ? es.catalog.places.emptyFilteredTitle : es.catalog.places.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.catalog.places.emptyFilteredDescription
            : es.catalog.places.emptyDescription
        }
        errorTitle={es.catalog.places.errorTitle}
        errorDescription={
          placesQuery.error instanceof Error ? placesQuery.error.message : undefined
        }
        onRetry={() => void placesQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <div className="actions">
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setFormDirty(false);
                    setPanelState({ mode: "closed" });
                    setImportOpen(true);
                  })
                }
              >
                <Upload aria-hidden="true" />
                {es.catalog.actions.importAction}
              </Button>
              <Button
                variant="primary"
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setImportDirty(false);
                    setImportOpen(false);
                    setPanelState({ mode: "create", instanceKey: crypto.randomUUID() });
                  })
                }
              >
                <Plus aria-hidden="true" />
                {es.catalog.actions.createPlace}
              </Button>
            </div>
          ) : undefined
        }
        pagination={
          placesQuery.data
            ? {
                page: placesQuery.data.page,
                hasMore: placesQuery.data.has_more,
                onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                disabled: placesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyPlace && (
        <PlaceHistoryPanel
          catalogApi={catalogApi}
          membership={membership}
          placeId={historyPlace.id}
          placeName={historyPlace.name}
          resolveZoneName={resolveZoneName}
          onClose={() => setHistoryPlace(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.catalog.places.confirmToggleTitle(record.active)}
        description={(record) =>
          es.catalog.places.confirmToggleDescription(record.name, record.active)
        }
        confirmLabel={(record) => es.catalog.places.confirmToggleAction(record.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
