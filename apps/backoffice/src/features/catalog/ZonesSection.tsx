import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useBlocker } from "@tanstack/react-router";
import { ExternalLink, History, MapPin, Pencil, Plus, Power } from "lucide-react";
import { useEffect, useState } from "react";
import type { CatalogApi, CatalogZone } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { FormField } from "../../components/FormField";
import {
  UncertainOperationBanner,
  useServerValidatedForm,
  ValidatedForm,
} from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isUncertainWriteOutcome, useIdempotentCommand } from "../../lib/idempotency";
import { type CatalogUrlSearch, parseCatalogUrlSearch } from "../../lib/url-filters";
import { ZoneHistoryPanel } from "./CatalogHistoryPanel";
import { describeZoneStatusText } from "./catalog-format";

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
  const [reloadError, setReloadError] = useState("");
  const [reloading, setReloading] = useState(false);
  const [openingExisting, setOpeningExisting] = useState(false);
  const [serverConflictSnapshot, setServerConflictSnapshot] = useState<CatalogZone | null>(null);
  const [serverConflictLoading, setServerConflictLoading] = useState(false);
  const [serverConflictError, setServerConflictError] = useState("");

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
    conflict,
    duplicateExistingId,
  } = controller;

  const draftValues = watch();

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => onDirtyChange(false);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (!conflict || mode !== "edit" || !editingZone) {
      setServerConflictSnapshot(null);
      setServerConflictError("");
      setServerConflictLoading(false);
      return;
    }
    const abort = new AbortController();
    setServerConflictLoading(true);
    setServerConflictError("");
    void catalogApi
      .getZone(membership, editingZone.id, abort.signal)
      .then((fresh) => {
        if (!abort.signal.aborted) {
          setServerConflictSnapshot(fresh);
          setServerConflictLoading(false);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setServerConflictError(es.patterns.conflict.comparisonUnavailable);
          setServerConflictLoading(false);
        }
      });
    return () => {
      abort.abort();
    };
  }, [catalogApi, conflict, editingZone, membership, mode]);

  const conflictComparison =
    conflict && serverConflictSnapshot
      ? [
          {
            label: es.catalog.zones.fields.code,
            serverValue: serverConflictSnapshot.code,
            draftValue: draftValues.code ?? "",
          },
          {
            label: es.catalog.zones.fields.name,
            serverValue: serverConflictSnapshot.name,
            draftValue: draftValues.name ?? "",
          },
          {
            label: es.catalog.zones.fields.active,
            serverValue: serverConflictSnapshot.active
              ? es.catalog.zones.statusActive
              : es.catalog.zones.statusInactive,
            draftValue: draftValues.active
              ? es.catalog.zones.statusActive
              : es.catalog.zones.statusInactive,
          },
        ]
      : undefined;

  async function handleReloadLatest() {
    if (!editingZone) return;
    setReloadError("");
    setReloading(true);
    try {
      const fresh =
        serverConflictSnapshot ?? (await catalogApi.getZone(membership, editingZone.id));
      onReloadZone(fresh);
    } catch (error) {
      setReloadError(error instanceof Error ? error.message : es.catalog.zones.errorTitle);
    } finally {
      setReloading(false);
    }
  }

  async function handleOpenExisting() {
    if (!duplicateExistingId) return;
    setReloadError("");
    setOpeningExisting(true);
    try {
      await onOpenExisting(duplicateExistingId);
    } catch (error) {
      setReloadError(error instanceof Error ? error.message : es.catalog.zones.errorTitle);
    } finally {
      setOpeningExisting(false);
    }
  }

  return (
    <section
      className="editor catalog-editor"
      aria-label={
        mode === "edit" && editingZone
          ? es.catalog.zones.editHeading(editingZone.name)
          : es.catalog.zones.createHeading
      }
    >
      <div className="catalog-editor-header">
        <h2>
          {mode === "edit" && editingZone
            ? es.catalog.zones.editHeading(editingZone.name)
            : es.catalog.zones.createHeading}
        </h2>
      </div>

      {reloadError && (
        <p className="error" role="alert">
          {reloadError}
        </p>
      )}

      <ValidatedForm
        controller={controller}
        conflictCurrentRevision={serverConflictSnapshot?.revision}
        conflictComparison={conflictComparison}
        conflictComparisonLoading={serverConflictLoading}
        conflictComparisonError={serverConflictError || undefined}
        onReloadLatest={
          mode === "edit" && editingZone ? () => void handleReloadLatest() : undefined
        }
        extraFeedback={
          duplicateExistingId ? (
            <div className="conflict-banner" role="alert">
              <div className="conflict-banner-body">
                <div>
                  <p className="state-title">{es.catalog.errors.duplicateTitle}</p>
                  <p>{es.catalog.errors.duplicateDescription}</p>
                </div>
              </div>
              <div className="actions">
                <Button
                  variant="primary"
                  disabled={openingExisting}
                  onClick={() => void handleOpenExisting()}
                >
                  <ExternalLink aria-hidden="true" />
                  {es.catalog.actions.openExisting}
                </Button>
              </div>
            </div>
          ) : null
        }
      >
        <fieldset disabled={pending || reloading}>
          <legend className="sr-only">
            {mode === "edit" && editingZone
              ? es.catalog.zones.editHeading(editingZone.name)
              : es.catalog.zones.createHeading}
          </legend>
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
      </ValidatedForm>
    </section>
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
  const [toggleTarget, setToggleTarget] = useState<CatalogZone | null>(null);
  const [toggleError, setToggleError] = useState("");
  const [notice, setNotice] = useState("");
  const [formDirty, setFormDirty] = useState(false);

  const isDirty = editorState.mode !== "closed" && formDirty;
  const unsaved = useUnsavedChangesRegistry("catalog-zones", isDirty);

  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (!isDirty) return false;
      if (current.pathname === next.pathname) {
        const currentTab = parseCatalogUrlSearch(current.search).tab;
        const nextTab = parseCatalogUrlSearch(next.search).tab;
        if (currentTab === nextTab) {
          return false;
        }
      }
      return true;
    },
    withResolver: true,
    enableBeforeUnload: isDirty,
  });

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

  const toggleCommand = useIdempotentCommand<
    { zone: CatalogZone; nextActive: boolean },
    CatalogZone
  >(async (payload, operationId) => {
    return toggleMutation.mutateAsync({ ...payload, operationId });
  });

  async function invalidateZonesCache(targetId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "zones"),
    });
    if (targetId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "zone-history", targetId),
      });
    }
  }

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

  async function handleOpenExisting(existingId: string) {
    const existing = await catalogApi.getZone(membership, existingId);
    setFormDirty(false);
    setEditorState({ mode: "edit", zone: existing, reloadSeq: 1 });
    setNotice("");
  }

  async function handleConfirmToggle() {
    if (!toggleTarget) return;
    setToggleError("");
    const payload = { zone: toggleTarget, nextActive: !toggleTarget.active };
    try {
      const outcome = await toggleCommand.submit(payload);
      if (outcome.status === "succeeded") {
        setToggleTarget(null);
        setNotice(es.catalog.zones.updatedNotice(outcome.result.name));
        void invalidateZonesCache(outcome.result.id);
      }
    } catch (error) {
      setToggleTarget(null);
      if (!isUncertainWriteOutcome(error)) {
        setToggleError(error instanceof Error ? error.message : es.catalog.errors.unknownFailure);
      }
    }
  }

  async function handleRetryToggle() {
    setToggleError("");
    try {
      const outcome = await toggleCommand.retryOriginal();
      if (outcome && outcome.status === "succeeded") {
        setNotice(es.catalog.zones.updatedNotice(outcome.result.name));
        void invalidateZonesCache(outcome.result.id);
      }
    } catch (error) {
      if (!isUncertainWriteOutcome(error)) {
        setToggleError(error instanceof Error ? error.message : es.catalog.errors.unknownFailure);
      }
    }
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
                    setEditorState({ mode: "edit", zone: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              <Button
                onClick={() => {
                  setToggleError("");
                  setToggleTarget(row);
                }}
              >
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

      {toggleCommand.uncertain && (
        <UncertainOperationBanner
          blockedByEdit={toggleCommand.blockedByUncertain}
          pending={toggleCommand.pending}
          onRetryOriginal={() => void handleRetryToggle()}
          onDiscard={toggleCommand.discardUncertain}
        />
      )}

      {toggleError && (
        <p className="error" role="alert">
          {toggleError}
        </p>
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
            <Button
              variant="primary"
              onClick={() =>
                unsaved.requestLeaveConfirmation(() => {
                  setNotice("");
                  setEditorState({ mode: "create", instanceKey: crypto.randomUUID() });
                })
              }
            >
              <Plus aria-hidden="true" />
              {es.catalog.actions.createZone}
            </Button>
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

      {toggleTarget && (
        <ConfirmDialog
          open={Boolean(toggleTarget)}
          onOpenChange={(open) => {
            if (!open && !toggleCommand.pending) {
              setToggleTarget(null);
            }
          }}
          title={es.catalog.zones.confirmToggleTitle(toggleTarget.active)}
          description={es.catalog.zones.confirmToggleDescription(
            toggleTarget.name,
            toggleTarget.active,
          )}
          confirmLabel={es.catalog.zones.confirmToggleAction(toggleTarget.active)}
          cancelLabel={es.catalog.actions.cancelForm}
          tone={toggleTarget.active ? "danger" : "default"}
          pending={toggleCommand.pending}
          onConfirm={() => void handleConfirmToggle()}
        />
      )}

      {blocker.status === "blocked" && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) {
              blocker.reset();
            }
          }}
          title={es.patterns.unsavedChanges.title}
          description={es.patterns.unsavedChanges.description}
          confirmLabel={es.patterns.unsavedChanges.confirmLeave}
          cancelLabel={es.patterns.unsavedChanges.cancelStay}
          tone="danger"
          onConfirm={() => {
            blocker.proceed();
          }}
        />
      )}
    </div>
  );
}
