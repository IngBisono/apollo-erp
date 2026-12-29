import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ListChecks, Plus } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { FinanceApi, FinanceReconciliation } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { formatAmount } from "./finance-helpers";
import { useFinanceBlocker } from "./finance-shared";
import { ReconciliationForm } from "./ReconciliationForm";
import {
  boxName,
  TreasuryFilters,
  TreasuryFrame,
  treasuryQuery,
  useTreasuryBoxes,
} from "./treasury-shared";

const copy = es.finance.treasury.reconciliations;

type Search = FinanceUrlSearch<"reconciliations">;

export const bankOf = (reconciliation: Pick<FinanceReconciliation, "branch_id" | "currency">) =>
  boxName({ ...reconciliation, type: "bank" });

export function ReconciliationState({ status, reopening }: FinanceReconciliation) {
  const asked = status === "closed" && reopening?.status === "pending";
  return (
    <span className={status === "closed" && !asked ? "badge badge-active" : "badge badge-inactive"}>
      {asked ? copy.pending : copy.statuses[status]}
    </span>
  );
}

const columns: readonly DataTableColumn<FinanceReconciliation>[] = [
  {
    key: "date",
    header: copy.columns.date,
    isRowHeader: true,
    render: (item) => {
      const date = formatCalendarDate(item.statement_date);
      return (
        <Link
          to="/app/finanzas/caja/conciliaciones/$reconciliationId"
          params={{ reconciliationId: item.id }}
          aria-label={`${date}, ${bankOf(item)}`}
        >
          {date}
        </Link>
      );
    },
  },
  { key: "bank", header: copy.columns.bank, render: bankOf },
  { key: "status", header: copy.columns.status, render: ReconciliationState },
  {
    key: "statement",
    header: copy.columns.statement,
    align: "right",
    className: "tabular-amount",
    render: (item) => formatAmount(item.statement_balance, item.currency),
  },
  {
    key: "unexplained",
    header: copy.columns.unexplained,
    align: "right",
    className: "tabular-amount",
    render: (item) => formatAmount(item.unexplained_amount, item.currency),
  },
];

export function ReconciliationsView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  search,
  onSearchChange,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  search: Search;
  onSearchChange: (next: Search) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [beginning, setBeginning] = useState(false);
  const [savedId, setSavedId] = useState("");
  const canAct = hasCapability(membership, "finance.treasury");
  const boxes = useTreasuryBoxes(financeApi, membership);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  // Once the form is gone there is nothing unsaved, and the work goes on in the detail.
  useEffect(() => {
    if (savedId) {
      void navigate({
        to: "/app/finanzas/caja/conciliaciones/$reconciliationId",
        params: { reconciliationId: savedId },
      });
    }
  }, [savedId, navigate]);
  const filters = {
    ...treasuryQuery(search),
    status: search.status === "all" ? undefined : search.status,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "reconciliations", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listReconciliations(membership, { ...filters, page: search.page }, signal),
    // Another person may be working on one meanwhile.
    staleTime: 0,
  });

  return (
    <TreasuryFrame
      section="reconciliations"
      title={copy.title}
      subtitle={copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {beginning && canAct && (
        <ReconciliationForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          onSaved={({ id }) => {
            setBeginning(false);
            setSavedId(id);
            refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setBeginning(false);
              // An unconfirmed attempt may have been registered.
              refresh();
              window.setTimeout(() => triggerRef.current?.focus(), 0);
            })
          }
        />
      )}
      <TreasuryFilters<"reconciliations">
        membership={membership}
        boxes={boxes.data}
        statuses={FINANCE_STATUSES.reconciliations.map((value) => ({
          value,
          label: value === "all" ? es.finance.filters.all : copy.statuses[value],
        }))}
        search={search}
        onSearchChange={onSearchChange}
      />
      <DataTable
        title={copy.tableTitle}
        icon={<ListChecks aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={query.data?.data ?? []}
        getRowKey={(item) => item.id}
        status={query.isPending ? "loading" : query.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription}
        errorDescription={query.error?.message}
        onRetry={() => void query.refetch()}
        toolbarActions={
          canAct && !beginning ? (
            <Button ref={triggerRef} variant="primary" onClick={() => setBeginning(true)}>
              <Plus aria-hidden="true" />
              {copy.begin}
            </Button>
          ) : undefined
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
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </TreasuryFrame>
  );
}
