import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArchiveX,
  Bus,
  ChevronLeft,
  ChevronRight,
  Eye,
  Plus,
  RefreshCw,
  StickyNote,
  TreePalm,
  Truck,
} from "lucide-react";
import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationDayPage, OperationService, OperationsApi } from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { Input } from "../../components/Input";
import { Spinner } from "../../components/Spinner";
import { es } from "../../i18n/es";
import {
  createDefaultOperationsUrlSearch,
  type OperationsUrlSearch,
  parseOperationAssignee,
} from "../../lib/url-filters";
import {
  addCalendarDays,
  isValidCalendarDate,
  todayInSantoDomingo,
} from "../catalog/catalog-format";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { OperationActionDialogHost, type OperationActionRequest } from "./OperationActionDialogs";
import { OperationAssigneeFilter } from "./OperationAssigneeFilter";
import { OperationAttentionBadges } from "./OperationAttentionBadges";
import { OperationsIndicators } from "./OperationsIndicators";
import { OperationsViewNav } from "./OperationsViewNav";
import {
  formatOperationAsOf,
  formatOperationAssignmentSummary,
  formatOperationDateHeading,
  formatOperationExecutionStatus,
  formatOperationIndicatorLabel,
  formatOperationModeSummary,
  formatOperationServiceCode,
  formatOperationTime,
  formatOperationWithdrawal,
} from "./operations-helpers";
import { OperationStartFeedbackBanner, useOperationStartCommand } from "./operations-start";
import { UnplannedTags } from "./UnplannedTags";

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
  const [openedToday, setOpenedToday] = useState(() => todayInSantoDomingo());
  const [currentToday, setCurrentToday] = useState(() => todayInSantoDomingo());
  const [tabVisible, setTabVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState !== "hidden",
  );

  const effectiveMode = search.type === "excursion" ? "all" : search.mode;

  // The figures and the people of the day depend only on this part of the key.
  const scopeKey = scopedQueryKey(
    membership,
    "operations",
    "list",
    search.date,
    search.type,
    search.planning_status,
    search.execution_status,
    effectiveMode,
    search.assignee,
    search.closed,
  );
  const scope = JSON.stringify(scopeKey);

  const servicesQuery = useQuery<OperationDayPage>({
    queryKey: [...scopeKey, search.indicator, search.sort, search.page],
    // Another indicator, order or page keeps the figures on screen while its rows load.
    placeholderData: (previous, previousQuery) =>
      JSON.stringify(previousQuery?.queryKey.slice(0, scopeKey.length)) === scope
        ? previous
        : undefined,
    queryFn: ({ signal }) =>
      operationsApi.listServices(
        membership,
        {
          date: search.date,
          type: search.type !== "all" ? search.type : undefined,
          planning_status: search.planning_status !== "all" ? search.planning_status : undefined,
          execution_status: search.execution_status !== "all" ? search.execution_status : undefined,
          mode: effectiveMode !== "all" ? effectiveMode : undefined,
          assignee: parseOperationAssignee(search.assignee),
          indicator: search.indicator !== "all" ? search.indicator : undefined,
          sort: search.sort,
          closed: search.closed,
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

  const yesterdayDate = addCalendarDays(currentToday, -1);
  const isTodayOrYesterday = search.date === currentToday || search.date === yesterdayDate;
  const autoRefreshEnabled =
    isTodayOrYesterday && tabVisible && activeAction === null && !startController.uncertain;

  const refetchRef = useRef(servicesQuery.refetch);
  refetchRef.current = servicesQuery.refetch;
  const fetchingRef = useRef(servicesQuery.isFetching);
  fetchingRef.current = servicesQuery.isFetching;
  const lastUpdatedAtRef = useRef<number>(servicesQuery.dataUpdatedAt || Date.now());
  if (servicesQuery.dataUpdatedAt > 0) {
    lastUpdatedAtRef.current = servicesQuery.dataUpdatedAt;
  }
  const searchDateRef = useRef(search.date);
  searchDateRef.current = search.date;
  const activeActionRef = useRef(activeAction);
  activeActionRef.current = activeAction;
  const startUncertainRef = useRef(startController.uncertain);
  startUncertainRef.current = startController.uncertain;

  useEffect(() => {
    if (typeof document === "undefined") return;
    const handleVisibility = () => {
      const visible = document.visibilityState !== "hidden";
      setTabVisible(visible);
      const nowToday = todayInSantoDomingo();
      setCurrentToday((prev) => (prev === nowToday ? prev : nowToday));
      const nowYesterday = addCalendarDays(nowToday, -1);
      const dateAllowed =
        searchDateRef.current === nowToday || searchDateRef.current === nowYesterday;
      if (
        visible &&
        dateAllowed &&
        activeActionRef.current === null &&
        !startUncertainRef.current &&
        !fetchingRef.current &&
        Date.now() - lastUpdatedAtRef.current >= AUTO_REFRESH_MS
      ) {
        void refetchRef.current();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, []);

  useEffect(() => {
    if (!autoRefreshEnabled) return;
    const timer = window.setInterval(() => {
      const nowToday = todayInSantoDomingo();
      setCurrentToday((prev) => (prev === nowToday ? prev : nowToday));
      if (document.visibilityState !== "hidden" && !fetchingRef.current) {
        void refetchRef.current();
      }
    }, AUTO_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [autoRefreshEnabled]);

  const extraSelects = useMemo<readonly FilterSelectConfig[]>(
    () => [
      {
        key: "type",
        label: es.operations.filters.type,
        value: search.type,
        options: [
          { value: "all", label: es.operations.filters.typeOptions.all },
          { value: "transfer", label: es.operations.filters.typeOptions.transfer },
          { value: "excursion", label: es.operations.filters.typeOptions.excursion },
        ],
        onChange: (nextType) => {
          const type = nextType as OperationsUrlSearch["type"];
          onSearchChange({
            ...search,
            type,
            mode: type === "excursion" ? "all" : search.mode,
            page: 1,
          });
        },
      },
      {
        key: "execution_status",
        label: es.operations.filters.executionStatus,
        value: search.execution_status,
        options: [
          { value: "all", label: es.operations.filters.allExecution },
          { value: "pending", label: es.operations.executionStatuses.pending },
          { value: "in_progress", label: es.operations.executionStatuses.in_progress },
          { value: "completed", label: es.operations.executionStatuses.completed },
          { value: "no_show", label: es.operations.executionStatuses.no_show },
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
        value: effectiveMode,
        disabled: search.type === "excursion",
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
    [effectiveMode, onSearchChange, search],
  );

  const columns = useMemo<readonly DataTableColumn<OperationService>[]>(
    () => [
      {
        key: "time",
        header: es.operations.columns.timeCompact,
        isRowHeader: true,
        render: (row) => (
          <div className="place-name-cell">
            <strong>{formatOperationTime(row.scheduled_at)}</strong>
            <span className="badge">
              {row.type === "transfer" ? (
                <>
                  <Bus aria-hidden="true" />
                  <span>{es.operations.types.transfer}</span>
                </>
              ) : (
                <>
                  <TreePalm aria-hidden="true" />
                  <span>{es.operations.types.excursion}</span>
                </>
              )}
            </span>
          </div>
        ),
      },
      {
        key: "attention",
        header: es.operations.columns.attention,
        render: (row) => (
          <div className="place-name-cell">
            <OperationAttentionBadges attention={row.attention} />
            {row.attention.includes("resource_conflict") && (
              <span className="help">{es.operations.attention.resource_conflict_help}</span>
            )}
          </div>
        ),
      },
      {
        key: "reservation",
        header: es.operations.columns.reservation,
        render: (row) => {
          const hasNotes = Boolean(row.internal_notes || row.public_notes);
          return (
            <div className="place-name-cell">
              <span className="reservation-code">{formatOperationServiceCode(row)}</span>
              {hasNotes && (
                <span className="badge">
                  <StickyNote aria-hidden="true" />
                  <span>{es.operations.notesBadge}</span>
                </span>
              )}
              <UnplannedTags service={row} />
              {row.holder_name && <span>{row.holder_name}</span>}
              {row.type === "transfer" && row.lead_name && row.lead_name !== row.holder_name && (
                <span className="help">
                  {es.reservations.routes.lead} · {row.lead_name}
                </span>
              )}
              <span className="help">
                {formatPassengersCompact(row.adults, row.children, row.infants)}
              </span>
            </div>
          );
        },
      },
      {
        key: "service",
        header: es.operations.columns.service,
        render: (row) => {
          if (row.type === "transfer") {
            return (
              <div className="place-name-cell">
                <strong>
                  {row.origin_name ?? es.reservations.unavailableLabel} →{" "}
                  {row.destination_name ?? es.reservations.unavailableLabel}
                </strong>
                <span>
                  {es.reservations.routes.kinds[row.kind]} · {formatOperationModeSummary(row.mode)}
                </span>
                {row.flight && (
                  <span className="help">
                    {es.operations.columns.flight}: {row.flight}
                  </span>
                )}
              </div>
            );
          }

          const pickupParts = [
            row.pickup.lodging_name,
            row.pickup.time,
            row.pickup.location,
          ].filter(Boolean);
          return (
            <div className="place-name-cell">
              <strong>{row.excursion_name}</strong>
              <span>
                {es.operations.excursion.shiftLabel}: {row.shift_name} ({row.shift_time})
              </span>
              {row.pickup.pending ? (
                <>
                  <span className="badge badge-attention-warn">
                    <AlertTriangle aria-hidden="true" />
                    <span>{es.operations.excursion.pickupPendingCompact}</span>
                  </span>
                  {pickupParts.length > 0 && (
                    <span className="help">{pickupParts.join(" · ")}</span>
                  )}
                </>
              ) : (
                <span>
                  {es.operations.excursion.pickupLabel}:{" "}
                  {pickupParts.length > 0
                    ? pickupParts.join(" · ")
                    : es.operations.detail.emptyValue}
                </span>
              )}
            </div>
          );
        },
      },
      {
        key: "assignment",
        header: search.closed
          ? search.type === "excursion"
            ? es.operations.withdrawn.supplierLabel
            : es.operations.withdrawn.assignmentLabel
          : search.type === "excursion"
            ? es.operations.assignment.supplierLabel
            : search.type === "all"
              ? es.operations.columns.assignmentOrSupplier
              : es.operations.columns.assignment,
        render: (row) =>
          row.assignment
            ? formatOperationAssignmentSummary(row.assignment)
            : es.operations.assignment.emptyLabel,
      },
      {
        key: "status",
        header: search.closed ? es.operations.withdrawn.causeLabel : es.operations.columns.status,
        render: (row) =>
          row.closed ? (
            <span className="badge">{formatOperationWithdrawal(row.closed_cause)}</span>
          ) : row.execution_status === "no_show" ? (
            <span className="badge badge-attention-warn">
              {formatOperationExecutionStatus(row.execution_status)}
            </span>
          ) : (
            formatOperationExecutionStatus(row.execution_status)
          ),
      },
      {
        key: "actions",
        header: es.operations.columns.actions,
        align: "right",
        render: (row) => {
          const nextActionKind = row.closed
            ? null
            : row.route_changed
              ? canDispatch
                ? ("route_review" as const)
                : null
              : row.planning_status === "unassigned" && row.execution_status !== "completed"
                ? canDispatch
                  ? ("assign" as const)
                  : null
                : row.planning_status === "assigned" && row.execution_status === "pending"
                  ? canTransition
                    ? ("start" as const)
                    : null
                  : row.execution_status === "in_progress"
                    ? canTransition
                      ? ("complete" as const)
                      : null
                    : null;

          const isThisStarting = startController.startingServiceId === row.id;

          return (
            <div className="catalog-row-actions">
              <Link
                to="/app/operaciones/$serviceId"
                params={{ serviceId: row.id }}
                className="button-link"
              >
                <Eye aria-hidden="true" />
                <span>{es.operations.actions.detail}</span>
              </Link>

              {nextActionKind === "route_review" && (
                <Button
                  onClick={() => setActiveAction({ kind: "route_review", serviceId: row.id })}
                >
                  {es.operations.actions.reviewChange}
                </Button>
              )}

              {nextActionKind === "assign" && (
                <Button onClick={() => setActiveAction({ kind: "assign", serviceId: row.id })}>
                  {row.type === "excursion"
                    ? es.operations.actions.assignSupplier
                    : es.operations.actions.assign}
                </Button>
              )}

              {nextActionKind === "start" && (
                <Button
                  variant="primary"
                  disabled={startController.pending}
                  pending={isThisStarting}
                  pendingLabel={es.operations.actions.starting}
                  onClick={() => void startController.startService(row)}
                >
                  {es.operations.actions.start}
                </Button>
              )}

              {nextActionKind === "complete" && (
                <Button
                  variant="primary"
                  onClick={() => setActiveAction({ kind: "complete", serviceId: row.id })}
                >
                  {es.operations.actions.complete}
                </Button>
              )}
            </div>
          );
        },
      },
    ],
    [canDispatch, canTransition, search.closed, search.type, startController],
  );
  // Withdrawn services never raise attention flags.
  const visibleColumns = search.closed
    ? columns.filter((column) => column.key !== "attention")
    : columns;

  const hasLoadedData = Boolean(servicesQuery.data) && !servicesQuery.isPlaceholderData;
  const rows = hasLoadedData ? (servicesQuery.data?.data ?? []) : [];
  const tableStatus =
    servicesQuery.isError && !hasLoadedData ? "error" : hasLoadedData ? "ready" : "loading";
  const isStaleError = Boolean(servicesQuery.isError && hasLoadedData);
  const isDefaultToday = search.date === currentToday;
  const dayChangedNotice = currentToday !== openedToday && search.date === openedToday;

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
          {/* Not a live region: the indicators announce an update only when a figure changes. */}
          <span className="help">
            {servicesQuery.data
              ? formatOperationAsOf(servicesQuery.data.as_of)
              : es.operations.refresh.loadingTimestamp}
          </span>
          {/* Never disabled: the automatic update must not take the focus away from it. */}
          <Button
            aria-busy={servicesQuery.isFetching}
            onClick={() => void servicesQuery.refetch({ cancelRefetch: false })}
          >
            {servicesQuery.isFetching ? <Spinner decorative /> : <RefreshCw aria-hidden="true" />}
            {es.operations.refresh.button}
          </Button>
          <Link to="/app/operaciones/sin-regularizar" className="button-link">
            <AlertTriangle aria-hidden="true" />
            {es.operations.unplanned.trayAction}
          </Link>
          {canDispatch && (
            <Link to="/app/operaciones/registrar" className="button-link">
              <Plus aria-hidden="true" />
              {es.operations.unplanned.registerAction}
            </Link>
          )}
        </div>
      </div>

      <OperationsViewNav current="board" membership={membership} />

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
            onClick={() => {
              const nowToday = todayInSantoDomingo();
              setCurrentToday(nowToday);
              setOpenedToday(nowToday);
              onSearchChange({
                ...search,
                date: nowToday,
                page: 1,
              });
            }}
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
          <Button
            onClick={() =>
              onSearchChange({
                ...search,
                closed: !search.closed,
                indicator: "all",
                sort: "time",
                page: 1,
              })
            }
          >
            {search.closed ? <Truck aria-hidden="true" /> : <ArchiveX aria-hidden="true" />}
            {search.closed ? es.operations.withdrawn.showActive : es.operations.withdrawn.show}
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

      {!search.closed && (
        <OperationsIndicators
          indicators={servicesQuery.data?.indicators ?? undefined}
          scope={scope}
          selected={search.indicator}
          sort={search.sort}
          onSelect={(indicator) => onSearchChange({ ...search, indicator, page: 1 })}
          onSort={(sort) => onSearchChange({ ...search, sort, page: 1 })}
        />
      )}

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
        extraFields={
          <OperationAssigneeFilter
            value={search.assignee}
            assignees={servicesQuery.data?.assignees}
            onChange={(assignee) => onSearchChange({ ...search, assignee, page: 1 })}
          />
        }
        extraActiveCount={
          (isDefaultToday ? 0 : 1) +
          (search.closed ? 1 : 0) +
          (search.indicator !== "all" ? 1 : 0) +
          (search.assignee !== "all" ? 1 : 0)
        }
        onChange={(next) =>
          onSearchChange({
            ...search,
            planning_status: next.status as OperationsUrlSearch["planning_status"],
            page: 1,
          })
        }
        onClearAll={() => {
          const nowToday = todayInSantoDomingo();
          setCurrentToday(nowToday);
          setOpenedToday(nowToday);
          onSearchChange({ ...createDefaultOperationsUrlSearch(), sort: search.sort });
        }}
      />

      {search.type === "all" && effectiveMode !== "all" && (
        <p className="status lab-notice" role="status">
          {es.operations.filters.modeTransfersOnlyNotice}
        </p>
      )}

      {search.closed && (
        <p className="status lab-notice" role="status">
          {es.operations.withdrawn.notice}
        </p>
      )}

      {dayChangedNotice && (
        <div className="status lab-notice" role="status">
          <p className="state-title">
            {es.operations.refresh.dayChangedTitle(formatOperationDateHeading(currentToday))}
          </p>
          <p>{es.operations.refresh.dayChangedDescription}</p>
          <div className="actions">
            <Button
              variant="primary"
              onClick={() => {
                setOpenedToday(currentToday);
                onSearchChange({ ...search, date: currentToday, page: 1 });
              }}
            >
              {es.operations.refresh.viewToday}
            </Button>
          </div>
        </div>
      )}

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
          title={(search.closed
            ? es.operations.withdrawn.tableTitle
            : es.operations.table.titles[search.type])(formatOperationDateHeading(search.date))}
          icon={<Truck aria-hidden="true" />}
          caption={
            search.closed
              ? es.operations.withdrawn.caption
              : search.sort === "priority"
                ? es.operations.sort.priorityCaption
                : es.operations.table.captions[search.type]
          }
          columns={visibleColumns}
          rows={rows}
          getRowKey={(row) => row.id}
          status={tableStatus}
          loadingTitle={es.operations.table.loadingTitle}
          emptyTitle={
            search.closed
              ? es.operations.withdrawn.emptyTitle
              : search.indicator !== "all"
                ? es.operations.indicators.emptyTitle(
                    formatOperationIndicatorLabel(search.indicator),
                  )
                : es.operations.table.emptyTitles[search.type]
          }
          emptyDescription={
            search.closed
              ? es.operations.withdrawn.emptyDescriptions[search.type]
              : search.indicator !== "all"
                ? es.operations.indicators.emptyDescription
                : es.operations.table.emptyDescriptions[search.type]
          }
          errorTitle={es.operations.errors.loadListFailed}
          errorDescription={servicesQuery.isError ? servicesQuery.error.message : undefined}
          onRetry={() => void servicesQuery.refetch()}
          pagination={
            servicesQuery.data && hasLoadedData
              ? {
                  page: servicesQuery.data.page,
                  hasMore: servicesQuery.data.has_more,
                  onPageChange: (page) => onSearchChange({ ...search, page }),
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
