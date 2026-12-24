import { useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  OperationMissionEvent,
  OperationServiceType,
  OperationsApi,
} from "../../api/operations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { formatOperationEventLines } from "./operations-helpers";

export function OperationsHistoryPanel({
  operationsApi,
  membership,
  serviceId,
  serviceCode,
  serviceType = "transfer",
  onClose,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  serviceId: string;
  serviceCode: string;
  serviceType?: OperationServiceType;
  onClose?: () => void;
}) {
  const [page, setPage] = useState(1);

  const historyQuery = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "events", serviceId, page),
    queryFn: ({ signal }) => operationsApi.getServiceEvents(membership, serviceId, page, signal),
  });

  const columns = useMemo<readonly DataTableColumn<OperationMissionEvent>[]>(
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
        render: (entry) => {
          const lines = formatOperationEventLines(entry, serviceType);
          const seenCounts = new Map<string, number>();
          return (
            <ul className="catalog-change-list">
              {lines.map((line) => {
                const count = seenCounts.get(line) ?? 0;
                seenCounts.set(line, count + 1);
                return <li key={`${line}#${count}`}>{line}</li>;
              })}
            </ul>
          );
        },
      },
      {
        key: "reason",
        header: es.operations.detail.history.reasonColumn,
        render: (entry) => entry.reason ?? es.operations.detail.history.noReason,
      },
    ],
    [serviceType],
  );

  const rows = historyQuery.data?.data ?? [];
  const status = historyQuery.isPending ? "loading" : historyQuery.isError ? "error" : "ready";

  return (
    <div className="catalog-history-panel">
      <DataTable
        title={es.operations.detail.history.title(serviceCode)}
        icon={<History aria-hidden="true" />}
        caption={es.operations.detail.history.caption}
        columns={columns}
        rows={rows}
        getRowKey={(entry) => entry.operation_id}
        status={status}
        loadingTitle={es.operations.detail.history.loadingTitle}
        emptyTitle={es.operations.detail.history.emptyTitle}
        errorTitle={es.operations.detail.history.errorTitle}
        errorDescription={historyQuery.isError ? historyQuery.error.message : undefined}
        onRetry={() => void historyQuery.refetch()}
        toolbarActions={
          onClose ? (
            <Button onClick={onClose}>
              <X aria-hidden="true" />
              {es.catalog.actions.closeHistory}
            </Button>
          ) : undefined
        }
        pagination={
          historyQuery.data
            ? {
                page: historyQuery.data.page,
                hasMore: historyQuery.data.has_more,
                onPageChange: setPage,
                disabled: historyQuery.isFetching,
              }
            : undefined
        }
      />
    </div>
  );
}
