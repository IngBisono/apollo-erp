import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Eye,
  RefreshCw,
  StickyNote,
  Truck,
} from "lucide-react";
import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationService, OperationsApi } from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";
import { createDefaultOperationsUrlSearch, type OperationsUrlSearch } from "../../lib/url-filters";
import {
  addCalendarDays,
  isValidCalendarDate,
  todayInSantoDomingo,
} from "../catalog/catalog-format";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { OperationActionDialogHost, type OperationActionRequest } from "./OperationActionDialogs";
import { OperationAttentionBadges } from "./OperationAttentionBadges";
import {
  formatOperationAsOf,
  formatOperationAssignmentSummary,
  formatOperationDateHeading,
  formatOperationExecutionStatus,
  formatOperationModeSummary,
  formatOperationPlanningStatus,
  formatOperationTime,
} from "./operations-helpers";
import { OperationStartFeedbackBanner, useOperationStartCommand } from "./operations-start";

const AUTO_REFRESH_MS = 60_000;

export function OperationsListView({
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
  search: OperationsUrlSearch;
  onSearchChange: (next: OperationsUrlSearch) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const canDispatch = hasCapability(membership, "operations.dispatch");
  const canTransition = hasCapability(membership, "operations.transition");
  const dateInputId = useId();
  const [activeAction, setActiveAction] = useState<OperationActionRequest | null>(null);
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibility = () => {
      setTabVisible(document.visibilityState !== "hidden");
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  const servicesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "operations",
      "list",
      search.date,
      search.planning_status,
      search.execution_status,
      search.mode,
      search.page,
    ),
    queryFn: ({ signal }) =>
      operationsApi.listServices(
        membership,
        {
          date: search.date,
          planning_status: search.planning_status !== "all" ? search.planning_status : undefined,
          execution_status: search.execution_status !== "all" ? search.execution_status : undefined,
          mode: search.mode !== "all" ? search.mode : undefined,
          page: search.page,
        },
        signal,
      ),
  });

  const handleMutationCompleted = useCallback(() => {
    setActiveAction(null);
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
  }, [membership, queryClient]);

  const startController = useOperationStartCommand({
    operationsApi,
    membership,
    csrfToken,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
    },
  });

  const isToday = search.date === todayInSantoDomingo();
  const autoRefreshEnabled =
    isToday && tabVisible && activeAction === null && !startController.uncertain;

  const refetchRef = useRef(servicesQuery.refetch);
  refetchRef.current = servicesQuery.refetch;
  const fetchingRef = useRef(servicesQuery.isFetching);
  fetchingRef.current = servicesQuery.isFetching;

  useEffect(() => {
    if (!autoRefreshEnabled) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "hidden" && !fetchingRef.current) {
        void refetchRef.current();
      }
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefreshEnabled]);

  const extraSelects = useMemo<readonly FilterSelectConfig[]>(
    () => [
      {
        key: "execution_status",
        label: es.operations.filters.executionStatus,
        value: search.execution_status,
        options: [
          { value: "all", label: es.operations.filters.allExecution },
          { value: "pending", label: es.operations.executionStatuses.pending },
          { value: "in_progress", label: es.operations.executionStatuses.in_progress },
          { value: "completed", label: es.operations.executionStatuses.completed },
        ],
        onChange: (execution_status) =>
          onSearchChange({
            ...search,
            execution_status: execution_status as OperationsUrlSearch["execution_status"],
            page: 1,
          }),
      },
      {
        key: "mode",
        label: es.operations.filters.mode,
        value: search.mode,
        options: [
          { value: "all", label: es.operations.filters.allModes },
          { value: "private", label: formatOperationModeSummary("private") },
          { value: "shared", label: formatOperationModeSummary("shared") },
        ],
        onChange: (mode) =>
          onSearchChange({
            ...search,
            mode: mode as OperationsUrlSearch["mode"],
            page: 1,
          }),
      },
    ],
    [onSearchChange, search],
  );

  const columns = useMemo<readonly DataTableColumn<OperationService>[]>(
    () => [
      {
        key: "time",
        header: es.operations.columns.time,
        isRowHeader: true,
        render: (row) => <strong>{formatOperationTime(row.scheduled_at)}</strong>,
      },
      {
        key: "attention",
        header: es.operations.columns.attention,
        render: (row) => <OperationAttentionBadges attention={row.attention} />,
      },
      {
        key: "code",
        header: es.operations.columns.code,
        render: (row) => {
          const hasNotes = Boolean(row.internal_notes || row.public_notes);
          return (
            <div className="place-name-cell">
              <span>{row.code}</span>
              {hasNotes && (
                <span className="badge">
                  <StickyNote aria-hidden="true" />
                  <span>{es.operations.notesBadge}</span>
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "holder",
        header: es.operations.columns.holder,
        render: (row) => row.holder_name,
      },
      {
        key: "passengers",
        header: es.operations.columns.passengers,
        render: (row) => formatPassengersCompact(row.adults, row.children, row.infants),
      },
      {
        key: "flight",
        header: es.operations.columns.flight,
        render: (row) => row.flight ?? "—",
      },
      {
        key: "route",
        header: es.operations.columns.route,
        render: (row) => (
          <span>
            {row.origin_name ?? es.reservations.unavailableLabel} →{" "}
            {row.destination_name ?? es.reservations.unavailableLabel}
          </span>
        ),
      },
      {
        key: "mode",
        header: es.operations.columns.mode,
        render: (row) => formatOperationModeSummary(row.mode),
      },
      {
        key: "assignment",
        header: es.operations.columns.assignment,
        render: (row) => formatOperationAssignmentSummary(row.assignment),
      },
      {
        key: "status",
        header: es.operations.columns.status,
        render: (row) => (
          <div className="place-name-cell">
            <span>
              {formatOperationPlanningStatus(row.planning_status)} ·{" "}
              {formatOperationExecutionStatus(row.execution_status)}
            </span>
            {row.route_changed && (
              <span className="badge badge-attention-warn">
                <AlertTriangle aria-hidden="true" />
                <span>{es.operations.routeChangedBadge}</span>
              </span>
            )}
          </div>
        ),
      },
      {
        key: "actions",
        header: es.operations.columns.actions,
        align: "right",
        render: (row) => {
          const canStartNow =
            row.execution_status === "pending" &&
            row.planning_status === "assigned" &&
            !row.route_changed;
          const startBlockedReason = row.route_changed
            ? es.operations.startBlockedRouteChanged
            : row.planning_status !== "assigned"
              ? es.operations.startBlockedUnassigned
              : null;
          const blockedId = `start-blocked-${row.id}`;
          const isThisStarting = startController.startingServiceId === row.id;

          return (
            <div className="operation-row-actions">
              <div className="catalog-row-actions">
                <Link
                  to="/app/operaciones/$serviceId"
                  params={{ serviceId: row.id }}
                  className="button-link"
                >
                  <Eye aria-hidden="true" />
                  <span>{es.operations.actions.detail}</span>
                </Link>

                {canDispatch && row.route_changed && (
                  <Button
                    onClick={() => setActiveAction({ kind: "route_review", serviceId: row.id })}
                  >
                    {es.operations.actions.reviewChange}
                  </Button>
                )}

                {canDispatch && row.execution_status !== "completed" && (
                  <Button onClick={() => setActiveAction({ kind: "assign", serviceId: row.id })}>
                    {row.planning_status === "assigned"
                      ? es.operations.actions.changeAssignment
                      : es.operations.actions.assign}
                  </Button>
                )}

                {canDispatch &&
                  row.execution_status === "pending" &&
                  row.planning_status === "assigned" && (
                    <Button
                      onClick={() => setActiveAction({ kind: "unassign", serviceId: row.id })}
                    >
                      {es.operations.actions.unassign}
                    </Button>
                  )}

                {canTransition && row.execution_status === "pending" && (
                  <Button
                    variant={canStartNow ? "primary" : "default"}
                    disabled={!canStartNow || startController.pending}
                    pending={isThisStarting}
                    pendingLabel={es.operations.actions.starting}
                    aria-describedby={startBlockedReason ? blockedId : undefined}
                    onClick={() => void startController.startService(row)}
                  >
                    {es.operations.actions.start}
                  </Button>
                )}

                {canTransition && row.execution_status === "in_progress" && (
                  <>
                    <Button
                      variant="primary"
                      onClick={() => setActiveAction({ kind: "complete", serviceId: row.id })}
                    >
                      {es.operations.actions.complete}
                    </Button>
                    <Button
                      onClick={() =>
                        setActiveAction({ kind: "return_to_pending", serviceId: row.id })
                      }
                    >
                      {es.operations.actions.returnToPending}
                    </Button>
                  </>
                )}

                {canTransition && row.execution_status === "completed" && (
                  <Button onClick={() => setActiveAction({ kind: "reopen", serviceId: row.id })}>
                    {es.operations.actions.reopen}
                  </Button>
                )}
              </div>
              {canTransition && row.execution_status === "pending" && startBlockedReason && (
                <p id={blockedId} className="help operation-start-hint">
                  {startBlockedReason}
                </p>
              )}
            </div>
          );
        },
      },
    ],
    [canDispatch, canTransition, startController],
  );

  const hasLoadedData = Boolean(servicesQuery.data);
  const rows = servicesQuery.data?.data ?? [];
  const tableStatus =
    servicesQuery.isPending && !hasLoadedData
      ? "loading"
      : servicesQuery.isError && !hasLoadedData
        ? "error"
        : "ready";
  const isStaleError = Boolean(servicesQuery.isError && hasLoadedData);
  const isDefaultToday = search.date === todayInSantoDomingo();

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.operations.title}
          </h1>
          <p className="muted">{es.operations.subtitle}</p>
        </div>
        <div className="actions operations-refresh-bar">
          <span className="help" role="status" aria-live="polite">
            {servicesQuery.data
              ? formatOperationAsOf(servicesQuery.data.as_of)
              : es.operations.refresh.loadingTimestamp}
          </span>
          <Button pending={servicesQuery.isFetching} onClick={() => void servicesQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {es.operations.refresh.button}
          </Button>
        </div>
      </div>

      <section className="operations-date-bar" aria-label={es.operations.filters.dateNavLabel}>
        <div className="actions">
          <Button
            onClick={() =>
              onSearchChange({
                ...search,
                date: addCalendarDays(search.date, -1),
                page: 1,
              })
            }
          >
            <ChevronLeft aria-hidden="true" />
            {es.operations.filters.previousDay}
          </Button>
          <Button
            variant={isDefaultToday ? "primary" : "default"}
            onClick={() =>
              onSearchChange({
                ...search,
                date: todayInSantoDomingo(),
                page: 1,
              })
            }
          >
            {es.operations.filters.today}
          </Button>
          <Button
            onClick={() =>
              onSearchChange({
                ...search,
                date: addCalendarDays(search.date, 1),
                page: 1,
              })
            }
          >
            {es.operations.filters.nextDay}
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
        <div className="filter-field filter-date">
          <label htmlFor={dateInputId}>{es.operations.filters.dateLabel}</label>
          <Input
            id={dateInputId}
            type="date"
            value={search.date}
            onChange={(event) => {
              const nextDate = event.target.value;
              if (isValidCalendarDate(nextDate)) {
                onSearchChange({ ...search, date: nextDate, page: 1 });
              }
            }}
          />
        </div>
      </section>

      <FilterBar
        hideSearch
        values={{
          q: "",
          status: search.planning_status,
          page: search.page,
        }}
        statusLabel={es.operations.filters.planningStatus}
        statusOptions={[
          { value: "all", label: es.operations.filters.allPlanning },
          { value: "unassigned", label: es.operations.planningStatuses.unassigned },
          { value: "assigned", label: es.operations.planningStatuses.assigned },
        ]}
        extraSelects={extraSelects}
        extraActiveCount={isDefaultToday ? 0 : 1}
        onChange={(next) =>
          onSearchChange({
            ...search,
            planning_status: next.status as OperationsUrlSearch["planning_status"],
            page: 1,
          })
        }
        onClearAll={() => onSearchChange(createDefaultOperationsUrlSearch())}
      />

      {isStaleError && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.operations.refresh.staleTitle}</p>
              <p>
                {es.operations.refresh.staleDescription}{" "}
                {servicesQuery.error?.message ? `(${servicesQuery.error.message})` : ""}
              </p>
            </div>
          </div>
          <div className="actions">
            <Button pending={servicesQuery.isFetching} onClick={() => void servicesQuery.refetch()}>
              <RefreshCw aria-hidden="true" />
              {es.catalog.actions.retry}
            </Button>
          </div>
        </div>
      )}

      <OperationStartFeedbackBanner controller={startController} />

      <div className="operations-board-table">
        <DataTable
          title={es.operations.table.title(formatOperationDateHeading(search.date))}
          icon={<Truck aria-hidden="true" />}
          caption={es.operations.table.caption}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          status={tableStatus}
          loadingTitle={es.operations.table.loadingTitle}
          emptyTitle={es.operations.table.emptyTitle}
          emptyDescription={es.operations.table.emptyDescription}
          errorTitle={es.operations.errors.loadListFailed}
          errorDescription={servicesQuery.isError ? servicesQuery.error.message : undefined}
          onRetry={() => void servicesQuery.refetch()}
          pagination={
            servicesQuery.data
              ? {
                  page: servicesQuery.data.page,
                  hasMore: servicesQuery.data.has_more,
                  onPageChange: (page) => onSearchChange({ ...search, page }),
                  disabled: servicesQuery.isFetching,
                }
              : undefined
          }
        />
      </div>

      <OperationActionDialogHost
        action={activeAction}
        onClose={() => setActiveAction(null)}
        onCompleted={handleMutationCompleted}
        onSwitchAction={setActiveAction}
        operationsApi={operationsApi}
        membership={membership}
        csrfToken={csrfToken}
      />
    </div>
  );
}
