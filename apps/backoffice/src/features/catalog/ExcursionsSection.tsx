import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Compass, Eye, History, Pencil, Plus, Power } from "lucide-react";
import { useState } from "react";
import type { CatalogApi } from "../../api/catalog-api";
import type { Excursion, ExcursionsApi } from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import type { CatalogUrlSearch } from "../../lib/url-filters";
import { ExcursionHistoryPanel } from "./CatalogHistoryPanel";
import {
  CatalogActivationConfirmDialog,
  CatalogUnsavedBlockerDialog,
  useCatalogActivationToggle,
  useCatalogUnsavedBlocker,
} from "./catalog-shared";
import { ExcursionDetailView } from "./ExcursionDetailView";
import { ExcursionEditorForm } from "./ExcursionEditorForm";
import {
  formatActiveShiftsSummary,
  formatRestrictionsSummary,
  formatSuppliersSummary,
  formatWeekdaysCompact,
  hasExcursionSupplierVisibility,
} from "./excursions-helpers";

export function ExcursionsSection({
  excursionsApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
}: {
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  search: CatalogUrlSearch;
  onSearchChange: (next: CatalogUrlSearch) => void;
}) {
  const queryClient = useQueryClient();
  const canWrite = hasCapability(membership, "configuration.manage");
  const unsaved = useUnsavedChangesController();
  const blocker = useCatalogUnsavedBlocker(false);

  const [notice, setNotice] = useState("");
  const [historyExcursion, setHistoryExcursion] = useState<Excursion | null>(null);
  const [editorState, setEditorState] = useState<
    | { mode: "closed" }
    | { mode: "create"; instanceKey: string }
    | { mode: "edit"; excursion: Excursion; reloadSeq: number }
  >({ mode: "closed" });

  const excursionsQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "catalog",
      "excursions",
      search.q,
      search.status,
      search.page,
    ),
    enabled: !search.excursion_id,
    queryFn: ({ signal }) =>
      excursionsApi.listExcursions(
        membership,
        {
          name: search.q || undefined,
          active:
            search.status === "all" ? undefined : search.status === "active" ? "true" : "false",
          page: search.page,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const detailQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "excursion-detail", search.excursion_id ?? ""),
    enabled: Boolean(search.excursion_id),
    queryFn: ({ signal }) =>
      excursionsApi.getExcursion(membership, search.excursion_id ?? "", signal),
  });

  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      excursion: Excursion;
      nextActive: boolean;
      operationId: string;
    }) => {
      return excursionsApi.reviseExcursion(membership, csrfToken, vars.excursion.id, {
        operation_id: vars.operationId,
        expected_revision: vars.excursion.revision,
        name: vars.excursion.name,
        description: vars.excursion.description,
        active: vars.nextActive,
        duration_minutes: vars.excursion.duration_minutes,
        transport_included: vars.excursion.transport_included,
        children_allowed: vars.excursion.children_allowed,
        infants_allowed: vars.excursion.infants_allowed,
        min_passengers: vars.excursion.min_passengers,
        max_passengers: vars.excursion.max_passengers,
        weekdays: [...vars.excursion.weekdays],
        seasons: vars.excursion.seasons.map((season) => ({
          starts_on: season.starts_on,
          ends_on: season.ends_on,
        })),
        closed_dates: [...vars.excursion.closed_dates],
        shifts: vars.excursion.shifts.map((shift) => ({
          id: shift.id,
          name: shift.name,
          departure_time: shift.departure_time,
          active: shift.active,
        })),
        supplier_ids: vars.excursion.supplier_ids ? [...vars.excursion.supplier_ids] : [],
      });
    },
  });

  async function invalidateExcursionsCache(excursionId?: string) {
    await queryClient.invalidateQueries({
      queryKey: scopedQueryKey(membership, "catalog", "excursions"),
    });
    if (excursionId) {
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "excursion-detail", excursionId),
      });
      await queryClient.invalidateQueries({
        queryKey: scopedQueryKey(membership, "catalog", "excursion-history", excursionId),
      });
    }
  }

  const toggle = useCatalogActivationToggle<Excursion>({
    executeToggle: (excursion, nextActive, operationId) =>
      toggleMutation.mutateAsync({ excursion, nextActive, operationId }),
    activeOf: (excursion) => excursion.active,
    onSuccess: (updated) => {
      setNotice(
        updated.active
          ? es.catalog.excursions.notices.activated(updated.name)
          : es.catalog.excursions.notices.deactivated(updated.name),
      );
      if (editorState.mode === "edit" && editorState.excursion.id === updated.id) {
        setEditorState({
          mode: "edit",
          excursion: updated,
          reloadSeq: editorState.reloadSeq + 1,
        });
      }
      void invalidateExcursionsCache(updated.id);
    },
  });

  const rows = excursionsQuery.data?.data ?? [];
  const showSuppliersColumn = rows.some((row) => hasExcursionSupplierVisibility(row));
  const hasActiveFilter = Boolean(search.q.trim()) || search.status !== "all";
  const listStatus = excursionsQuery.isPending
    ? "loading"
    : excursionsQuery.isError
      ? "error"
      : "ready";

  const columns: Array<DataTableColumn<Excursion>> = [
    {
      key: "name",
      header: es.catalog.excursions.columns.name,
      isRowHeader: true,
      render: (row) => (
        <button
          type="button"
          className="link-button"
          onClick={() =>
            unsaved.requestLeaveConfirmation(() => {
              setNotice("");
              setHistoryExcursion(null);
              setEditorState({ mode: "closed" });
              onSearchChange({ ...search, excursion_id: row.id });
            })
          }
        >
          {row.name}
        </button>
      ),
    },
    {
      key: "weekdays",
      header: es.catalog.excursions.columns.weekdays,
      render: (row) => formatWeekdaysCompact(row.weekdays),
    },
    {
      key: "shifts",
      header: es.catalog.excursions.columns.shifts,
      render: (row) => formatActiveShiftsSummary(row.shifts),
    },
    {
      key: "transport",
      header: es.catalog.excursions.columns.transport,
      render: (row) =>
        row.transport_included
          ? es.catalog.excursions.transportIncludedValue
          : es.catalog.excursions.transportSeparateValue,
    },
    {
      key: "restrictions",
      header: es.catalog.excursions.columns.restrictions,
      render: (row) => formatRestrictionsSummary(row),
    },
    ...(showSuppliersColumn
      ? [
          {
            key: "suppliers",
            header: es.catalog.excursions.columns.suppliers,
            render: (row: Excursion) => formatSuppliersSummary(row),
          },
        ]
      : []),
    {
      key: "status",
      header: es.catalog.excursions.columns.status,
      render: (row) => (
        <span className={row.active ? "badge badge-active" : "badge badge-inactive"}>
          {row.active ? es.catalog.excursions.statusActive : es.catalog.excursions.statusInactive}
        </span>
      ),
    },
    {
      key: "actions",
      header: es.catalog.excursions.columns.actions,
      className: "data-cell-actions",
      render: (row) => (
        <div className="catalog-row-actions">
          <Button
            onClick={() =>
              unsaved.requestLeaveConfirmation(() => {
                setNotice("");
                setHistoryExcursion(null);
                setEditorState({ mode: "closed" });
                onSearchChange({ ...search, excursion_id: row.id });
              })
            }
          >
            <Eye aria-hidden="true" />
            {es.catalog.excursions.openDetail}
          </Button>
          {canWrite && (
            <>
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    setNotice("");
                    setHistoryExcursion(null);
                    setEditorState({ mode: "edit", excursion: row, reloadSeq: 0 });
                  })
                }
              >
                <Pencil aria-hidden="true" />
                {es.catalog.actions.edit}
              </Button>
              <Button
                onClick={() =>
                  unsaved.requestLeaveConfirmation(() => {
                    toggle.requestToggle(row);
                  })
                }
              >
                <Power aria-hidden="true" />
                {row.active ? es.catalog.actions.deactivate : es.catalog.actions.activate}
              </Button>
            </>
          )}
          <Button onClick={() => setHistoryExcursion(row)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <>
      {!canWrite && (
        <p className="status" role="status">
          {es.catalog.readOnlyNotice}
        </p>
      )}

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

      {editorState.mode !== "closed" && canWrite ? (
        <ExcursionEditorForm
          key={
            editorState.mode === "create"
              ? `create-${editorState.instanceKey}`
              : `edit-${editorState.excursion.id}-${editorState.reloadSeq}`
          }
          excursionsApi={excursionsApi}
          partiesApi={partiesApi}
          membership={membership}
          csrfToken={csrfToken}
          mode={editorState.mode}
          editingExcursion={editorState.mode === "edit" ? editorState.excursion : null}
          onSaved={(saved, wasCreate) => {
            setEditorState({ mode: "closed" });
            setNotice(
              wasCreate
                ? es.catalog.excursions.notices.created(saved.name)
                : es.catalog.excursions.notices.updated(saved.name),
            );
            void invalidateExcursionsCache(saved.id);
            if (wasCreate) {
              onSearchChange({ ...search, excursion_id: saved.id });
            }
          }}
          onReloadRecord={(fresh) => {
            if (editorState.mode === "edit") {
              setEditorState({
                mode: "edit",
                excursion: fresh,
                reloadSeq: editorState.reloadSeq + 1,
              });
            }
            void invalidateExcursionsCache(fresh.id);
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setEditorState({ mode: "closed" });
            })
          }
        />
      ) : search.excursion_id ? (
        detailQuery.isPending ? (
          <StatePanel kind="loading" title={es.catalog.excursions.detailLoadingTitle} />
        ) : detailQuery.isError || !detailQuery.data ? (
          <StatePanel
            kind="error"
            title={es.catalog.excursions.detailErrorTitle}
            onRetry={() => void detailQuery.refetch()}
            secondaryAction={{
              label: es.catalog.excursions.backToList,
              onClick: () => onSearchChange({ ...search, excursion_id: "" }),
            }}
          />
        ) : (
          <ExcursionDetailView
            excursionsApi={excursionsApi}
            catalogApi={catalogApi}
            partiesApi={partiesApi}
            membership={membership}
            csrfToken={csrfToken}
            excursion={detailQuery.data}
            onBack={() => onSearchChange({ ...search, excursion_id: "" })}
            onEdit={() => {
              setNotice("");
              setEditorState({
                mode: "edit",
                excursion: detailQuery.data,
                reloadSeq: 0,
              });
            }}
            onRequestLeaveConfirmation={(action) => unsaved.requestLeaveConfirmation(action)}
          />
        )
      ) : (
        <>
          <FilterBar
            values={{ q: search.q, status: search.status, page: search.page }}
            searchPlaceholder={es.catalog.excursions.searchPlaceholder}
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
            onClearAll={() => onSearchChange({ ...search, q: "", status: "all", page: 1 })}
          />

          <DataTable
            title={es.catalog.excursions.tableTitle}
            icon={<Compass aria-hidden="true" />}
            caption={es.catalog.excursions.tableCaption}
            columns={columns}
            rows={rows}
            getRowKey={(row) => row.id}
            status={listStatus}
            loadingTitle={es.catalog.excursions.loadingTitle}
            errorTitle={es.catalog.excursions.errorTitle}
            errorDescription={
              excursionsQuery.error instanceof Error ? excursionsQuery.error.message : undefined
            }
            onRetry={() => void excursionsQuery.refetch()}
            emptyTitle={
              hasActiveFilter
                ? es.catalog.excursions.emptyFilteredTitle
                : es.catalog.excursions.emptyTitle
            }
            emptyDescription={
              hasActiveFilter
                ? es.catalog.excursions.emptyFilteredDescription
                : es.catalog.excursions.emptyDescription
            }
            toolbarActions={
              canWrite ? (
                <Button
                  variant="primary"
                  onClick={() =>
                    unsaved.requestLeaveConfirmation(() => {
                      setNotice("");
                      setHistoryExcursion(null);
                      setEditorState({
                        mode: "create",
                        instanceKey: crypto.randomUUID(),
                      });
                    })
                  }
                >
                  <Plus aria-hidden="true" />
                  {es.catalog.actions.createExcursion}
                </Button>
              ) : undefined
            }
            pagination={
              excursionsQuery.data
                ? {
                    page: excursionsQuery.data.page,
                    hasMore: excursionsQuery.data.has_more,
                    onPageChange: (nextPage) => onSearchChange({ ...search, page: nextPage }),
                    disabled: excursionsQuery.isFetching,
                  }
                : undefined
            }
          />

          {historyExcursion && (
            <ExcursionHistoryPanel
              excursionsApi={excursionsApi}
              membership={membership}
              excursionId={historyExcursion.id}
              excursionName={historyExcursion.name}
              onClose={() => setHistoryExcursion(null)}
            />
          )}
        </>
      )}

      <CatalogActivationConfirmDialog
        toggle={toggle}
        title={(record) =>
          record.active
            ? es.catalog.excursions.toggleConfirm.deactivateTitle
            : es.catalog.excursions.toggleConfirm.activateTitle
        }
        description={(record) =>
          record.active
            ? es.catalog.excursions.toggleConfirm.deactivateDescription(record.name)
            : es.catalog.excursions.toggleConfirm.activateDescription(record.name)
        }
        confirmLabel={(record) =>
          record.active ? es.catalog.actions.deactivate : es.catalog.actions.activate
        }
      />

      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </>
  );
}
