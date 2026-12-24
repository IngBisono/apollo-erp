import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { Bus, History, Pencil, Plus, Power } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import type { Path } from "react-hook-form";
import type { Membership } from "../../api/identity-response";
import type {
  OperationsApi,
  OperationVehicle,
  OperationVehicleChange,
  OperationVehicleCreate,
  OperationVehicleRevision,
} from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController, useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { FormField } from "../../components/FormField";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import type { FleetUrlSearch } from "../../lib/url-filters";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
} from "../catalog/catalog-shared";
import {
  buildVehicleConflictComparison,
  FLEET_MAX_UNAVAILABILITY_PERIODS,
  formatUnavailabilityPeriodSummary,
  formatVehicleChangeSummary,
  periodToDraft,
  type VehicleFormValues,
  validateVehicleForm,
} from "./fleet-helpers";
import { OperationsViewNav } from "./OperationsViewNav";
import { UnavailabilityPeriodsEditor } from "./UnavailabilityPeriodsEditor";

type VehicleEditorState =
  | { mode: "closed" }
  | { mode: "create"; instanceKey: string }
  | { mode: "edit"; vehicle: OperationVehicle; reloadSeq: number };

function buildAllowedVehicleFields(): ReadonlySet<Path<VehicleFormValues>> {
  const fields = new Set<Path<VehicleFormValues>>([
    "name",
    "plate",
    "vehicle_type",
    "passenger_capacity",
    "luggage_capacity",
    "active",
    "unavailability",
  ]);
  for (let i = 0; i < FLEET_MAX_UNAVAILABILITY_PERIODS; i += 1) {
    fields.add(`unavailability.${i}.start_date` as Path<VehicleFormValues>);
    fields.add(`unavailability.${i}.start_time` as Path<VehicleFormValues>);
    fields.add(`unavailability.${i}.end_date` as Path<VehicleFormValues>);
    fields.add(`unavailability.${i}.end_time` as Path<VehicleFormValues>);
    fields.add(`unavailability.${i}.reason` as Path<VehicleFormValues>);
  }
  return fields;
}

const allowedVehicleFields = buildAllowedVehicleFields();

const vehicleFieldAliases: Readonly<Record<string, Path<VehicleFormValues>>> = {
  name: "name",
  plate: "plate",
  vehicle_type: "vehicle_type",
  passenger_capacity: "passenger_capacity",
  luggage_capacity: "luggage_capacity",
  active: "active",
  unavailability: "unavailability",
};

function VehicleEditorForm({
  operationsApi,
  membership,
  csrfToken,
  mode,
  editingVehicle,
  onSaved,
  onCancel,
  onReloadVehicle,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingVehicle: OperationVehicle | null;
  onSaved: (vehicle: OperationVehicle, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadVehicle: (vehicle: OperationVehicle) => void;
}) {
  type VehicleCommandBody =
    | Omit<OperationVehicleCreate, "operation_id">
    | Omit<OperationVehicleRevision, "operation_id">;

  const writeMutation = useMutation({
    mutationFn: async (vars: {
      payload: OperationVehicleCreate | OperationVehicleRevision;
    }): Promise<OperationVehicle> => {
      if (mode === "edit" && editingVehicle) {
        return operationsApi.reviseVehicle(
          membership,
          csrfToken,
          editingVehicle.id,
          vars.payload as OperationVehicleRevision,
        );
      }
      return operationsApi.createVehicle(
        membership,
        csrfToken,
        vars.payload as OperationVehicleCreate,
      );
    },
  });

  const expectedRevision = mode === "edit" && editingVehicle ? editingVehicle.revision : 0;

  const controller = useServerValidatedForm<
    VehicleFormValues,
    OperationVehicle,
    VehicleCommandBody
  >({
    defaultValues: {
      name: editingVehicle?.name ?? "",
      plate: editingVehicle?.plate ?? "",
      vehicle_type: editingVehicle?.vehicle_type ?? "",
      passenger_capacity: editingVehicle ? String(editingVehicle.passenger_capacity) : "",
      luggage_capacity:
        editingVehicle && editingVehicle.luggage_capacity !== null
          ? String(editingVehicle.luggage_capacity)
          : "",
      active: editingVehicle?.active ?? true,
      unavailability: editingVehicle ? editingVehicle.unavailability.map(periodToDraft) : [],
    },
    allowedFields: allowedVehicleFields,
    fieldAliases: vehicleFieldAliases,
    expectedRevision,
    prepareCommandPayload: (values) => {
      const check = validateVehicleForm(values);
      if (!check.payload) {
        const firstField = Object.keys(check.fieldErrors)[0] as Path<VehicleFormValues> | undefined;
        if (firstField) {
          queueMicrotask(() => controller.form.setFocus(firstField));
        }
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: check.fieldErrors,
          uncertain: false,
        });
      }
      if (expectedRevision === 0) {
        return {
          expected_revision: 0 as const,
          ...check.payload,
        };
      }
      return {
        expected_revision: expectedRevision,
        ...check.payload,
      };
    },
    onSubmitCommand: async (prepared, operationId) => {
      return writeMutation.mutateAsync({
        payload: {
          operation_id: operationId,
          ...prepared,
        } as OperationVehicleCreate | OperationVehicleRevision,
      });
    },
    onSuccess: (saved) => {
      onSaved(saved, mode === "edit");
    },
  });

  const {
    form: {
      control,
      register,
      watch,
      setFocus,
      formState: { errors, isDirty },
    },
    pending,
  } = controller;

  const draftValues = watch();
  useUnsavedChangesRegistry("operations-vehicles-editor", isDirty);

  const heading =
    mode === "edit" && editingVehicle
      ? es.operations.vehicles.editHeading(editingVehicle.name)
      : es.operations.vehicles.createHeading;

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingVehicle}
      controller={controller}
      errorFallback={es.operations.vehicles.errorTitle}
      fetchLatest={(id, signal) => operationsApi.getVehicle(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) =>
        buildVehicleConflictComparison(serverSnapshot, draftValues)
      }
      onReloadRecord={onReloadVehicle}
      focusHeadingOnMount
    >
      {({ disabling }) => (
        <fieldset disabled={disabling} className="story-stack">
          <legend className="sr-only">{heading}</legend>
          <div className="catalog-form-grid">
            <div>
              <FormField
                label={`${es.operations.vehicles.fields.name} *`}
                hint={es.operations.vehicles.fields.nameHint}
                error={errors.name?.message}
                maxLength={80}
                required
                {...register("name")}
              />
            </div>
            <div>
              <FormField
                label={es.operations.vehicles.fields.plate}
                hint={es.operations.vehicles.fields.plateHint}
                error={errors.plate?.message}
                maxLength={20}
                {...register("plate")}
              />
            </div>
            <div>
              <FormField
                label={`${es.operations.vehicles.fields.vehicleType} *`}
                hint={es.operations.vehicles.fields.vehicleTypeHint}
                error={errors.vehicle_type?.message}
                maxLength={80}
                required
                {...register("vehicle_type")}
              />
            </div>
            <div>
              <FormField
                label={`${es.operations.vehicles.fields.passengerCapacity} *`}
                hint={es.operations.vehicles.fields.passengerCapacityHint}
                error={errors.passenger_capacity?.message}
                type="number"
                inputMode="numeric"
                min={1}
                max={999}
                step={1}
                required
                {...register("passenger_capacity")}
              />
            </div>
            <div>
              <FormField
                label={es.operations.vehicles.fields.luggageCapacity}
                hint={es.operations.vehicles.fields.luggageCapacityHint}
                error={errors.luggage_capacity?.message}
                type="number"
                inputMode="numeric"
                min={0}
                max={999}
                step={1}
                {...register("luggage_capacity")}
              />
            </div>
          </div>

          <div>
            <label className="catalog-checkbox">
              <input type="checkbox" {...register("active")} />
              <span>{es.operations.vehicles.activeCheckboxLabel}</span>
            </label>
            {mode === "edit" && editingVehicle?.active && !draftValues.active && (
              <p className="help">{es.operations.fleet.activeDeactivateEditHint}</p>
            )}
          </div>

          <UnavailabilityPeriodsEditor
            control={control}
            register={register}
            setFocus={setFocus}
            errors={errors}
            disabled={disabling}
          />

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

export function VehiclesSection({
  operationsApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
  headingRef,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  search: FleetUrlSearch;
  onSearchChange: (next: FleetUrlSearch) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const canDispatch = hasCapability(membership, "operations.dispatch");

  // Search text stays in memory only and never enters URL, history, `next` or storage.
  const [searchQuery, setSearchQuery] = useState("");
  const [editorState, setEditorState] = useState<VehicleEditorState>({ mode: "closed" });
  const [historyVehicle, setHistoryVehicle] = useState<OperationVehicle | null>(null);
  const [notice, setNotice] = useState("");

  const lastEditorTriggerRef = useRef<HTMLElement | null>(null);
  const lastHistoryTriggerRef = useRef<HTMLElement | null>(null);

  const unsaved = useUnsavedChangesController();
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) =>
      unsaved.hasUnsavedChanges() && current.pathname !== next.pathname,
    withResolver: true,
    enableBeforeUnload: unsaved.anyDirty,
  });

  const vehiclesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "operations",
      "vehicles",
      searchQuery,
      search.status,
      search.page,
    ),
    queryFn: ({ signal }) =>
      operationsApi.listVehicles(
        membership,
        {
          q: searchQuery.trim() || undefined,
          active:
            search.status === "all" ? undefined : search.status === "active" ? "true" : "false",
          page: search.page,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      vehicle: OperationVehicle;
      nextActive: boolean;
      operationId: string;
    }) => {
      return operationsApi.reviseVehicle(membership, csrfToken, vars.vehicle.id, {
        operation_id: vars.operationId,
        expected_revision: vars.vehicle.revision,
        name: vars.vehicle.name,
        plate: vars.vehicle.plate,
        vehicle_type: vars.vehicle.vehicle_type,
        passenger_capacity: vars.vehicle.passenger_capacity,
        luggage_capacity: vars.vehicle.luggage_capacity,
        active: vars.nextActive,
        unavailability: vars.vehicle.unavailability.map((period) => ({
          starts_at: period.starts_at,
          ends_at: period.ends_at,
          reason: period.reason,
        })),
      });
    },
  });

  async function invalidateVehiclesCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "operations", "vehicles"),
    });
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "operations", "resources"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "operations", "vehicle-history", targetId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<OperationVehicle>({
    executeToggle: (vehicle, nextActive, operationId) =>
      toggleMutation.mutateAsync({ vehicle, nextActive, operationId }),
    activeOf: (vehicle) => vehicle.active,
    onSuccess: (updated) => {
      setNotice(es.operations.vehicles.updatedNotice(updated.name));
      void invalidateVehiclesCache(updated.id);
    },
  });

  function restoreEditorFocus() {
    queueMicrotask(() => {
      if (lastEditorTriggerRef.current?.isConnected) {
        lastEditorTriggerRef.current.focus();
      } else {
        headingRef?.current?.focus();
      }
    });
  }

  function handleSaved(vehicle: OperationVehicle, wasEdit: boolean) {
    setEditorState({ mode: "closed" });
    setNotice(
      wasEdit
        ? es.operations.vehicles.updatedNotice(vehicle.name)
        : es.operations.vehicles.createdNotice(vehicle.name),
    );
    void invalidateVehiclesCache(vehicle.id);
    restoreEditorFocus();
  }

  function handleReloadVehicle(fresh: OperationVehicle) {
    setEditorState((prev) => ({
      mode: "edit",
      vehicle: fresh,
      reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.operations.vehicles.reloadedNotice(fresh.name));
  }

  const columns: readonly DataTableColumn<OperationVehicle>[] = [
    {
      key: "name",
      header: es.operations.vehicles.columns.name,
      isRowHeader: true,
      render: (row) => (
        <div className="place-name-cell">
          <strong>{row.name}</strong>
          <span className="help">{row.plate ?? es.operations.vehicles.noPlate}</span>
        </div>
      ),
    },
    {
      key: "vehicle_type",
      header: es.operations.vehicles.columns.vehicleType,
      render: (row) => row.vehicle_type,
    },
    {
      key: "capacity",
      header: es.operations.vehicles.columns.capacity,
      render: (row) => (
        <div className="place-name-cell">
          <span>{es.operations.vehicles.capacityPax(row.passenger_capacity)}</span>
          <span className="help">
            {row.luggage_capacity !== null
              ? es.operations.vehicles.capacityLuggage(row.luggage_capacity)
              : es.operations.vehicles.noLuggage}
          </span>
        </div>
      ),
    },
    {
      key: "unavailability",
      header: es.operations.vehicles.columns.unavailability,
      render: (row) =>
        row.unavailability.length === 0 ? (
          <span className="muted">{es.operations.fleet.unavailability.noneLabel}</span>
        ) : (
          <div className="place-name-cell">
            <span className="badge">
              {es.operations.fleet.unavailability.countBadge(row.unavailability.length)}
            </span>
            <span className="help">{formatUnavailabilityPeriodSummary(row.unavailability[0])}</span>
          </div>
        ),
    },
    {
      key: "status",
      header: es.operations.vehicles.columns.status,
      render: (row) => (
        <span className={row.active ? "badge badge-active" : "badge badge-inactive"}>
          {row.active ? es.operations.fleet.statusActive : es.operations.fleet.statusInactive}
        </span>
      ),
    },
    {
      key: "actions",
      header: es.operations.vehicles.columns.actions,
      align: "right",
      render: (row) => (
        <div className="catalog-row-actions">
          {canDispatch && (
            <>
              <Button
                onClick={(event) => {
                  const trigger = event.currentTarget;
                  unsaved.requestLeaveConfirmation(() => {
                    lastEditorTriggerRef.current = trigger;
                    setNotice("");
                    setEditorState({ mode: "edit", vehicle: row, reloadSeq: 0 });
                  });
                }}
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              <Button onClick={() => toggle.requestToggle(row)}>
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            </>
          )}
          <Button
            onClick={(event) => {
              lastHistoryTriggerRef.current = event.currentTarget;
              setHistoryVehicle(row);
            }}
          >
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  const hasActiveFilter = Boolean(searchQuery.trim()) || search.status !== "all";
  const listStatus = vehiclesQuery.isPending
    ? "loading"
    : vehiclesQuery.isError
      ? "error"
      : "ready";
  const rows = vehiclesQuery.data?.data ?? [];

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.operations.vehicles.title}
          </h1>
          <p className="muted">{es.operations.vehicles.subtitle}</p>
        </div>
      </div>

      <OperationsViewNav current="vehicles" />

      {!canDispatch && (
        <p className="status lab-notice" role="status">
          {es.operations.fleet.readOnlyNotice}
        </p>
      )}

      {notice && (
        <p className="status lab-notice" role="status">
          {notice}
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

      {editorState.mode !== "closed" && canDispatch && (
        <VehicleEditorForm
          key={
            editorState.mode === "edit"
              ? `edit:${editorState.vehicle.id}:${editorState.vehicle.revision}:${editorState.reloadSeq}`
              : `create:${editorState.instanceKey}`
          }
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={editorState.mode}
          editingVehicle={editorState.mode === "edit" ? editorState.vehicle : null}
          onSaved={handleSaved}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
              restoreEditorFocus();
            })
          }
          onReloadVehicle={handleReloadVehicle}
        />
      )}

      <FilterBar
        values={{ q: searchQuery, status: search.status, page: search.page }}
        searchPlaceholder={es.operations.vehicles.searchPlaceholder}
        searchMaxLength={80}
        activeSummary={es.operations.fleet.activeFilterSummary}
        onChange={(next) => {
          setSearchQuery(next.q.slice(0, 80));
          onSearchChange({
            status: next.status as FleetUrlSearch["status"],
            page: next.page,
          });
        }}
        onClearAll={() => {
          setSearchQuery("");
          onSearchChange({ status: "all", page: 1 });
        }}
      />

      <DataTable
        title={es.operations.vehicles.tableTitle}
        icon={<Bus aria-hidden="true" />}
        caption={es.operations.vehicles.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.operations.vehicles.loadingTitle}
        emptyTitle={
          hasActiveFilter
            ? es.operations.vehicles.emptyFilteredTitle
            : es.operations.vehicles.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.operations.vehicles.emptyFilteredDescription
            : es.operations.vehicles.emptyDescription
        }
        errorTitle={es.operations.vehicles.errorTitle}
        errorDescription={
          vehiclesQuery.error instanceof Error ? vehiclesQuery.error.message : undefined
        }
        onRetry={() => void vehiclesQuery.refetch()}
        toolbarActions={
          canDispatch ? (
            <Button
              variant="primary"
              onClick={(event) => {
                const trigger = event.currentTarget;
                unsaved.requestLeaveConfirmation(() => {
                  lastEditorTriggerRef.current = trigger;
                  setNotice("");
                  setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
                });
              }}
            >
              <Plus aria-hidden="true" />
              {es.operations.vehicles.createAction}
            </Button>
          ) : undefined
        }
        pagination={
          vehiclesQuery.data
            ? {
                page: vehiclesQuery.data.page,
                hasMore: vehiclesQuery.data.has_more,
                onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                disabled: vehiclesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyVehicle && (
        <CatalogHistoryPanel<OperationVehicleChange>
          recordName={historyVehicle.name}
          queryKeyPrefix={scopedQueryKey(
            membership,
            "operations",
            "vehicle-history",
            historyVehicle.id,
          )}
          fetchPage={(page, signal) =>
            operationsApi.getVehicleHistory(membership, historyVehicle.id, page, signal)
          }
          formatEntryChanges={formatVehicleChangeSummary}
          onClose={() => {
            setHistoryVehicle(null);
            queueMicrotask(() => lastHistoryTriggerRef.current?.focus());
          }}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.operations.vehicles.confirmToggleTitle(record.active)}
        description={(record) =>
          es.operations.vehicles.confirmToggleDescription(record.name, record.active)
        }
        confirmLabel={(record) => es.operations.vehicles.confirmToggleAction(record.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
