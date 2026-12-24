import { type QueryKey, useQuery } from "@tanstack/react-query";
import { History, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { CatalogApi, CatalogPlaceChange, CatalogZoneChange } from "../../api/catalog-api";
import type { ExcursionRateChange, ExcursionRatesApi } from "../../api/excursion-rates-api";
import type {
  ExcursionChange,
  ExcursionPickupChange,
  ExcursionsApi,
} from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type {
  PartiesApi,
  PartyAgencyChange,
  PartyContactChange,
  PartySupplierChange,
} from "../../api/parties-api";
import type { RatesApi, TransferRateChange } from "../../api/rates-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import {
  formatAgencyChangeSummary,
  formatCatalogActorLabel,
  formatCatalogInstant,
  formatContactChangeSummary,
  formatPlaceChangeSummary,
  formatSupplierChangeSummary,
  formatZoneChangeSummary,
} from "./catalog-format";
import {
  type ExcursionRateNameResolvers,
  formatExcursionRateChangeSummary,
} from "./excursion-rates-helpers";
import {
  formatExcursionChangeSummary,
  formatExcursionPickupChangeSummary,
} from "./excursions-helpers";
import { formatTransferRateChangeSummary, type TransferRateNameResolvers } from "./rates-helpers";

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
  renderRowActions,
  actionsHeader,
  onEntriesLoaded,
  onClose,
}: {
  recordName: string;
  queryKeyPrefix: QueryKey;
  fetchPage: (page: number, signal?: AbortSignal) => Promise<HistoryPage<TEntry>>;
  formatEntryChanges: (entry: TEntry) => readonly string[];
  resolveActorName?: (entry: TEntry) => string | null | undefined;
  renderRowActions?: (entry: TEntry) => ReactNode;
  actionsHeader?: string;
  onEntriesLoaded?: (entries: readonly TEntry[]) => void;
  onClose: () => void;
}) {
  const [page, setPage] = useState(1);

  const historyQuery = useQuery({
    queryKey: [...queryKeyPrefix, page],
    queryFn: ({ signal }) => fetchPage(page, signal),
  });

  useEffect(() => {
    if (historyQuery.data?.data && onEntriesLoaded) {
      onEntriesLoaded(historyQuery.data.data);
    }
  }, [historyQuery.data?.data, onEntriesLoaded]);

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
      ...(renderRowActions
        ? [
            {
              key: "actions",
              header: actionsHeader ?? es.reservations.columns.actions,
              align: "right" as const,
              render: renderRowActions,
            },
          ]
        : []),
    ],
    [actionsHeader, formatEntryChanges, renderRowActions, resolveActorName],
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

export function AgencyHistoryPanel({
  partiesApi,
  membership,
  agencyId,
  agencyName,
  onClose,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  agencyId: string;
  agencyName: string;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<PartyAgencyChange>
      recordName={agencyName}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "agency-history", agencyId)}
      fetchPage={(page, signal) => partiesApi.getAgencyHistory(membership, agencyId, page, signal)}
      formatEntryChanges={formatAgencyChangeSummary}
      onClose={onClose}
    />
  );
}

export function ContactHistoryPanel({
  partiesApi,
  membership,
  agencyId,
  contactId,
  contactName,
  onClose,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  agencyId: string;
  contactId: string;
  contactName: string;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<PartyContactChange>
      recordName={contactName}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "contact-history", agencyId, contactId)}
      fetchPage={(page, signal) =>
        partiesApi.getContactHistory(membership, agencyId, contactId, page, signal)
      }
      formatEntryChanges={formatContactChangeSummary}
      onClose={onClose}
    />
  );
}

export function SupplierHistoryPanel({
  partiesApi,
  membership,
  supplierId,
  supplierName,
  onClose,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  supplierId: string;
  supplierName: string;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<PartySupplierChange>
      recordName={supplierName}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "supplier-history", supplierId)}
      fetchPage={(page, signal) =>
        partiesApi.getSupplierHistory(membership, supplierId, page, signal)
      }
      formatEntryChanges={formatSupplierChangeSummary}
      onClose={onClose}
    />
  );
}

export function ExcursionHistoryPanel({
  excursionsApi,
  membership,
  excursionId,
  excursionName,
  onClose,
}: {
  excursionsApi: ExcursionsApi;
  membership: Membership;
  excursionId: string;
  excursionName: string;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<ExcursionChange>
      recordName={excursionName}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "excursion-history", excursionId)}
      fetchPage={(page, signal) =>
        excursionsApi.getExcursionHistory(membership, excursionId, page, signal)
      }
      formatEntryChanges={formatExcursionChangeSummary}
      onClose={onClose}
    />
  );
}

export function ExcursionPickupHistoryPanel({
  excursionsApi,
  membership,
  excursionId,
  pickupId,
  pickupLabel,
  onClose,
}: {
  excursionsApi: ExcursionsApi;
  membership: Membership;
  excursionId: string;
  pickupId: string;
  pickupLabel: string;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<ExcursionPickupChange>
      recordName={pickupLabel}
      queryKeyPrefix={scopedQueryKey(
        membership,
        "catalog",
        "excursion-pickup-history",
        excursionId,
        pickupId,
      )}
      fetchPage={(page, signal) =>
        excursionsApi.getPickupHistory(membership, excursionId, pickupId, page, signal)
      }
      formatEntryChanges={formatExcursionPickupChangeSummary}
      onClose={onClose}
    />
  );
}

export function TransferRateHistoryPanel({
  ratesApi,
  membership,
  rateId,
  rateLabel,
  resolvers,
  onClose,
}: {
  ratesApi: RatesApi;
  membership: Membership;
  rateId: string;
  rateLabel: string;
  resolvers: TransferRateNameResolvers;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<TransferRateChange>
      recordName={rateLabel}
      queryKeyPrefix={scopedQueryKey(membership, "catalog", "transfer-rate-history", rateId)}
      fetchPage={(page, signal) =>
        ratesApi.getTransferRateHistory(membership, rateId, page, signal)
      }
      formatEntryChanges={(entry) => formatTransferRateChangeSummary(entry, resolvers)}
      onClose={onClose}
    />
  );
}

export function ExcursionRateHistoryPanel({
  ratesApi,
  membership,
  rateId,
  rateLabel,
  resolvers,
  onClose,
}: {
  ratesApi: ExcursionRatesApi;
  membership: Membership;
  rateId: string;
  rateLabel: string;
  resolvers: ExcursionRateNameResolvers;
  onClose: () => void;
}) {
  return (
    <CatalogHistoryPanel<ExcursionRateChange>
      recordName={rateLabel}
      queryKeyPrefix={scopedQueryKey(membership, "rates", "excursion-rate-history", rateId)}
      fetchPage={(page, signal) =>
        ratesApi.getExcursionRateHistory(membership, rateId, page, signal)
      }
      formatEntryChanges={(entry) => formatExcursionRateChangeSummary(entry, resolvers)}
      onClose={onClose}
    />
  );
}
