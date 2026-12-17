import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, MapPin, Pencil, Plus, Power, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import type { CatalogApi, CatalogZone } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { FormField } from "../../components/FormField";
import { UncertainOperationBanner, useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { ZoneHistoryPanel } from "./CatalogHistoryPanel";
import { describeZoneStatusText } from "./catalog-format";
import {
  CatalogActivationConfirmDialog,
  CatalogEditorSection,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import { CatalogImportPanel } from "./import/CatalogImportPanel";
import { createZoneDuplicateVerifier } from "./import/duplicate-verifiers";

type ZoneFormValues = {
  code: string;
  name: string;
  active: boolean;
};

const allowedZoneFields = new Set<keyof ZoneFormValues>(["code", "name", "active"]);

function ZoneEditorForm({
  catalogApi,
  membership,
  csrfToken,
  mode,
  editingZone,
  onSaved,
  onCancel,
  onReloadZone,
  onOpenExisting,
  onDirtyChange,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  csrfToken: string;
  mode: "create" | "edit";
  editingZone: CatalogZone | null;
  onSaved: (zone: CatalogZone, wasEdit: boolean) => void;
  onCancel: () => void;
  onReloadZone: (zone: CatalogZone) => void;
  onOpenExisting: (existingId: string) => Promise<void>;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const writeMutation = useMutation({
    mutationFn: async (vars: { values: ZoneFormValues; operationId: string }) => {
      if (mode === "edit" && editingZone) {
        return catalogApi.reviseZone(membership, csrfToken, editingZone.id, {
          operation_id: vars.operationId,
          expected_revision: editingZone.revision,
          code: vars.values.code.trim(),
          name: vars.values.name.trim(),
          active: vars.values.active,
        });
      }
      return catalogApi.createZone(membership, csrfToken, {
        operation_id: vars.operationId,
        expected_revision: 0,
        code: vars.values.code.trim(),
        name: vars.values.name.trim(),
        active: vars.values.active,
      });
    },
  });

  const controller = useServerValidatedForm<ZoneFormValues, CatalogZone>({
    defaultValues: {
      code: editingZone?.code ?? "",
      name: editingZone?.name ?? "",
      active: editingZone?.active ?? true,
    },
    allowedFields: allowedZoneFields,
    expectedRevision: mode === "edit" && editingZone ? editingZone.revision : 0,
    onSubmitCommand: async (values, operationId) => {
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
      formState: { errors, isDirty },
    },
    pending,
  } = controller;

  const draftValues = watch();

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  const heading =
    mode === "edit" && editingZone
      ? es.catalog.zones.editHeading(editingZone.name)
      : es.catalog.zones.createHeading;

  return (
    <CatalogEditorSection
      heading={heading}
      mode={mode}
      editingRecord={editingZone}
      controller={controller}
      errorFallback={es.catalog.zones.errorTitle}
      fetchLatest={(id, signal) => catalogApi.getZone(membership, id, signal)}
      buildConflictComparison={(serverSnapshot) => [
        {
          label: es.catalog.zones.fields.code,
          serverValue: serverSnapshot.code,
          draftValue: draftValues.code ?? "",
        },
        {
          label: es.catalog.zones.fields.name,
          serverValue: serverSnapshot.name,
          draftValue: draftValues.name ?? "",
        },
        {
          label: es.catalog.zones.fields.active,
          serverValue: serverSnapshot.active
            ? es.catalog.zones.statusActive
            : es.catalog.zones.statusInactive,
          draftValue: draftValues.active
            ? es.catalog.zones.statusActive
            : es.catalog.zones.statusInactive,
        },
      ]}
      onReloadRecord={onReloadZone}
      onOpenExisting={onOpenExisting}
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{heading}</legend>
          <div className="catalog-form-grid">
            <div>
              <FormField
                label={es.catalog.zones.codeLabel}
                hint={es.catalog.zones.codeHint}
                error={errors.code?.message}
                maxLength={32}
                autoCapitalize="characters"
                {...register("code")}
              />
            </div>
            <div>
              <FormField
                label={es.catalog.zones.nameLabel}
                hint={es.catalog.zones.nameHint}
                error={errors.name?.message}
                maxLength={160}
                {...register("name")}
              />
            </div>
          </div>
          <label className="catalog-checkbox">
            <input type="checkbox" {...register("active")} />
            <span>{es.catalog.zones.activeCheckboxLabel}</span>
          </label>
          {errors.active?.message && (
            <p className="field-error" role="alert">
              {errors.active.message}
            </p>
          )}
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

export function ZonesSection({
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
  const [editorState, setEditorState] = useState<
    | { mode: "closed" }
    | { mode: "create"; instanceKey: string }
    | { mode: "edit"; zone: CatalogZone; reloadSeq: number }
  >({ mode: "closed" });
  const [historyZone, setHistoryZone] = useState<CatalogZone | null>(null);
  const [notice, setNotice] = useState("");
  const [formDirty, setFormDirty] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importDirty, setImportDirty] = useState(false);

  const isDirty = (editorState.mode !== "closed" && formDirty) || (importOpen && importDirty);
  const unsaved = useUnsavedChangesRegistry("catalog-zones", isDirty);
  const blocker = useCatalogUnsavedBlocker(isDirty);

  const zonesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zones", search.q, search.status, search.page),
    queryFn: ({ signal }) =>
      catalogApi.listZones(
        membership,
        {
          q: search.q || undefined,
          active:
            search.status === "all" ? undefined : search.status === "active" ? "true" : "false",
          page: search.page,
        },
        signal,
      ),
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: { zone: CatalogZone; nextActive: boolean; operationId: string }) => {
      return catalogApi.reviseZone(membership, csrfToken, vars.zone.id, {
        operation_id: vars.operationId,
        expected_revision: vars.zone.revision,
        code: vars.zone.code,
        name: vars.zone.name,
        active: vars.nextActive,
      });
    },
  });

  async function invalidateZonesCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "zones"),
    });
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "zones-directory"),
    });
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "active-zone-picker"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "zone-history", targetId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<CatalogZone>({
    executeToggle: (zone, nextActive, operationId) =>
      toggleMutation.mutateAsync({ zone, nextActive, operationId }),
    activeOf: (zone) => zone.active,
    onSuccess: (updated) => {
      setNotice(es.catalog.zones.updatedNotice(updated.name));
      void invalidateZonesCache(updated.id);
    },
  });

  function handleSaved(saved: CatalogZone, wasEdit: boolean) {
    setFormDirty(false);
    setEditorState({ mode: "closed" });
    setNotice(
      wasEdit
        ? es.catalog.zones.updatedNotice(saved.name)
        : es.catalog.zones.createdNotice(saved.name),
    );
    void invalidateZonesCache(saved.id);
  }

  function handleReloadZone(fresh: CatalogZone) {
    setFormDirty(false);
    setEditorState((prev) => ({
      mode: "edit",
      zone: fresh,
      reloadSeq: prev.mode === "edit" ? prev.reloadSeq + 1 : 1,
    }));
    setNotice(es.catalog.zones.reloadedNotice(fresh.name));
  }

  async function openExistingZone(existingId: string) {
    const existing = await catalogApi.getZone(membership, existingId);
    setFormDirty(false);
    setEditorState({ mode: "edit", zone: existing, reloadSeq: 1 });
    setNotice("");
  }

  async function handleOpenExisting(existingId: string) {
    if (editorState.mode === "edit") {
      unsaved.requestLeaveConfirmation(() => {
        void openExistingZone(existingId).catch((error) => {
          setNotice(error instanceof Error ? error.message : es.catalog.zones.errorTitle);
        });
      });
      return;
    }
    await openExistingZone(existingId);
  }

  const columns: readonly DataTableColumn<CatalogZone>[] = [
    {
      key: "code",
      header: es.catalog.zones.columns.code,
      className: "code",
      render: (row) => row.code,
    },
    {
      key: "name",
      header: es.catalog.zones.columns.name,
      isRowHeader: true,
      render: (row) => row.name,
    },
    {
      key: "active",
      header: es.catalog.zones.columns.status,
      render: (row) => (
        <span className={row.active ? "badge badge-active" : "badge badge-inactive"}>
          {describeZoneStatusText(row)}
        </span>
      ),
    },
    {
      key: "actions",
      header: es.catalog.zones.columns.actions,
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
                    setEditorState({ mode: "edit", zone: row, reloadSeq: 0 });
                  })
                }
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
          <Button onClick={() => setHistoryZone(row)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  const hasActiveFilter = Boolean(search.q.trim()) || search.status !== "all";
  const listStatus = zonesQuery.isPending ? "loading" : zonesQuery.isError ? "error" : "ready";
  const rows = zonesQuery.data?.data ?? [];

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
          kind="zones"
          executeCreate={(payload, operationId, signal) =>
            catalogApi.createZone(
              membership,
              csrfToken,
              { ...payload, operation_id: operationId },
              signal,
            )
          }
          verifyDuplicate={createZoneDuplicateVerifier(catalogApi, membership)}
          onAnyCreated={() => void invalidateZonesCache()}
          onDirtyChange={setImportDirty}
          onRequestClose={() =>
            unsaved.requestLeaveConfirmation(() => {
              setImportDirty(false);
              setImportOpen(false);
            })
          }
        />
      )}

      {editorState.mode !== "closed" && canWrite && (
        <ZoneEditorForm
          key={
            editorState.mode === "edit"
              ? `edit:${editorState.zone.id}:${editorState.zone.revision}:${editorState.reloadSeq}`
              : `create:${editorState.instanceKey}`
          }
          catalogApi={catalogApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={editorState.mode}
          editingZone={editorState.mode === "edit" ? editorState.zone : null}
          onSaved={handleSaved}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setFormDirty(false);
              setEditorState({ mode: "closed" });
            })
          }
          onReloadZone={handleReloadZone}
          onOpenExisting={handleOpenExisting}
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
            page: 1,
          })
        }
      />

      <DataTable
        title={es.catalog.zones.tableTitle}
        icon={<MapPin aria-hidden="true" />}
        caption={es.catalog.zones.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(row) => row.id}
        status={listStatus}
        loadingTitle={es.catalog.zones.loadingTitle}
        emptyTitle={
          hasActiveFilter ? es.catalog.zones.emptyFilteredTitle : es.catalog.zones.emptyTitle
        }
        emptyDescription={
          hasActiveFilter
            ? es.catalog.zones.emptyFilteredDescription
            : es.catalog.zones.emptyDescription
        }
        errorTitle={es.catalog.zones.errorTitle}
        errorDescription={zonesQuery.error instanceof Error ? zonesQuery.error.message : undefined}
        onRetry={() => void zonesQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <div className="actions">
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setFormDirty(false);
                    setEditorState({ mode: "closed" });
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
                    setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
                  })
                }
              >
                <Plus aria-hidden="true" />
                {es.catalog.actions.createZone}
              </Button>
            </div>
          ) : undefined
        }
        pagination={
          zonesQuery.data
            ? {
                page: zonesQuery.data.page,
                hasMore: zonesQuery.data.has_more,
                onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                disabled: zonesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyZone && (
        <ZoneHistoryPanel
          catalogApi={catalogApi}
          membership={membership}
          zoneId={historyZone.id}
          zoneName={historyZone.name}
          onClose={() => setHistoryZone(null)}
        />
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) => es.catalog.zones.confirmToggleTitle(record.active)}
        description={(record) =>
          es.catalog.zones.confirmToggleDescription(record.name, record.active)
        }
        confirmLabel={(record) => es.catalog.zones.confirmToggleAction(record.active)}
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </div>
  );
}
