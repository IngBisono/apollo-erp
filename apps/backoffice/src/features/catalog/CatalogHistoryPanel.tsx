import { type QueryKey, useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { useMemo, useState } from "react";
import type { CatalogApi, CatalogPlaceChange, CatalogZoneChange } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import {
  formatCatalogActorLabel,
  formatCatalogInstant,
  formatPlaceChangeSummary,
  formatZoneChangeSummary,
} from "./catalog-format";

export type CatalogHistoryEntryBase = {
  operation_id: string;
  actor_user_id: number;
  actor_name?: string | null;
  occurred_at: string;
};

export type ActorNameResolver = (entry: CatalogHistoryEntryBase) => string | null | undefined;

type HistoryPage<TEntry extends CatalogHistoryEntryBase> = {
  data: readonly TEntry[];
  page: number;
  has_more: boolean;
};

export function CatalogHistoryPanel<TEntry extends CatalogHistoryEntryBase>({
  recordName,
  queryKeyPrefix,
  fetchPage,
  formatEntryChanges,
  resolveActorName,
  onClose,
}: {
  recordName: string;
  queryKeyPrefix: QueryKey;
  fetchPage: (page: number, signal?: AbortSignal) => Promise<HistoryPage<TEntry>>;
  formatEntryChanges: (entry: TEntry) => readonly string[];
  resolveActorName?: (entry: TEntry) => string | null | undefined;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);

  const historyQuery = useQuery({
    queryKey: [...queryKeyPrefix, page],
    queryFn: ({ signal }) => fetchPage(page, signal),
  });

  const historyColumns = useMemo<readonly DataTableColumn<TEntry>[]>(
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
        render: (entry) => {
          const explicitName = typeof entry.actor_name === "string" ? entry.actor_name : undefined;
          return formatCatalogActorLabel(
            entry.actor_user_id,
            resolveActorName?.(entry) ?? explicitName,
          );
        },
      },
      {
        key: "what",
        header: es.catalog.history.columns.what,
        render: (entry) => {
          const changes = formatEntryChanges(entry);
          const seenCounts = new Map<string, number>();
          return (
            <ul className="catalog-change-list">
              {changes.map((line) => {
                const count = seenCounts.get(line) ?? 0;
                seenCounts.set(line, count + 1);
                return <li key={`${line}#${count}`}>{line}</li>;
              })}
            </ul>
          );
        },
      },
    ],
    [formatEntryChanges, resolveActorName],
  );

  const rows = historyQuery.data?.data ?? [];
  const status = historyQuery.isPending ? "loading" : historyQuery.isError ? "error" : "ready";

  return (
    <div className="catalog-history-panel">
      <DataTable
        title={es.catalog.history.title(recordName)}
        icon={<History aria-hidden="true" />}
        caption={es.catalog.history.caption}
        columns={historyColumns}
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
    </div>
  );
}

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
  return (
    <CatalogHistoryPanel<CatalogZoneChange>
      recordName={zoneName}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "zone-history", zoneId)}
      fetchPage={(page, signal) => catalogApi.getZoneHistory(membership, zoneId, page, signal)}
      formatEntryChanges={formatZoneChangeSummary}
      resolveActorName={resolveActorName}
      onClose={onClose}
    />
  );
}

export function PlaceHistoryPanel({
  catalogApi,
  membership,
  placeId,
  placeName,
  resolveZoneName,
  resolveActorName,
  onClose,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  placeId: string;
  placeName: string;
  resolveZoneName: (zoneId: string) => string;
  resolveActorName?: ActorNameResolver;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<CatalogPlaceChange>
      recordName={placeName}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "place-history", placeId)}
      fetchPage={(page, signal) => catalogApi.getPlaceHistory(membership, placeId, page, signal)}
      formatEntryChanges={(entry) => formatPlaceChangeSummary(entry, resolveZoneName)}
      resolveActorName={resolveActorName}
      onClose={onClose}
    />
  );
}
