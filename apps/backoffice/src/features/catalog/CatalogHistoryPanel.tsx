import { useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { CatalogApi, CatalogZoneChange } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import {
  formatCatalogActorLabel,
  formatCatalogInstant,
  formatZoneChangeSummary,
} from "./catalog-format";

export type ActorNameResolver = (entry: CatalogZoneChange) => string | null | undefined;

export function ZoneHistoryPanel({
  catalogApi,
  membership,
  zoneId,
  zoneName,
  resolveActorName,
  onClose,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  zoneId: string;
  zoneName: string;
  resolveActorName?: ActorNameResolver;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);

  const historyQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zone-history", zoneId, page),
    queryFn: ({ signal }) => catalogApi.getZoneHistory(membership, zoneId, page, signal),
  });

  const zoneHistoryColumns = useMemo<readonly DataTableColumn<CatalogZoneChange>[]>(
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
        render: (entry) => formatCatalogActorLabel(entry.actor_user_id, resolveActorName?.(entry)),
      },
      {
        key: "what",
        header: es.catalog.history.columns.what,
        render: (entry) => {
          const changes = formatZoneChangeSummary(entry);
          return (
            <ul className="catalog-change-list">
              {changes.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          );
        },
      },
    ],
    [resolveActorName],
  );

  const rows = historyQuery.data?.data ?? [];
  const status = historyQuery.isPending ? "loading" : historyQuery.isError ? "error" : "ready";

  return (
    <section className="catalog-history-panel" aria-label={es.catalog.history.title(zoneName)}>
      <DataTable
        title={es.catalog.history.title(zoneName)}
        icon={<History aria-hidden="true" />}
        caption={es.catalog.history.caption}
        columns={zoneHistoryColumns}
        rows={rows}
        getRowKey={(entry) => entry.operation_id}
        status={status}
        loadingTitle={es.catalog.history.loadingTitle}
        emptyTitle={es.catalog.history.emptyTitle}
        errorTitle={es.catalog.history.errorTitle}
        onRetry={() => void historyQuery.refetch()}
        toolbarActions={
          <Button onClick={onClose}>
            <X aria-hidden="true" />
            {es.catalog.actions.closeHistory}
          </Button>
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
    </section>
  );
}
