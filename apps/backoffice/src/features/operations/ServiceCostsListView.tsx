import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Eye, HandCoins, RefreshCw } from "lucide-react";
import { type RefObject, useId, useState } from "react";
import type { Membership } from "../../api/identity-response";
import { loadSuppliersDirectory, type PartiesApi } from "../../api/parties-api";
import type { ServiceCostsApi, SupplierService } from "../../api/service-costs-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";
import { SERVICE_COST_STATUSES, type ServiceCostsUrlSearch } from "../../lib/url-filters";
import { formatAmount } from "../finance/finance-helpers";
import { OperationsViewNav } from "./OperationsViewNav";
import {
  formatOperationDateHeading,
  formatOperationExecutionStatus,
  formatOperationServiceCode,
} from "./operations-helpers";
import { costBadgeClass, costPeriodError } from "./service-costs-helpers";

const copy = es.operations.costs;
const texts = copy.list;
const missing = es.reservations.unavailableLabel;

const columns: readonly DataTableColumn<SupplierService>[] = [
  {
    key: "service",
    header: texts.service,
    isRowHeader: true,
    render: (row) => (
      <div className="place-name-cell">
        <span className="reservation-code">{formatOperationServiceCode(row)}</span>
        <span>
          {row.type === "excursion"
            ? [row.excursion_name ?? missing, row.shift_name].filter(Boolean).join(" · ")
            : texts.route(row.origin_name ?? missing, row.destination_name ?? missing)}
        </span>
      </div>
    ),
  },
  {
    key: "date",
    header: texts.date,
    render: (row) => (
      <div className="place-name-cell">
        <span>{formatOperationDateHeading(row.service_date)}</span>
        <span className="help">{formatOperationExecutionStatus(row.execution_status)}</span>
      </div>
    ),
  },
  { key: "supplier", header: texts.supplier, render: (row) => row.supplier_name ?? missing },
  {
    key: "cost",
    header: texts.cost,
    align: "right",
    render: ({ cost }) => (
      <div className="place-name-cell rate-amount-cell">
        <strong>
          {cost.amount && cost.currency ? formatAmount(cost.amount, cost.currency) : copy.noAmount}
        </strong>
        {cost.status === "none" && (
          <span className="help" style={{ overflowWrap: "anywhere", whiteSpace: "normal" }}>
            {cost.unrated_reason ?? es.operations.dialogs.noReason}
          </span>
        )}
        {cost.status !== "agreed" && (
          <span className={costBadgeClass(cost.status)}>{copy.statuses[cost.status]}</span>
        )}
      </div>
    ),
  },
  {
    key: "actions",
    header: texts.actions,
    align: "right",
    render: (row) => (
      <div className="catalog-row-actions">
        <Link
          to="/app/operaciones/$serviceId"
          params={{ serviceId: row.service_id }}
          className="button-link"
          aria-label={texts.openLabel(
            formatOperationServiceCode(row),
            row.supplier_name ?? missing,
          )}
        >
          <Eye aria-hidden="true" />
          <span>{texts.open}</span>
        </Link>
      </div>
    ),
  },
];

export function ServiceCostsListView({
  costsApi,
  partiesApi,
  membership,
  search,
  onSearchChange,
  headingRef,
}: {
  costsApi: ServiceCostsApi;
  partiesApi: PartiesApi;
  membership: Membership;
  search: ServiceCostsUrlSearch;
  onSearchChange: (next: ServiceCostsUrlSearch) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const id = useId();
  // Dates that do not make a valid period stay here: the address and the query keep the last valid one.
  const [draft, setDraft] = useState<{
    source: ServiceCostsUrlSearch;
    period: Pick<ServiceCostsUrlSearch, "from" | "to">;
  } | null>(null);
  if (draft && (draft.source.from !== search.from || draft.source.to !== search.to)) {
    setDraft(null);
  }
  const period = draft?.period ?? { from: search.from, to: search.to };
  const periodError = costPeriodError(period.from, period.to);

  const suppliers = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "suppliers-directory"),
    queryFn: ({ signal }) => loadSuppliersDirectory(partiesApi, membership, signal),
  });
  const query = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "operations",
      "service-costs",
      search.from,
      search.to,
      search.supplier_id ?? "",
      search.status,
      search.page,
    ),
    queryFn: ({ signal }) =>
      costsApi.list(
        membership,
        {
          from: search.from,
          to: search.to,
          ...(search.supplier_id ? { supplier_id: search.supplier_id } : {}),
          ...(search.status !== "all" ? { status: search.status } : {}),
          page: search.page,
        },
        signal,
      ),
    enabled: periodError === null,
  });

  const change = (patch: Partial<ServiceCostsUrlSearch>) =>
    onSearchChange({ ...search, ...patch, page: 1 });
  function changeDate(patch: Partial<typeof period>) {
    const next = { ...period, ...patch };
    if (costPeriodError(next.from, next.to)) {
      setDraft({ source: search, period: next });
      return;
    }
    setDraft(null);
    change(next);
  }
  const unresolved = search.status === "unresolved";

  return (
    <div className="business-page supplier-filters">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {texts.title}
          </h1>
          <p className="muted">{texts.subtitle}</p>
        </div>
        <div className="actions">
          <Button
            pending={query.isFetching}
            disabled={periodError !== null}
            onClick={() => void query.refetch()}
          >
            <RefreshCw aria-hidden="true" />
            {es.operations.refresh.button}
          </Button>
        </div>
      </div>

      <OperationsViewNav current="costs" membership={membership} />

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusLabel={texts.status}
        statusOptions={[
          { value: "all", label: texts.allStatuses },
          ...SERVICE_COST_STATUSES.map((value) => ({ value, label: copy.statuses[value] })),
        ]}
        extraSelects={[
          {
            key: "supplier_id",
            label: texts.supplier,
            value: search.supplier_id ?? "all",
            options: [
              { value: "all", label: texts.allSuppliers },
              ...(suppliers.data?.suppliers ?? []).map((item) => ({
                value: item.id,
                label: item.name ?? missing,
              })),
            ],
            onChange: (value) => change({ supplier_id: value === "all" ? undefined : value }),
          },
        ]}
        extraFields={(["from", "to"] as const).map((field) => (
          <div className="filter-field filter-date" key={field}>
            <label htmlFor={`${id}-${field}`}>{texts[field]}</label>
            <Input
              id={`${id}-${field}`}
              type="date"
              value={period[field]}
              aria-invalid={periodError ? "true" : undefined}
              aria-describedby={periodError ? `${id}-period` : undefined}
              onChange={(event) => changeDate({ [field]: event.target.value })}
            />
          </div>
        ))}
        onChange={(next) => change({ status: next.status as ServiceCostsUrlSearch["status"] })}
        onClearAll={() => {
          setDraft(null);
          change({ status: "all", supplier_id: undefined });
        }}
      />
      {suppliers.isError && (
        <div className="zone-picker-error" role="alert">
          <span>{texts.suppliersError}</span>
          <Button onClick={() => void suppliers.refetch()}>{es.catalog.actions.retry}</Button>
        </div>
      )}

      {periodError ? (
        <p id={`${id}-period`} className="field-error" role="alert">
          {periodError}
        </p>
      ) : (
        <>
          <p className="help">{texts.pageNotice}</p>
          {query.isError && query.data && (
            <div className="conflict-banner" role="alert">
              <div className="conflict-banner-body">
                <AlertTriangle aria-hidden="true" />
                <div>
                  <p className="state-title">{texts.errorTitle}</p>
                  <p>{es.operations.refresh.staleDescription}</p>
                </div>
              </div>
            </div>
          )}
          <DataTable
            title={texts.tableTitle}
            icon={<HandCoins aria-hidden="true" />}
            caption={texts.caption}
            scrollLabel={texts.caption}
            columns={columns}
            rows={query.data?.data ?? []}
            getRowKey={(row) => row.service_id}
            status={query.data ? "ready" : query.isError ? "error" : "loading"}
            loadingTitle={texts.loadingTitle}
            emptyTitle={unresolved ? texts.emptyResolved : texts.emptyTitle}
            emptyDescription={unresolved ? undefined : texts.emptyDescription}
            errorTitle={texts.errorTitle}
            errorDescription={query.error?.message}
            onRetry={() => void query.refetch()}
            toolbarActions={
              <Button onClick={() => change({ status: unresolved ? "all" : "unresolved" })}>
                {unresolved ? texts.showAll : texts.showUnresolved}
              </Button>
            }
            pagination={
              query.data
                ? {
                    page: query.data.page,
                    hasMore: query.data.has_more,
                    onPageChange: (page) => onSearchChange({ ...search, page }),
                    disabled: query.isFetching,
                  }
                : undefined
            }
          />
        </>
      )}
    </div>
  );
}
