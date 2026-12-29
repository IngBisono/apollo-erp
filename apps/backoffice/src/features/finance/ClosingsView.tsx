import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowLeft,
  Calculator,
  LockKeyhole,
  LockKeyholeOpen,
  MessageSquareText,
} from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { FinanceApi, FinanceCashClosing } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { ClosingForm } from "./ClosingForm";
import { formatAmount, unsignedAmount } from "./finance-helpers";
import { useFinanceBlocker } from "./finance-shared";
import { ReasonDialog } from "./ReasonDialog";
import { RequestDetails } from "./RequestDetails";
import {
  boxName,
  TreasuryFilters,
  TreasuryFrame,
  treasuryQuery,
  useDetailAction,
  useTreasuryBoxes,
} from "./treasury-shared";

const treasury = es.finance.treasury;
const copy = treasury.closings;

type Search = FinanceUrlSearch<"closings">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const cashBox = (closing: FinanceCashClosing) => boxName({ ...closing, type: "cash" });

const closingState = ({ status, reopening }: FinanceCashClosing) => {
  const asked = reopening?.status === "pending";
  return (
    <span className={status === "closed" && !asked ? "badge badge-active" : "badge badge-inactive"}>
      {asked ? copy.pending : copy.statuses[status]}
    </span>
  );
};

/** What is left over or missing, in words: a sign alone is easy to misread. */
const differenceOf = ({ difference_status, difference_amount, currency }: FinanceCashClosing) =>
  difference_status === "none"
    ? copy.differences.none
    : copy[difference_amount.startsWith("-") ? "lacks" : "left"](
        formatAmount(unsignedAmount(difference_amount), currency),
      );

const columns: readonly DataTableColumn<FinanceCashClosing>[] = [
  {
    key: "date",
    header: copy.columns.date,
    isRowHeader: true,
    render: (closing) => {
      const date = formatCalendarDate(closing.closing_date);
      return (
        <Link
          to="/app/finanzas/caja/cierres/$closingId"
          params={{ closingId: closing.id }}
          aria-label={`${date}, ${cashBox(closing)}`}
        >
          {date}
        </Link>
      );
    },
  },
  { key: "box", header: copy.columns.box, render: cashBox },
  { key: "status", header: copy.columns.status, render: closingState },
  {
    key: "counted",
    header: copy.columns.counted,
    align: "right",
    className: "tabular-amount",
    render: (closing) => formatAmount(closing.counted_amount, closing.currency),
  },
  {
    key: "difference",
    header: copy.columns.difference,
    render: (closing) => (
      <div className="place-name-cell">
        <span>{differenceOf(closing)}</span>
        {closing.difference_status !== "none" && (
          <span className="help">{copy.differences[closing.difference_status]}</span>
        )}
      </div>
    ),
  },
];

export function ClosingsView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & { search: Search; onSearchChange: (next: Search) => void }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [counting, setCounting] = useState(false);
  const [savedId, setSavedId] = useState("");
  const canClose = hasCapability(membership, "finance.treasury");
  const boxes = useTreasuryBoxes(financeApi, membership);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  // Once the form is gone there is nothing unsaved, and the result is read in its detail.
  useEffect(() => {
    if (savedId) {
      void navigate({
        to: "/app/finanzas/caja/cierres/$closingId",
        params: { closingId: savedId },
      });
    }
  }, [savedId, navigate]);
  const filters = {
    ...treasuryQuery(search),
    status: search.status === "all" ? undefined : search.status,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "closings", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listCashClosings(membership, { ...filters, page: search.page }, signal),
    // Another person may have closed or decided meanwhile.
    staleTime: 0,
  });

  return (
    <TreasuryFrame
      section="closings"
      title={copy.title}
      subtitle={copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {counting && canClose ? (
        // Alone on the screen: the list tells what earlier counts were expected to give.
        <ClosingForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          onSaved={(closing) => {
            setCounting(false);
            setSavedId(closing.id);
            refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setCounting(false);
              // An unconfirmed attempt may have been registered.
              refresh();
              window.setTimeout(() => triggerRef.current?.focus(), 0);
            })
          }
        />
      ) : (
        <>
          <TreasuryFilters<"closings">
            membership={membership}
            boxes={boxes.data}
            statuses={FINANCE_STATUSES.closings.map((value) => ({
              value,
              label: value === "all" ? es.finance.filters.all : copy.statuses[value],
            }))}
            search={search}
            onSearchChange={onSearchChange}
          />
          <DataTable
            title={copy.tableTitle}
            icon={<Calculator aria-hidden="true" />}
            caption={copy.tableCaption}
            columns={columns}
            rows={query.data?.data ?? []}
            getRowKey={(closing) => closing.id}
            status={query.isPending ? "loading" : query.isError ? "error" : "ready"}
            loadingTitle={copy.loading}
            emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
            emptyDescription={
              hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription
            }
            errorDescription={query.error?.message}
            onRetry={() => void query.refetch()}
            toolbarActions={
              canClose ? (
                <Button ref={triggerRef} variant="primary" onClick={() => setCounting(true)}>
                  <LockKeyhole aria-hidden="true" />
                  {copy.close}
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
        </>
      )}
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </TreasuryFrame>
  );
}

export function ClosingDetailView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  closingId,
}: ViewProps & { closingId: string }) {
  const action = useDetailAction<"difference" | "reopening">(membership, headingRef);
  const boxes = useTreasuryBoxes(financeApi, membership);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "closing", closingId),
    queryFn: ({ signal }) => financeApi.getCashClosing(membership, closingId, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });
  const closing = query.data;
  const missing = query.error instanceof ApiRequestError && [404, 422].includes(query.error.status);
  const date = closing ? formatCalendarDate(closing.closing_date) : "";
  const canAsk = hasCapability(membership, "finance.treasury");
  // An earlier one is already part of a later count. If it is not known, the server decides.
  const lastClosed = boxes.data?.find(
    (box) =>
      box.type === "cash" &&
      box.branch_id === closing?.branch_id &&
      box.currency === closing.currency,
  )?.balance_date;
  const laterClosed = closing && lastClosed && lastClosed > closing.closing_date ? lastClosed : "";
  const open = closing?.status === "closed";
  const adjustment = closing?.adjustment;
  const reopening = closing?.reopening;
  const difference = closing?.difference_status;
  const toExplain = difference === "unexplained" || difference === "rejected";
  const summary = closing && (
    <>
      <dt>{treasury.cashBox}</dt>
      <dd>{cashBox(closing)}</dd>
      <dt>{copy.expected}</dt>
      <dd>{formatAmount(closing.expected_amount, closing.currency)}</dd>
      <dt>{copy.columns.counted}</dt>
      <dd>{formatAmount(closing.counted_amount, closing.currency)}</dd>
      <dt>{copy.columns.difference}</dt>
      <dd>
        <strong>{differenceOf(closing)}</strong>
      </dd>
    </>
  );
  const seeApprovals = (
    <Link to="/app/finanzas/aprobaciones">{es.finance.receipts.reversal.seeApprovals}</Link>
  );
  const dialogs = closing && {
    difference: { ...copy.difference, title: copy.difference.dialogTitle },
    reopening: { ...copy.reopening, title: copy.reopening.dialogTitle(date) },
  };
  const dialog = action.asking && dialogs?.[action.asking];

  return (
    <TreasuryFrame
      section="closings"
      title={closing ? copy.detailTitle(date) : copy.detailFallback}
      subtitle={closing ? cashBox(closing) : copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      <div className="actions">
        <Link to="/app/finanzas/caja/cierres" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {action.notice}
      {query.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !closing ? (
        <StatePanel
          kind={missing ? "empty" : "error"}
          title={missing ? copy.missingTitle : es.finance.errors.read}
          description={missing ? copy.missingDescription : query.error?.message}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <section className="editor" aria-label={copy.summary}>
            <dl className="context-details">
              <dt>{copy.columns.status}</dt>
              <dd>{closingState(closing)}</dd>
              {summary}
              <dt>{copy.closedBy}</dt>
              <dd>
                {formatCatalogActorLabel(closing.closed_by_user_id, closing.closed_by_name)},{" "}
                {formatCatalogInstant(closing.closed_at)}
              </dd>
            </dl>
            {!open && <p>{copy.reopenedHelp}</p>}
          </section>
          {difference && difference !== "none" && (
            <section className="editor" aria-label={copy.difference.title}>
              <h2>
                {copy.difference.title}: {copy.differences[difference].toLowerCase()}
              </h2>
              <p>
                {difference === "approved" || (open && !(toExplain && laterClosed))
                  ? copy.difference[difference]
                  : open
                    ? copy.difference.notLast
                    : copy.difference.reopened}{" "}
                {difference === "pending" && seeApprovals}
              </p>
              {adjustment && (
                <RequestDetails request={adjustment} entryLabel={copy.difference.entry} />
              )}
              {open && toExplain && !laterClosed && canAsk && (
                <div className="actions">
                  <Button
                    variant="primary"
                    onClick={(event) => action.open("difference", event.currentTarget)}
                  >
                    <MessageSquareText aria-hidden="true" />
                    {copy.difference.explain}
                  </Button>
                </div>
              )}
            </section>
          )}
          {(reopening || (open && canAsk)) && (
            <section className="editor" aria-label={copy.reopening.title}>
              <h2>{copy.reopening.title}</h2>
              {reopening && (
                <>
                  {reopening.status === "pending" && (
                    <p>
                      {copy.reopening.pendingHelp} {seeApprovals}
                    </p>
                  )}
                  {reopening.status === "rejected" && <p>{copy.reopening.rejectedHelp}</p>}
                  <RequestDetails request={reopening} />
                </>
              )}
              {open &&
                canAsk &&
                reopening?.status !== "pending" &&
                (laterClosed ? (
                  <p>{copy.reopening.notLast(formatCalendarDate(laterClosed))}</p>
                ) : (
                  <>
                    {!reopening && <p>{copy.reopening.hint}</p>}
                    <div className="actions">
                      <Button onClick={(event) => action.open("reopening", event.currentTarget)}>
                        <LockKeyholeOpen aria-hidden="true" />
                        {copy.reopening.ask}
                      </Button>
                    </div>
                  </>
                ))}
            </section>
          )}
          {dialog && (
            <ReasonDialog
              title={dialog.title}
              description={dialog.description}
              submitLabel={dialog.submit}
              missingMessage={dialog.reasonMissing}
              conflictMessage={dialog.conflict}
              run={(reason, operationId) =>
                financeApi[
                  action.asking === "difference" ? "explainCashDifference" : "requestCashReopening"
                ](membership, csrfToken, closing.id, {
                  operation_id: operationId,
                  expected_revision: closing.revision,
                  reason,
                })
              }
              onDone={() => action.done(dialog.requested)}
              onStale={action.refresh}
              onClose={action.close}
            >
              <dl className="context-details amounts">{summary}</dl>
            </ReasonDialog>
          )}
        </>
      )}
    </TreasuryFrame>
  );
}
