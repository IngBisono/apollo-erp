import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { History } from "lucide-react";
import { useMemo, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationRegularizationEvent, OperationsApi } from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { formatRegularizationEventLines } from "./unplanned-helpers";

const copy = es.operations.unplanned.history;

export function useRegularizationEvents(
  operationsApi: OperationsApi,
  membership: Membership,
  serviceId: string,
  page: number,
) {
  return useQuery({
    queryKey: scopedQueryKey(membership, "operations", "regularization-events", serviceId, page),
    queryFn: ({ signal }) =>
      operationsApi.getRegularizationEvents(membership, serviceId, page, signal),
  });
}

export function RegularizationHistoryPanel({
  operationsApi,
  membership,
  serviceId,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  serviceId: string;
}) {
  const [page, setPage] = useState(1);
  const canViewReservations = hasCapability(membership, "reservations.view");
  const query = useRegularizationEvents(operationsApi, membership, serviceId, page);

  const columns = useMemo<readonly DataTableColumn<OperationRegularizationEvent>[]>(
    () => [
      {
        key: "when",
        header: es.catalog.history.columns.when,
        isRowHeader: true,
        render: (entry) => formatCatalogInstant(entry.occurred_at),
      },
      {
        key: "who",
        header: es.catalog.history.columns.who,
        render: (entry) => formatCatalogActorLabel(entry.actor_user_id, entry.actor_name),
      },
      {
        key: "what",
        header: es.catalog.history.columns.what,
        render: (entry) => (
          <ul className="catalog-change-list">
            {formatRegularizationEventLines(entry).map((line) => (
              <li key={line}>{line}</li>
            ))}
            {canViewReservations && entry.after.reservation_id && (
              <li>
                <Link
                  to="/app/reservaciones/$reservationId"
                  params={{ reservationId: entry.after.reservation_id }}
                >
                  {es.operations.actions.viewReservation}
                </Link>
              </li>
            )}
          </ul>
        ),
      },
      {
        key: "reason",
        header: es.operations.detail.history.reasonColumn,
        render: (entry) => (entry.before ? entry.reason : copy.declaredReason(entry.reason)),
      },
    ],
    [canViewReservations],
  );

  return (
    <div className="catalog-history-panel">
      <DataTable
        title={copy.title}
        icon={<History aria-hidden="true" />}
        caption={copy.caption}
        columns={columns}
        rows={query.data?.data ?? []}
        getRowKey={(entry) => entry.operation_id}
        status={query.isPending ? "loading" : query.isError ? "error" : "ready"}
        loadingTitle={copy.loadingTitle}
        emptyTitle={copy.emptyTitle}
        errorTitle={copy.errorTitle}
        errorDescription={query.error?.message}
        onRetry={() => void query.refetch()}
        pagination={
          query.data
            ? {
                page: query.data.page,
                hasMore: query.data.has_more,
                onPageChange: setPage,
                disabled: query.isFetching,
              }
            : undefined
        }
      />
    </div>
  );
}
