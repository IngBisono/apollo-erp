import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Eye, Plus, RefreshCw } from "lucide-react";
import { type RefObject, useMemo } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationsApi, OperationUnplannedService } from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { es } from "../../i18n/es";
import { REGULARIZATION_STATUSES, type UnplannedUrlSearch } from "../../lib/url-filters";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { OperationsViewNav } from "./OperationsViewNav";
import {
  formatOperationAsOf,
  formatOperationDateTime,
  formatOperationExecutionStatus,
} from "./operations-helpers";
import { formatOperationOrigin } from "./unplanned-helpers";

const copy = es.operations.unplanned;

const columns: readonly DataTableColumn<OperationUnplannedService>[] = [
  {
    key: "scheduled",
    header: copy.list.scheduledColumn,
    isRowHeader: true,
    render: (row) => (
      <div className="place-name-cell">
        <strong>{formatOperationDateTime(row.unplanned.declared.scheduled_at)}</strong>
        <span className="badge">{formatOperationOrigin(row)}</span>
      </div>
    ),
  },
  {
    key: "status",
    header: copy.statusLabel,
    render: (row) => copy.statuses[row.unplanned.regularization.status],
  },
  {
    key: "declared",
    header: copy.list.declaredColumn,
    render: ({ unplanned: { declared } }) => (
      <div className="place-name-cell">
        <strong>{declared.lead_name}</strong>
        <span>
          {declared.origin_name ?? es.reservations.unavailableLabel} →{" "}
          {declared.destination_name ?? es.reservations.unavailableLabel}
        </span>
        <span className="help">
          {formatPassengersCompact(declared.adults, declared.children, declared.infants)}
        </span>
      </div>
    ),
  },
  {
    key: "reservation",
    header: copy.list.reservationColumn,
    render: (row) =>
      row.code ? (
        <div className="place-name-cell">
          <span className="reservation-code">{row.code}</span>
          <span>{row.holder_name}</span>
        </div>
      ) : (
        es.operations.noReservation
      ),
  },
  {
    key: "execution",
    header: es.operations.detail.executionLabel,
    render: (row) =>
      row.closed ? es.operations.retired : formatOperationExecutionStatus(row.execution_status),
  },
  {
    key: "actions",
    header: es.operations.columns.actions,
    align: "right",
    render: (row) => (
      <div className="catalog-row-actions">
        <Link
          to="/app/operaciones/$serviceId"
          params={{ serviceId: row.id }}
          className="button-link"
        >
          <Eye aria-hidden="true" />
          <span>{es.operations.actions.detail}</span>
        </Link>
      </div>
    ),
  },
];

export function UnplannedListView({
  operationsApi,
  membership,
  search,
  onSearchChange,
  headingRef,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  search: UnplannedUrlSearch;
  onSearchChange: (next: UnplannedUrlSearch) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const { regularization_status: status, page } = search;
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "unplanned", status, page),
    queryFn: ({ signal }) =>
      operationsApi.listUnplannedServices(
        membership,
        { regularization_status: status === "all" ? undefined : status, page },
        signal,
      ),
  });
  const statusOptions = useMemo(
    () => [
      { value: "all", label: copy.list.allOption },
      ...REGULARIZATION_STATUSES.map((value) => ({ value, label: copy.statuses[value] })),
    ],
    [],
  );

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {copy.list.title}
          </h1>
          <p className="muted">{copy.list.subtitle}</p>
        </div>
        <div className="actions operations-refresh-bar">
          <span className="help" role="status" aria-live="polite">
            {query.data
              ? formatOperationAsOf(query.data.as_of)
              : es.operations.refresh.loadingTimestamp}
          </span>
          <Button pending={query.isFetching} onClick={() => void query.refetch()}>
            <RefreshCw aria-hidden="true" />
            {es.operations.refresh.button}
          </Button>
          <Link to="/app/operaciones" className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.operations.actions.backToBoard}
          </Link>
          {hasCapability(membership, "operations.dispatch") && (
            <Link to="/app/operaciones/registrar" className="button-link">
              <Plus aria-hidden="true" />
              {copy.registerAction}
            </Link>
          )}
        </div>
      </div>

      <OperationsViewNav current="unplanned" />

      <FilterBar
        hideSearch
        values={{ q: "", status, page }}
        statusLabel={copy.statusLabel}
        statusOptions={statusOptions}
        onChange={(next) =>
          onSearchChange({
            regularization_status: next.status as UnplannedUrlSearch["regularization_status"],
            page: 1,
          })
        }
        onClearAll={() => onSearchChange({ regularization_status: "all", page: 1 })}
      />

      {status === "all" && <p className="status lab-notice">{copy.list.orderNotice}</p>}

      {query.isError && query.data && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{copy.errors.loadListFailed}</p>
              <p>{es.operations.refresh.staleDescription}</p>
            </div>
          </div>
        </div>
      )}

      <div className="operations-board-table">
        <DataTable
          title={copy.list.tableTitle}
          icon={<AlertTriangle aria-hidden="true" />}
          caption={copy.list.caption}
          columns={columns}
          rows={query.data?.data ?? []}
          getRowKey={(row) => row.id}
          status={query.data ? "ready" : query.isError ? "error" : "loading"}
          loadingTitle={copy.list.loadingTitle}
          emptyTitle={copy.list.emptyTitles[status]}
          emptyDescription={copy.list.emptyDescription}
          errorTitle={copy.errors.loadListFailed}
          errorDescription={query.error?.message}
          onRetry={() => void query.refetch()}
          pagination={
            query.data
              ? {
                  page: query.data.page,
                  hasMore: query.data.has_more,
                  onPageChange: (next) => onSearchChange({ ...search, page: next }),
                  disabled: query.isFetching,
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
