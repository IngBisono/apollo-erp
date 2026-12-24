import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { AlertOctagon, AlertTriangle, History, Pencil, Plus, Power, Users } from "lucide-react";
import { type RefObject, useMemo, useRef, useState } from "react";
import type { Path } from "react-hook-form";
import type { Membership } from "../../api/identity-response";
import type {
  OperationDriver,
  OperationDriverChange,
  OperationDriverCreate,
  OperationDriverRevision,
  OperationsApi,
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
  buildDriverConflictComparison,
  DRIVER_MAX_LANGUAGES,
  type DriverFormValues,
  evaluateDriverLicenseStatus,
  FLEET_MAX_UNAVAILABILITY_PERIODS,
  formatDriverChangeSummary,
  formatDriverLanguagesList,
  formatUnavailabilityPeriodSummary,
  periodToDraft,
  resolveDriverLanguageOptions,
  validateDriverForm,
} from "./fleet-helpers";
import { OperationsViewNav } from "./OperationsViewNav";
import { UnavailabilityPeriodsEditor } from "./UnavailabilityPeriodsEditor";

type DriverEditorState =
  | { mode: "closed" }
  | { mode: "create"; instanceKey: string }
  | { mode: "edit"; driver: OperationDriver; reloadSeq: number };

function buildAllowedDriverFields(): ReadonlySet<Path<DriverFormValues>> {
  const fields = new Set<Path<DriverFormValues>>([
    "name",
    "phone",
    "languages",
    "license_expires_on",
    "active",
    "unavailability",
  ]);
  for (let i = 0; i < FLEET_MAX_UNAVAILABILITY_PERIODS; i += 1) {
    fields.add(`unavailability.${i}.start_date` as Path<DriverFormValues>);
    fields.add(`unavailability.${i}.start_time` as Path<DriverFormValues>);
    fields.add(`unavailability.${i}.end_date` as Path<DriverFormValues>);
    fields.add(`unavailability.${i}.end_time` as Path<DriverFormValues>);
    fields.add(`unavailability.${i}.reason` as Path<DriverFormValues>);
  }
  return fields;
}

const allowedDriverFields = buildAllowedDriverFields();

const driverFieldAliases: Readonly<Record<string, Path<DriverFormValues>>> = {
  name: "name",
  phone: "phone",
  languages: "languages",
  license_expires_on: "license_expires_on",
  active: "active",
  unavailability: "unavailability",
};

function DriverLicenseBadge({ licenseExpiresOn }: { licenseExpiresOn: string | null }) {
  const evaluation = evaluateDriverLicenseStatus(licenseExpiresOn);
  if (evaluation.kind === "expired") {
    return (
      <span className="badge badge-attention-danger">
        <AlertOctagon aria-hidden="true" />
        <span>{evaluation.label}</span>
      </span>
    );
  }
  if (evaluation.kind === "expiring_soon" || evaluation.kind === "missing") {
    return (
      <span className="badge badge-attention-warn">
        <AlertTriangle aria-hidden="true" />
        <span>{evaluation.label}</span>
      </span>
    );
  }
  return <span>{evaluation.label}</span>;
}

function DriverEditorForm({
  operationsApi,
  membership,
  csrfToken,
  mode,
  editingDriver,
  onSaved,
  onCancel,
  onReloadDriver,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingDriver: OperationDriver | null;
  onSaved: (driver: OperationDriver, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadDriver: (driver: OperationDriver) => void;
}) {
  const languagesLegendId = "driver-languages-legend";
  const languagesHelpId = "driver-languages-help";
  const languagesErrId = "driver-languages-err";

  type DriverCommandBody =
    | Omit<OperationDriverCreate, "operation_id">
    | Omit<OperationDriverRevision, "operation_id">;

  const writeMutation = useMutation({
    mutationFn: async (vars: {
      payload: OperationDriverCreate | OperationDriverRevision;
    }): Promise<OperationDriver> => {
      if (mode === "edit" && editingDriver) {
        return operationsApi.reviseDriver(
          membership,
          csrfToken,
          editingDriver.id,
          vars.payload as OperationDriverRevision,
        );
      }
      return operationsApi.createDriver(
        membership,
        csrfToken,
        vars.payload as OperationDriverCreate,
      );
    },
  });

  const expectedRevision = mode === "edit" && editingDriver ? editingDriver.revision : 0;

  const controller = useServerValidatedForm<DriverFormValues, OperationDriver, DriverCommandBody>({
    defaultValues: {
      name: editingDriver?.name ?? "",
      phone: editingDriver?.phone ?? "",
      languages: editingDriver ? [...editingDriver.languages] : [],
      license_expires_on: editingDriver?.license_expires_on ?? "",
      active: editingDriver?.active ?? true,
      unavailability: editingDriver ? editingDriver.unavailability.map(periodToDraft) : [],
    },
    allowedFields: allowedDriverFields,
    fieldAliases: driverFieldAliases,
    expectedRevision,
    prepareCommandPayload: (values) => {
      const check = validateDriverForm(values);
      if (!check.payload) {
        const firstField = Object.keys(check.fieldErrors)[0] as Path<DriverFormValues> | undefined;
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
        } as OperationDriverCreate | OperationDriverRevision,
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
      setValue,
      setFocus,
      clearErrors,
      formState: { errors, isDirty },
    },
    pending,
  } = controller;

  const draftValues = watch();
  const selectedLanguages = draftValues.languages ?? [];
  const languageOptions = useMemo(
    () => resolveDriverLanguageOptions(selectedLanguages),
    [selectedLanguages],
  );

  const licensePreview = evaluateDriverLicenseStatus(
    draftValues.license_expires_on?.trim() || null,
  );

  useUnsavedChangesRegistry("operations-drivers-editor", isDirty);

  const heading =
    mode === "edit" && editingDriver
      ? es.operations.drivers.editHeading(editingDriver.name)
      : es.operations.drivers.createHeading;

  function toggleLanguage(code: string, checked: boolean) {
    const next = checked
      ? [...new Set([...selectedLanguages, code])].sort()
      : selectedLanguages.filter((item) => item !== code);
    setValue("languages", next, { shouldDirty: true, shouldValidate: true });
    if (next.length <= DRIVER_MAX_LANGUAGES) {
      clearErrors("languages");
    }
  }

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingDriver}
      controller={controller}
      errorFallback={es.operations.drivers.errorTitle}
      fetchLatest={(id, signal) => operationsApi.getDriver(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) =>
        buildDriverConflictComparison(serverSnapshot, draftValues)
      }
      onReloadRecord={onReloadDriver}
      focusHeadingOnMount
    >
      {({ disabling }) => (
        <fieldset disabled={disabling} className="story-stack">
          <legend className="sr-only">{heading}</legend>
          <div className="catalog-form-grid">
            <div>
              <FormField
                label={`${es.operations.drivers.fields.name} *`}
                hint={es.operations.drivers.fields.nameHint}
                error={errors.name?.message}
                maxLength={80}
                required
                {...register("name")}
              />
            </div>
            <div>
              <FormField
                label={es.operations.drivers.fields.phone}
                hint={es.operations.drivers.fields.phoneHint}
                error={errors.phone?.message}
                maxLength={40}
                type="tel"
                {...register("phone")}
              />
            </div>
            <div>
              <FormField
                label={es.operations.drivers.fields.licenseExpiresOn}
                hint={es.operations.drivers.fields.licenseExpiresOnHint}
                error={errors.license_expires_on?.message}
                type="date"
                {...register("license_expires_on")}
              />
            </div>
          </div>

          {licensePreview.kind === "missing" && (
            <p className="status lab-notice" role="status">
              {es.operations.drivers.license.missingFormNotice}
            </p>
          )}
          {(licensePreview.kind === "expired" || licensePreview.kind === "expiring_soon") && (
            <div className="status lab-notice" role="status">
              <DriverLicenseBadge
                licenseExpiresOn={draftValues.license_expires_on?.trim() || null}
              />
            </div>
          )}

          <fieldset
            className="party-services-fieldset"
            aria-labelledby={languagesLegendId}
            aria-describedby={
              errors.languages?.message ? `${languagesErrId} ${languagesHelpId}` : languagesHelpId
            }
          >
            <legend id={languagesLegendId}>{es.operations.drivers.fields.languages}</legend>
            <div className="fleet-languages-grid">
              {languageOptions.map((option) => {
                const checked = selectedLanguages.includes(option.code);
                const disabledAtCap = !checked && selectedLanguages.length >= DRIVER_MAX_LANGUAGES;
                return (
                  <label key={option.code} className="checkbox-inline">
                    <input
                      type="checkbox"
                      value={option.code}
                      checked={checked}
                      disabled={disabledAtCap}
                      onChange={(event) => toggleLanguage(option.code, event.target.checked)}
                    />
                    <span>{option.label}</span>
                  </label>
                );
              })}
            </div>
            <p id={languagesHelpId} className="help">
              {es.operations.drivers.fields.languagesHint}
            </p>
            {errors.languages?.message && (
              <p id={languagesErrId} className="field-error" role="alert">
                {errors.languages.message}
              </p>
            )}
          </fieldset>

          <div>
            <label className="catalog-checkbox">
              <input type="checkbox" {...register("active")} />
              <span>{es.operations.drivers.activeCheckboxLabel}</span>
            </label>
            {mode === "edit" && editingDriver?.active && !draftValues.active && (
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

export function DriversSection({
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

  // Driver search may contain personal names; it stays in memory and never enters the URL, history, `next` or storage.
  const [nameQuery, setNameQuery] = useState("");
  const [editorState, setEditorState] = useState<DriverEditorState>({ mode: "closed" });
  const [historyDriver, setHistoryDriver] = useState<OperationDriver | null>(null);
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

  const driversQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "operations",
      "drivers",
      nameQuery,
      search.status,
      search.page,
    ),
    queryFn: ({ signal }) =>
      operationsApi.listDrivers(
        membership,
        {
          q: nameQuery.trim() || undefined,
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
      driver: OperationDriver;
      nextActive: boolean;
      operationId: string;
    }) => {
      return operationsApi.reviseDriver(membership, csrfToken, vars.driver.id, {
        operation_id: vars.operationId,
        expected_revision: vars.driver.revision,
        name: vars.driver.name,
        phone: vars.driver.phone,
        languages: [...vars.driver.languages],
        license_expires_on: vars.driver.license_expires_on,
        active: vars.nextActive,
        unavailability: vars.driver.unavailability.map((period) => ({
          starts_at: period.starts_at,
          ends_at: period.ends_at,
          reason: period.reason,
        })),
      });
    },
  });

  async function invalidateDriversCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "operations", "drivers"),
    });
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "operations", "resources"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "operations", "driver-history", targetId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<OperationDriver>({
    executeToggle: (driver, nextActive, operationId) =>
      toggleMutation.mutateAsync({ driver, nextActive, operationId }),
    activeOf: (driver) => driver.active,
    onSuccess: (updated) => {
      setNotice(es.operations.drivers.updatedNotice(updated.name));
      void invalidateDriversCache(updated.id);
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

  function handleSaved(driver: OperationDriver, wasEdit: boolean) {
    setEditorState({ mode: "closed" });
    setNotice(
      wasEdit
        ? es.operations.drivers.updatedNotice(driver.name)
        : es.operations.drivers.createdNotice(driver.name),
    );
    void invalidateDriversCache(driver.id);
    restoreEditorFocus();
  }

  function handleReloadDriver(fresh: OperationDriver) {
    setEditorState((prev) => ({
      mode: "edit",
      driver: fresh,
      reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.operations.drivers.reloadedNotice(fresh.name));
  }

  const columns: readonly DataTableColumn<OperationDriver>[] = [
    {
      key: "name",
      header: es.operations.drivers.columns.name,
      isRowHeader: true,
      render: (row) => (
        <div className="place-name-cell">
          <strong>{row.name}</strong>
          {row.phone && <span className="help">{row.phone}</span>}
        </div>
      ),
    },
    {
      key: "languages",
      header: es.operations.drivers.columns.languages,
      render: (row) => formatDriverLanguagesList(row.languages),
    },
    {
      key: "license",
      header: es.operations.drivers.columns.license,
      render: (row) => <DriverLicenseBadge licenseExpiresOn={row.license_expires_on} />,
    },
    {
      key: "unavailability",
      header: es.operations.drivers.columns.unavailability,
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
      header: es.operations.drivers.columns.status,
      render: (row) => (
        <span className={row.active ? "badge badge-active" : "badge badge-inactive"}>
          {row.active ? es.operations.fleet.statusActive : es.operations.fleet.statusInactive}
        </span>
      ),
    },
    {
      key: "actions",
      header: es.operations.drivers.columns.actions,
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
                    setEditorState({ mode: "edit", driver: row, reloadSeq: 0 });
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
              setHistoryDriver(row);
            }}
          >
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  const hasActiveFilter = Boolean(nameQuery.trim()) || search.status !== "all";
  const listStatus = driversQuery.isPending ? "loading" : driversQuery.isError ? "error" : "ready";
  const rows = driversQuery.data?.data ?? [];

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.operations.drivers.title}
          </h1>
          <p className="muted">{es.operations.drivers.subtitle}</p>
        </div>
      </div>

      <OperationsViewNav current="drivers" />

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
        <DriverEditorForm
          key={
            editorState.mode === "edit"
              ? `edit:${editorState.driver.id}:${editorState.driver.revision}:${editorState.reloadSeq}`
              : `create:${editorState.instanceKey}`
          }
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={editorState.mode}
          editingDriver={editorState.mode === "edit" ? editorState.driver : null}
          onSaved={handleSaved}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
              restoreEditorFocus();
            })
          }
          onReloadDriver={handleReloadDriver}
        />
      )}

      <FilterBar
        values={{ q: nameQuery, status: search.status, page: search.page }}
        searchPlaceholder={es.operations.drivers.searchPlaceholder}
        searchMaxLength={80}
        activeSummary={es.operations.fleet.activeFilterSummary}
        onChange={(next) => {
          setNameQuery(next.q.slice(0, 80));
          onSearchChange({
            status: next.status as FleetUrlSearch["status"],
            page: next.page,
          });
        }}
        onClearAll={() => {
          setNameQuery("");
          onSearchChange({ status: "all", page: 1 });
        }}
      />

      <DataTable
        title={es.operations.drivers.tableTitle}
        icon={<Users aria-hidden="true" />}
        caption={es.operations.drivers.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.operations.drivers.loadingTitle}
        emptyTitle={
          hasActiveFilter
            ? es.operations.drivers.emptyFilteredTitle
            : es.operations.drivers.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.operations.drivers.emptyFilteredDescription
            : es.operations.drivers.emptyDescription
        }
        errorTitle={es.operations.drivers.errorTitle}
        errorDescription={
          driversQuery.error instanceof Error ? driversQuery.error.message : undefined
        }
        onRetry={() => void driversQuery.refetch()}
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
              {es.operations.drivers.createAction}
            </Button>
          ) : undefined
        }
        pagination={
          driversQuery.data
            ? {
                page: driversQuery.data.page,
                hasMore: driversQuery.data.has_more,
                onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                disabled: driversQuery.isFetching,
              }
            : undefined
        }
      />

      {historyDriver && (
        <CatalogHistoryPanel<OperationDriverChange>
          recordName={historyDriver.name}
          queryKeyPrefix={scopedQueryKey(
            membership,
            "operations",
            "driver-history",
            historyDriver.id,
          )}
          fetchPage={(page, signal) =>
            operationsApi.getDriverHistory(membership, historyDriver.id, page, signal)
          }
          formatEntryChanges={formatDriverChangeSummary}
          onClose={() => {
            setHistoryDriver(null);
            queueMicrotask(() => lastHistoryTriggerRef.current?.focus());
          }}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.operations.drivers.confirmToggleTitle(record.active)}
        description={(record) =>
          es.operations.drivers.confirmToggleDescription(record.name, record.active)
        }
        confirmLabel={(record) => es.operations.drivers.confirmToggleAction(record.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
