import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, MapPin, Pencil, Plus, Power, X } from "lucide-react";
import { useId, useMemo, useState } from "react";
import type { CatalogApi, CatalogPlace } from "../../api/catalog-api";
import type { Excursion, ExcursionPickup, ExcursionsApi } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi, PartySupplierRead } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FormField } from "../../components/FormField";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError, type ServerFieldErrors } from "../../lib/server-errors";
import { ExcursionPickupHistoryPanel } from "./CatalogHistoryPanel";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  useCatalogActivationToggle,
} from "./catalog-shared";
import {
  buildPickupConflictComparison,
  hasExcursionSupplierVisibility,
  hasPickupSupplierVisibility,
  isValidTimeHhMm,
  resolvePickupPriority,
} from "./excursions-helpers";

const MAX_DIRECTORY_PAGES = 20;

export async function loadActiveLodgingsDirectory(
  catalogApi: CatalogApi,
  membership: Membership,
  signal?: AbortSignal,
): Promise<{
  lodgings: readonly CatalogPlace[];
  byId: ReadonlyMap<string, CatalogPlace>;
  truncated: boolean;
}> {
  const byId = new Map<string, CatalogPlace>();
  const lodgings: CatalogPlace[] = [];
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_DIRECTORY_PAGES) {
    const response = await catalogApi.listPlaces(
      membership,
      { type: "lodging", active: "true", page },
      signal,
    );
    for (const place of response.data) {
      if (!byId.has(place.id)) {
        byId.set(place.id, place);
        lodgings.push(place);
      }
    }
    hasMore = response.has_more;
    page += 1;
  }

  return { lodgings, byId, truncated: hasMore };
}

async function loadActiveExcursionSuppliersList(
  partiesApi: PartiesApi,
  membership: Membership,
  signal?: AbortSignal,
): Promise<readonly PartySupplierRead[]> {
  const byId = new Map<string, PartySupplierRead>();
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= MAX_DIRECTORY_PAGES) {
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

type PickupFormValues = {
  place_id: string;
  shift_id: string;
  supplier_id: string;
  pickup_time: string;
  location: string;
  instructions: string;
  active: boolean;
};

const allowedPickupFields = new Set<keyof PickupFormValues>([
  "place_id",
  "shift_id",
  "supplier_id",
  "pickup_time",
  "location",
  "instructions",
  "active",
]);

function PickupEditorForm({
  excursionsApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  excursion,
  mode,
  editingPickup,
  showSupplierField,
  onSaved,
  onReloadRecord,
  onCancel,
}: {
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  excursion: Excursion;
  mode: "create" | "edit";
  editingPickup: ExcursionPickup | null;
  showSupplierField: boolean;
  onSaved: (pickup: ExcursionPickup, wasCreate: boolean) => void;
  onReloadRecord: (fresh: ExcursionPickup) => void;
  onCancel: () => void;
}) {
  const lodgingsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "active-lodgings-directory"),
    queryFn: ({ signal }) => loadActiveLodgingsDirectory(catalogApi, membership, signal),
  });

  const suppliersQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "excursion-suppliers-directory"),
    enabled: showSupplierField,
    queryFn: ({ signal }) => loadActiveExcursionSuppliersList(partiesApi, membership, signal),
  });

  const supplierOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const ref of excursion.suppliers ?? []) {
      map.set(ref.id, { id: ref.id, name: ref.name ?? ref.id });
    }
    for (const supplier of suppliersQuery.data ?? []) {
      map.set(supplier.id, { id: supplier.id, name: supplier.name ?? supplier.id });
    }
    if (editingPickup?.supplier_id && !map.has(editingPickup.supplier_id)) {
      map.set(editingPickup.supplier_id, {
        id: editingPickup.supplier_id,
        name: editingPickup.supplier_name ?? editingPickup.supplier_id,
      });
    }
    return Array.from(map.values());
  }, [editingPickup, excursion.suppliers, suppliersQuery.data]);

  const placeSelectId = useId();
  const shiftSelectId = useId();
  const supplierSelectId = useId();
  const instructionsId = useId();

  const defaultValues = useMemo<PickupFormValues>(
    () => ({
      place_id: editingPickup?.place_id ?? "",
      shift_id: editingPickup?.shift_id ?? "",
      supplier_id: showSupplierField ? (editingPickup?.supplier_id ?? "") : "",
      pickup_time: editingPickup?.pickup_time ?? "",
      location: editingPickup?.location ?? "",
      instructions: editingPickup?.instructions ?? "",
      active: editingPickup?.active ?? true,
    }),
    [editingPickup, showSupplierField],
  );

  function collectPickupValidationErrors(values: PickupFormValues): ServerFieldErrors {
    const out: ServerFieldErrors = {};
    const v = es.catalog.excursions.pickups.form.validation;

    if (!values.place_id.trim()) {
      out.place_id = v.lodgingRequired;
    }
    if (!isValidTimeHhMm(values.pickup_time)) {
      out.pickup_time = v.pickupTimeInvalid;
    }
    const locationTrim = values.location.trim();
    if (!locationTrim) {
      out.location = v.locationRequired;
    } else if (locationTrim.length > 160) {
      out.location = v.locationTooLong;
    }
    if (values.instructions.trim().length > 500) {
      out.instructions = v.instructionsTooLong;
    }
    return out;
  }

  const controller = useServerValidatedForm<PickupFormValues, ExcursionPickup>({
    defaultValues,
    allowedFields: allowedPickupFields,
    expectedRevision: mode === "edit" && editingPickup ? editingPickup.revision : 0,
    onSubmitCommand: async (values, operationId) => {
      const clientErrors = collectPickupValidationErrors(values);
      if (Object.keys(clientErrors).length > 0) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: clientErrors,
          uncertain: false,
        });
      }
      const basePayload = {
        operation_id: operationId,
        place_id: values.place_id,
        shift_id: values.shift_id.trim() || null,
        supplier_id: showSupplierField ? values.supplier_id.trim() || null : null,
        pickup_time: values.pickup_time.trim(),
        location: values.location.trim(),
        instructions: values.instructions.trim() || null,
        active: values.active,
      };
      if (mode === "edit" && editingPickup) {
        return excursionsApi.revisePickup(membership, csrfToken, excursion.id, editingPickup.id, {
          ...basePayload,
          expected_revision: editingPickup.revision,
        });
      }
      return excursionsApi.createPickup(membership, csrfToken, excursion.id, {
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
    watch,
    formState: { errors, isDirty },
  } = form;

  // Single-hop registration directly in UnsavedChangesProvider.
  useUnsavedChangesRegistry("catalog-excursion-pickup-editor", isDirty);

  const watchedShiftId = watch("shift_id");
  const watchedSupplierId = watch("supplier_id");
  const livePriority = resolvePickupPriority(
    watchedShiftId,
    showSupplierField ? watchedSupplierId : null,
  );

  const activeLodgings = lodgingsQuery.data?.lodgings ?? [];
  const editingPlaceMissingFromActive =
    Boolean(editingPickup?.place_id) &&
    !activeLodgings.some((place) => place.id === editingPickup?.place_id);

  const pf = es.catalog.excursions.pickups.form;
  const p = es.catalog.excursions.pickups;

  return (
    <CatalogEditorSection
      heading={mode === "edit" ? pf.editHeading : pf.createHeading}
      mode={mode}
      editingRecord={editingPickup}
      controller={controller}
      errorFallback={es.catalog.errors.unknownFailure}
      fetchLatest={(id, signal) => excursionsApi.getPickup(membership, excursion.id, id, signal)}
      buildConflictComparison={(server) =>
        buildPickupConflictComparison(form.getValues(), server, {
          resolvePlaceName: (placeId) =>
            lodgingsQuery.data?.byId.get(placeId)?.name ??
            (editingPickup?.place_id === placeId ? editingPickup.place_name : null) ??
            placeId,
          resolveShiftLabel: (shiftId) => {
            if (!shiftId) return p.anyShift;
            const match = excursion.shifts.find((item) => item.id === shiftId);
            return match ? `${match.departure_time} · ${match.name}` : shiftId;
          },
          resolveSupplierName: (supplierId) => {
            if (!supplierId) return p.anySupplier;
            return supplierOptions.find((item) => item.id === supplierId)?.name ?? supplierId;
          },
        })
      }
      onReloadRecord={onReloadRecord}
    >
      {({ disabling }) => (
        <div className="excursion-pickup-form-layout">
          <div className="excursion-pickup-form">
            <fieldset disabled={disabling}>
              <div className="field-block">
                <label htmlFor={placeSelectId}>{pf.lodgingLabel}</label>
                <select
                  id={placeSelectId}
                  className="input"
                  aria-invalid={errors.place_id ? "true" : undefined}
                  {...register("place_id")}
                >
                  <option value="">{pf.lodgingEmptyOption}</option>
                  {editingPlaceMissingFromActive && editingPickup && (
                    <option value={editingPickup.place_id}>
                      {editingPickup.place_name ?? editingPickup.place_id}
                    </option>
                  )}
                  {activeLodgings.map((place) => (
                    <option key={place.id} value={place.id}>
                      {place.name}
                    </option>
                  ))}
                </select>
                {lodgingsQuery.isPending && <p className="help">{pf.lodgingLoading}</p>}
                {lodgingsQuery.isError && (
                  <p className="field-error" role="alert">
                    {pf.lodgingError}
                  </p>
                )}
                {editingPlaceMissingFromActive && editingPickup && !lodgingsQuery.isPending && (
                  <p className="status" role="status">
                    {pf.lodgingInactiveCurrent(editingPickup.place_name ?? editingPickup.place_id)}
                  </p>
                )}
                {errors.place_id?.message && (
                  <p className="field-error" role="alert">
                    {errors.place_id.message}
                  </p>
                )}
              </div>

              <div className="excursion-form-grid">
                <div className="field-block">
                  <label htmlFor={shiftSelectId}>{pf.shiftLabel}</label>
                  <select id={shiftSelectId} className="input" {...register("shift_id")}>
                    <option value="">{p.anyShift}</option>
                    {excursion.shifts.map((shift) => (
                      <option key={shift.id} value={shift.id}>
                        {`${shift.departure_time} · ${shift.name}${shift.active ? "" : ` (${es.catalog.excursions.statusInactive})`}`}
                      </option>
                    ))}
                  </select>
                </div>

                {showSupplierField && (
                  <div className="field-block">
                    <label htmlFor={supplierSelectId}>{pf.supplierLabel}</label>
                    <select id={supplierSelectId} className="input" {...register("supplier_id")}>
                      <option value="">{p.anySupplier}</option>
                      {supplierOptions.map((supplier) => (
                        <option key={supplier.id} value={supplier.id}>
                          {supplier.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="excursion-form-grid">
                <div className="field-block">
                  <FormField
                    label={pf.pickupTimeLabel}
                    type="time"
                    required
                    error={errors.pickup_time?.message}
                    {...register("pickup_time")}
                  />
                </div>
                <div className="field-block">
                  <FormField
                    label={pf.locationLabel}
                    required
                    maxLength={160}
                    hint={pf.locationHint}
                    error={errors.location?.message}
                    {...register("location")}
                  />
                </div>
              </div>

              <div className="field-block">
                <label htmlFor={instructionsId}>{pf.instructionsLabel}</label>
                <textarea
                  id={instructionsId}
                  className="input"
                  rows={2}
                  maxLength={500}
                  aria-invalid={errors.instructions ? "true" : undefined}
                  {...register("instructions")}
                />
                <p className="help">{pf.instructionsHint}</p>
                {errors.instructions?.message && (
                  <p className="field-error" role="alert">
                    {errors.instructions.message}
                  </p>
                )}
              </div>

              <label className="checkbox-row">
                <input type="checkbox" {...register("active")} />
                <span>{pf.activeLabel}</span>
              </label>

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

          <aside className="excursion-priority-card" aria-live="polite">
            <p className="eyebrow">{p.priorityHeading}</p>
            <p className="badge badge-active">{livePriority.label}</p>
            <p className="help">{livePriority.hint}</p>
          </aside>
        </div>
      )}
    </CatalogEditorSection>
  );
}

export function ExcursionPickupsSection({
  excursionsApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  excursion,
  onRequestLeaveConfirmation,
}: {
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  excursion: Excursion;
  onRequestLeaveConfirmation: (action: () => void) => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = hasCapability(membership, "configuration.manage");
  const showSuppliersFromExcursion = hasExcursionSupplierVisibility(excursion);

  const [placeFilter, setPlaceFilter] = useState("");
  const [shiftFilter, setShiftFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [page, setPage] = useState(1);
  const [notice, setNotice] = useState("");
  const [historyPickup, setHistoryPickup] = useState<ExcursionPickup | null>(null);
  const [editorState, setEditorState] = useState<
    | { mode: "closed" }
    | { mode: "create"; instanceKey: string }
    | { mode: "edit"; pickup: ExcursionPickup; reloadSeq: number }
  >({ mode: "closed" });

  const lodgingsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "active-lodgings-directory"),
    queryFn: ({ signal }) => loadActiveLodgingsDirectory(catalogApi, membership, signal),
  });

  const pickupsQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "catalog",
      "excursion-pickups",
      excursion.id,
      placeFilter,
      shiftFilter,
      statusFilter,
      page,
    ),
    queryFn: ({ signal }) =>
      excursionsApi.listPickups(
        membership,
        excursion.id,
        {
          place_id: placeFilter || undefined,
          shift_id: shiftFilter || undefined,
          active: statusFilter === "all" ? undefined : statusFilter === "active" ? "true" : "false",
          page,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      pickup: ExcursionPickup;
      nextActive: boolean;
      operationId: string;
    }) => {
      return excursionsApi.revisePickup(membership, csrfToken, excursion.id, vars.pickup.id, {
        operation_id: vars.operationId,
        expected_revision: vars.pickup.revision,
        place_id: vars.pickup.place_id,
        shift_id: vars.pickup.shift_id,
        supplier_id: hasPickupSupplierVisibility(vars.pickup)
          ? (vars.pickup.supplier_id ?? null)
          : null,
        pickup_time: vars.pickup.pickup_time,
        location: vars.pickup.location,
        instructions: vars.pickup.instructions,
        active: vars.nextActive,
      });
    },
  });

  async function invalidatePickupsCache(pickupId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "excursion-pickups", excursion.id),
    });
    if (pickupId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(
          membership,
          "catalog",
          "excursion-pickup-history",
          excursion.id,
          pickupId,
        ),
      });
    }
  }

  const toggle = useCatalogActivationToggle<ExcursionPickup>({
    executeToggle: (pickup, nextActive, operationId) =>
      toggleMutation.mutateAsync({ pickup, nextActive, operationId }),
    activeOf: (pickup) => pickup.active,
    onSuccess: (updated) => {
      setNotice(
        updated.active
          ? es.catalog.excursions.pickups.notices.activated
          : es.catalog.excursions.pickups.notices.deactivated,
      );
      if (editorState.mode === "edit" && editorState.pickup.id === updated.id) {
        setEditorState({
          mode: "edit",
          pickup: updated,
          reloadSeq: editorState.reloadSeq + 1,
        });
      }
      void invalidatePickupsCache(updated.id);
    },
  });

  const rows = pickupsQuery.data?.data ?? [];
  const showSupplierColumn =
    showSuppliersFromExcursion || rows.some((row) => hasPickupSupplierVisibility(row));

  const p = es.catalog.excursions.pickups;
  const placeFilterId = useId();
  const shiftFilterId = useId();
  const statusFilterId = useId();
  const activeFilterCount =
    (placeFilter ? 1 : 0) + (shiftFilter ? 1 : 0) + (statusFilter !== "all" ? 1 : 0);
  const listStatus = pickupsQuery.isPending ? "loading" : pickupsQuery.isError ? "error" : "ready";

  const columns: Array<DataTableColumn<ExcursionPickup>> = [
    {
      key: "lodging",
      header: p.columns.lodging,
      isRowHeader: true,
      render: (row) =>
        row.place_name ?? lodgingsQuery.data?.byId.get(row.place_id)?.name ?? row.place_id,
    },
    {
      key: "shift",
      header: p.columns.shift,
      render: (row) => {
        if (!row.shift_id) return p.anyShift;
        if (row.shift_name) {
          return row.shift_departure_time
            ? `${row.shift_departure_time} · ${row.shift_name}`
            : row.shift_name;
        }
        const localShift = excursion.shifts.find((s) => s.id === row.shift_id);
        return localShift ? `${localShift.departure_time} · ${localShift.name}` : row.shift_id;
      },
    },
    ...(showSupplierColumn
      ? [
          {
            key: "supplier",
            header: p.columns.supplier,
            render: (row: ExcursionPickup) => row.supplier_name ?? p.anySupplier,
          },
        ]
      : []),
    {
      key: "priority",
      header: p.columns.priority,
      render: (row) => {
        const info = resolvePickupPriority(
          row.shift_id,
          showSupplierColumn ? row.supplier_id : null,
        );
        return <span className="badge">{info.label}</span>;
      },
    },
    {
      key: "pickup_time",
      header: p.columns.pickupTime,
      render: (row) => row.pickup_time,
    },
    {
      key: "location",
      header: p.columns.location,
      render: (row) => row.location,
    },
    {
      key: "status",
      header: p.columns.status,
      render: (row) => (
        <span className={row.active ? "badge badge-active" : "badge badge-inactive"}>
          {row.active ? p.statusActive : p.statusInactive}
        </span>
      ),
    },
    {
      key: "actions",
      header: p.columns.actions,
      className: "data-cell-actions",
      render: (row) => (
        <div className="catalog-row-actions">
          {canWrite && (
            <>
              <Button
                onClick={() =>
                  onRequestLeaveConfirmation(() => {
                    setNotice("");
                    setHistoryPickup(null);
                    setEditorState({ mode: "edit", pickup: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              <Button
                onClick={() =>
                  onRequestLeaveConfirmation(() => {
                    toggle.requestToggle(row);
                  })
                }
              >
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            </>
          )}
          <Button
            onClick={() => {
              setHistoryPickup(row);
            }}
          >
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <section className="excursion-detail-block" aria-label={p.heading}>
      <div className="catalog-editor-header">
        <h2>{p.heading}</h2>
      </div>

      {notice && (
        <p className="status" role="status">
          {notice}
        </p>
      )}

      {toggle.errorMessage && (
        <p className="error" role="alert">
          {toggle.errorMessage}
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

      <section className="excursion-filter-bar" aria-label={es.patterns.filters.ariaLabel}>
        <div className="field-block">
          <label htmlFor={placeFilterId}>{p.lodgingFilterLabel}</label>
          <select
            id={placeFilterId}
            className="input"
            value={placeFilter}
            onChange={(event) => {
              setPlaceFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{p.allLodgings}</option>
            {(lodgingsQuery.data?.lodgings ?? []).map((place) => (
              <option key={place.id} value={place.id}>
                {place.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field-block">
          <label htmlFor={shiftFilterId}>{p.shiftFilterLabel}</label>
          <select
            id={shiftFilterId}
            className="input"
            value={shiftFilter}
            onChange={(event) => {
              setShiftFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">{p.allShifts}</option>
            {excursion.shifts.map((shift) => (
              <option key={shift.id} value={shift.id}>
                {`${shift.departure_time} · ${shift.name}`}
              </option>
            ))}
          </select>
        </div>

        <div className="field-block">
          <label htmlFor={statusFilterId}>{es.patterns.filters.statusLabel}</label>
          <select
            id={statusFilterId}
            className="input"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as "all" | "active" | "inactive");
              setPage(1);
            }}
          >
            <option value="all">{es.catalog.statuses.all}</option>
            <option value="active">{es.catalog.statuses.active}</option>
            <option value="inactive">{es.catalog.statuses.inactive}</option>
          </select>
        </div>

        {activeFilterCount > 0 && (
          <Button
            onClick={() => {
              setPlaceFilter("");
              setShiftFilter("");
              setStatusFilter("all");
              setPage(1);
            }}
          >
            <X aria-hidden="true" />
            {es.patterns.filters.clear}
          </Button>
        )}
      </section>

      {editorState.mode !== "closed" && canWrite && (
        <PickupEditorForm
          key={
            editorState.mode === "create"
              ? `create-${editorState.instanceKey}`
              : `edit-${editorState.pickup.id}-${editorState.reloadSeq}`
          }
          excursionsApi={excursionsApi}
          catalogApi={catalogApi}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          excursion={excursion}
          mode={editorState.mode}
          editingPickup={editorState.mode === "edit" ? editorState.pickup : null}
          showSupplierField={showSuppliersFromExcursion}
          onSaved={(_saved, wasCreate) => {
            setEditorState({ mode: "closed" });
            setNotice(wasCreate ? p.notices.created : p.notices.updated);
            void invalidatePickupsCache();
          }}
          onReloadRecord={(fresh) => {
            if (editorState.mode === "edit") {
              setEditorState({
                mode: "edit",
                pickup: fresh,
                reloadSeq: editorState.reloadSeq + 1,
              });
            }
            void invalidatePickupsCache(fresh.id);
          }}
          onCancel={() =>
            onRequestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
            })
          }
        />
      )}

      <DataTable
        title={p.tableTitle}
        icon={<MapPin aria-hidden="true" />}
        caption={p.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={p.loadingTitle}
        errorTitle={p.errorTitle}
        errorDescription={
          pickupsQuery.error instanceof Error ? pickupsQuery.error.message : undefined
        }
        onRetry={() => void pickupsQuery.refetch()}
        emptyTitle={p.emptyTitle}
        emptyDescription={p.emptyDescription}
        toolbarActions={
          canWrite ? (
            <Button
              variant="primary"
              onClick={() =>
                onRequestLeaveConfirmation(() => {
                  setNotice("");
                  setHistoryPickup(null);
                  setEditorState({
                    mode: "create",
                    instanceKey: crypto.randomUUID(),
                  });
                })
              }
            >
              <Plus aria-hidden="true" />
              {p.createAction}
            </Button>
          ) : undefined
        }
        pagination={
          pickupsQuery.data
            ? {
                page: pickupsQuery.data.page,
                hasMore: pickupsQuery.data.has_more,
                onPageChange: setPage,
                disabled: pickupsQuery.isFetching,
              }
            : undefined
        }
      />

      {historyPickup && (
        <ExcursionPickupHistoryPanel
          excursionsApi={excursionsApi}
          membership={membership}
          excursionId={excursion.id}
          pickupId={historyPickup.id}
          pickupLabel={`${historyPickup.place_name ?? historyPickup.place_id} · ${historyPickup.pickup_time}`}
          onClose={() => setHistoryPickup(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) =>
          record.active ? p.toggleConfirm.deactivateTitle : p.toggleConfirm.activateTitle
        }
        description={(record) =>
          record.active
            ? p.toggleConfirm.deactivateDescription(record.place_name ?? record.place_id)
            : p.toggleConfirm.activateDescription(record.place_name ?? record.place_id)
        }
        confirmLabel={(record) =>
          record.active ? es.catalog.actions.deactivate : es.catalog.actions.activate
        }
      />
    </section>
  );
}
