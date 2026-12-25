import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, Check, DollarSign, History, Pencil, Plus } from "lucide-react";
import { type RefObject, useId, useState } from "react";
import type {
  FinanceApi,
  FinanceExchangeRate,
  FinanceExchangeRateChange,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate, formatLongCalendarDate } from "../../lib/calendar-date";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { ExchangeRateEditor } from "./ExchangeRateEditor";
import {
  canChangeFinance,
  describeRateStatus,
  formatExchangeRate,
  formatRateChange,
} from "./finance-helpers";
import {
  FinanceDateRange,
  FinancePageFrame,
  useFinanceAction,
  useFinanceBlocker,
} from "./finance-shared";

const copy = es.finance.rates;
const WRITE = ["finance.treasury"] as const;

type Search = FinanceUrlSearch<"rates">;
type EditorState = { rate: FinanceExchangeRate | null; date: string; key: string } | null;

function RateStatus({ rate }: { rate: FinanceExchangeRate }) {
  return (
    <span className={rate.status === "approved" ? "badge badge-active" : "badge badge-inactive"}>
      {describeRateStatus(rate.status)}
    </span>
  );
}

export function ExchangeRatesView({
  financeApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
  headingRef,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  search: Search;
  onSearchChange: (next: Search) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const canWrite = canChangeFinance(membership, ...WRITE);
  const [today] = useBusinessToday();
  const todayId = useId();
  const [editor, setEditor] = useState<EditorState>(null);
  const [historyRate, setHistoryRate] = useState<FinanceExchangeRate | null>(null);
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();

  const filters = {
    from: search.from,
    to: search.to,
    status: search.status === "all" ? undefined : search.status,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const ratesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "rates", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listExchangeRates(membership, { ...filters, page: search.page }, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });
  const todayQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "rate-of-day", today),
    queryFn: async ({ signal }) =>
      (await financeApi.listExchangeRates(membership, { from: today, to: today }, signal))
        .data[0] ?? null,
    staleTime: 0,
  });
  const todayRate = todayQuery.data;

  const approval = useFinanceAction<FinanceExchangeRate>({
    membership,
    headingRef,
    run: (rate, operationId) =>
      financeApi.approveExchangeRate(membership, csrfToken, rate.id, {
        operation_id: operationId,
        expected_revision: rate.revision,
      }),
    conflictMessage: copy.approveConflict,
    successNotice: (rate) =>
      copy.approvedNotice(formatCalendarDate(rate.rate_date), formatExchangeRate(rate.rate)),
  });

  function openEditor(rate: FinanceExchangeRate | null, trigger: HTMLElement, date = "") {
    unsaved.requestLeaveConfirmation(() => {
      approval.begin(trigger);
      setEditor({ rate, date, key: crypto.randomUUID() });
    });
  }

  function closeEditor(message = "") {
    setEditor(null);
    approval.finish(message);
  }

  const approveButton = (rate: FinanceExchangeRate) => (
    <Button
      disabled={approval.locked}
      onClick={(event) => approval.request(rate, event.currentTarget)}
    >
      <Check aria-hidden="true" />
      {copy.approve}
    </Button>
  );

  const columns: readonly DataTableColumn<FinanceExchangeRate>[] = [
    {
      key: "date",
      header: copy.columns.date,
      isRowHeader: true,
      render: (rate) => formatCalendarDate(rate.rate_date),
    },
    {
      key: "rate",
      header: copy.columns.rate,
      align: "right",
      className: "tabular-amount",
      render: (rate) => formatExchangeRate(rate.rate),
    },
    {
      key: "status",
      header: copy.columns.status,
      render: (rate) => <RateStatus rate={rate} />,
    },
    {
      key: "actions",
      header: es.finance.actions.column,
      align: "right",
      render: (rate) => (
        <div className="catalog-row-actions">
          {canWrite && (
            <>
              {rate.status === "proposed" && approveButton(rate)}
              <Button onClick={(event) => openEditor(rate, event.currentTarget)}>
                <Pencil aria-hidden="true" />
                {copy.correct}
              </Button>
            </>
          )}
          <Button
            onClick={(event) => {
              approval.begin(event.currentTarget);
              setHistoryRate(rate);
            }}
          >
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <FinancePageFrame
      current="rates"
      membership={membership}
      writeCapabilities={WRITE}
      headingRef={headingRef}
    >
      <section className="editor finance-today" aria-labelledby={todayId}>
        <h2 id={todayId}>{copy.todayHeading(formatLongCalendarDate(today))}</h2>
        {todayQuery.isPending ? (
          <StatePanel kind="loading" title={copy.loading} />
        ) : todayQuery.isError ? (
          <StatePanel
            kind="error"
            title={copy.todayError}
            description={todayQuery.error.message}
            onRetry={() => void todayQuery.refetch()}
          />
        ) : (
          <>
            {todayRate && (
              <p className="finance-today-rate">
                <strong>{formatExchangeRate(todayRate.rate)}</strong> <span>{copy.perDollar}</span>{" "}
                <RateStatus rate={todayRate} />
              </p>
            )}
            {todayRate?.status !== "approved" && (
              <p className="finance-today-missing">
                <AlertTriangle aria-hidden="true" />
                <span>{todayRate ? copy.todayProposed : copy.todayMissing}</span>
              </p>
            )}
            {canWrite && todayRate?.status === "proposed" && (
              <div className="actions">{approveButton(todayRate)}</div>
            )}
            {canWrite && !todayRate && (
              <div className="actions">
                <Button
                  variant="primary"
                  onClick={(event) => openEditor(null, event.currentTarget, today)}
                >
                  <Plus aria-hidden="true" />
                  {copy.proposeToday}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {approval.feedback}

      {editor && canWrite && (
        <ExchangeRateEditor
          key={editor.key}
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          rate={editor.rate}
          initialDate={editor.date}
          onSaved={(saved) => {
            closeEditor(
              copy.savedNotice(formatCalendarDate(saved.rate_date), formatExchangeRate(saved.rate)),
            );
            approval.refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              closeEditor();
              approval.refresh();
            })
          }
          onReload={(rate) => {
            setEditor({ rate, date: "", key: crypto.randomUUID() });
            approval.refresh();
          }}
        />
      )}

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={[
          { value: "all", label: es.finance.filters.all },
          { value: "proposed", label: copy.statuses.proposed },
          { value: "approved", label: copy.statuses.approved },
        ]}
        extraActiveCount={Number(Boolean(search.from)) + Number(Boolean(search.to))}
        extraFields={
          <FinanceDateRange
            from={search.from}
            to={search.to}
            onChange={(range) => onSearchChange({ ...search, ...range, page: 1 })}
          />
        }
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({ ...search, status: next.status as Search["status"], page: next.page })
        }
        onClearAll={() => onSearchChange({ ...search, status: "all", from: "", to: "", page: 1 })}
      />

      <DataTable
        title={copy.tableTitle}
        icon={<DollarSign aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={ratesQuery.data?.data ?? []}
        getRowKey={(rate) => rate.id}
        status={ratesQuery.isPending ? "loading" : ratesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription}
        errorDescription={ratesQuery.error?.message}
        onRetry={() => void ratesQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <Button onClick={(event) => openEditor(null, event.currentTarget)}>
              <Plus aria-hidden="true" />
              {copy.proposeOther}
            </Button>
          ) : undefined
        }
        pagination={
          ratesQuery.data
            ? {
                page: ratesQuery.data.page,
                hasMore: ratesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: ratesQuery.isFetching,
              }
            : undefined
        }
      />

      {historyRate && (
        <CatalogHistoryPanel<FinanceExchangeRateChange>
          key={historyRate.id}
          recordName={copy.historyName(formatCalendarDate(historyRate.rate_date))}
          queryKeyPrefix={scopedQueryKey(membership, "finance", "rate-history", historyRate.id)}
          fetchPage={(page, signal) =>
            financeApi.getExchangeRateHistory(membership, historyRate.id, page, signal)
          }
          formatEntryChanges={formatRateChange}
          onClose={() => {
            setHistoryRate(null);
            approval.finish();
          }}
        />
      )}

      {approval.target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) approval.cancel();
          }}
          title={copy.approveTitle}
          description={copy.approveDescription(
            formatCalendarDate(approval.target.rate_date),
            formatExchangeRate(approval.target.rate),
          )}
          confirmLabel={copy.approve}
          pending={approval.pending}
          onConfirm={approval.confirm}
        />
      )}
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </FinancePageFrame>
  );
}
