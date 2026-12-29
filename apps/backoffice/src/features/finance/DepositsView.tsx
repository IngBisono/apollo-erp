import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, PiggyBank, Plus, Undo2 } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { FinanceApi, FinanceDeposit } from "../../api/finance-api";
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
import { DepositForm, type SavedDeposit } from "./DepositForm";
import { formatAmount, formatExchangeRate } from "./finance-helpers";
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

const copy = es.finance.treasury.deposits;

type Search = FinanceUrlSearch<"deposits">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const depositState = ({ status, reversal }: FinanceDeposit) => {
  const asked = reversal?.status === "pending";
  return (
    <span
      className={status === "registered" && !asked ? "badge badge-active" : "badge badge-inactive"}
    >
      {asked ? copy.pending : copy.statuses[status]}
    </span>
  );
};

const columns: readonly DataTableColumn<FinanceDeposit>[] = [
  {
    key: "number",
    header: copy.columns.number,
    isRowHeader: true,
    render: (deposit) => (
      <Link to="/app/finanzas/caja/depositos/$depositId" params={{ depositId: deposit.id }}>
        {deposit.number}
      </Link>
    ),
  },
  { key: "status", header: copy.columns.status, render: depositState },
  {
    key: "date",
    header: copy.columns.date,
    render: (deposit) => formatCalendarDate(deposit.deposit_date),
  },
  { key: "branch", header: copy.columns.branch, render: (deposit) => deposit.branch_id },
  { key: "reference", header: copy.columns.reference, render: (deposit) => deposit.reference },
  {
    key: "amount",
    header: copy.columns.amount,
    align: "right",
    className: "tabular-amount",
    render: (deposit) => formatAmount(deposit.amount, deposit.currency),
  },
];

export function DepositsView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & { search: Search; onSearchChange: (next: Search) => void }) {
  const queryClient = useQueryClient();
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const [registering, setRegistering] = useState(false);
  const [saved, setSaved] = useState<SavedDeposit | null>(null);
  const canRegister = hasCapability(membership, "finance.treasury");
  useEffect(() => {
    if (saved) noticeRef.current?.focus();
  }, [saved]);
  const boxes = useTreasuryBoxes(financeApi, membership);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const filters = {
    ...treasuryQuery(search),
    status: search.status === "all" ? undefined : search.status,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "deposits", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listDeposits(membership, { ...filters, page: search.page }, signal),
    // Another person may have registered or decided meanwhile.
    staleTime: 0,
  });

  return (
    <TreasuryFrame
      section="deposits"
      title={copy.title}
      subtitle={copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {saved && (
        <div ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {copy.savedNotice(saved.number, formatAmount(saved.amount, saved.currency))}{" "}
          <Link to="/app/finanzas/caja/depositos/$depositId" params={{ depositId: saved.id }}>
            {copy.seeSaved}
          </Link>
        </div>
      )}
      {registering && canRegister && (
        <DepositForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          onSaved={(deposit) => {
            setRegistering(false);
            setSaved(deposit);
            refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setRegistering(false);
              // An unconfirmed attempt may have been registered.
              refresh();
              window.setTimeout(() => triggerRef.current?.focus(), 0);
            })
          }
        />
      )}
      <TreasuryFilters<"deposits">
        membership={membership}
        boxes={boxes.data}
        statuses={FINANCE_STATUSES.deposits.map((value) => ({
          value,
          label: value === "all" ? es.finance.filters.all : copy.statuses[value],
        }))}
        search={search}
        onSearchChange={onSearchChange}
      />
      <DataTable
        title={copy.tableTitle}
        icon={<PiggyBank aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={query.data?.data ?? []}
        getRowKey={(deposit) => deposit.id}
        status={query.isPending ? "loading" : query.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription}
        errorDescription={query.error?.message}
        onRetry={() => void query.refetch()}
        toolbarActions={
          canRegister ? (
            <Button
              ref={triggerRef}
              variant="primary"
              disabled={registering}
              onClick={() => {
                setSaved(null);
                setRegistering(true);
              }}
            >
              <Plus aria-hidden="true" />
              {copy.register}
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

export function DepositDetailView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  depositId,
}: ViewProps & { depositId: string }) {
  const action = useDetailAction<"reversal">(membership, headingRef);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "deposit", depositId),
    queryFn: ({ signal }) => financeApi.getDeposit(membership, depositId, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });
  const deposit = query.data;
  const missing = query.error instanceof ApiRequestError && [404, 422].includes(query.error.status);
  const reversal = deposit?.reversal;
  const canAsk =
    deposit?.status === "registered" &&
    reversal?.status !== "pending" &&
    hasCapability(membership, "finance.treasury");
  const boxes = deposit && (
    <>
      <dt>{copy.from}</dt>
      <dd>{boxName({ ...deposit, type: "cash" })}</dd>
      <dt>{copy.to}</dt>
      <dd>{boxName({ ...deposit, type: "bank" })}</dd>
      <dt>{copy.columns.amount}</dt>
      <dd>
        <strong>{formatAmount(deposit.amount, deposit.currency)}</strong>
      </dd>
    </>
  );

  return (
    <TreasuryFrame
      section="deposits"
      title={deposit ? copy.detailTitle(deposit.number) : copy.detailFallback}
      subtitle={copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      <div className="actions">
        <Link to="/app/finanzas/caja/depositos" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {action.notice}
      {query.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !deposit ? (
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
              <dd>{depositState(deposit)}</dd>
              <dt>{copy.columns.date}</dt>
              <dd>{formatCalendarDate(deposit.deposit_date)}</dd>
              {boxes}
              <dt>{copy.columns.reference}</dt>
              <dd>{deposit.reference}</dd>
              <dt>{copy.registered}</dt>
              <dd>
                {formatCatalogActorLabel(deposit.registered_by_user_id, deposit.registered_by_name)}
                , {formatCatalogInstant(deposit.registered_at)}
              </dd>
              <dt>{es.finance.request.entry}</dt>
              <dd>
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: deposit.entry_id }}>
                  {deposit.number}
                </Link>
              </dd>
              {deposit.rate && (
                <>
                  <dt>{es.finance.entries.rate}</dt>
                  <dd>{es.finance.entries.rateOf(formatExchangeRate(deposit.rate))}</dd>
                </>
              )}
            </dl>
            {deposit.status === "reversed" && <p>{copy.reversedHelp}</p>}
          </section>
          {(reversal || canAsk) && (
            <section className="editor" aria-label={copy.reversal.title}>
              <h2>{copy.reversal.title}</h2>
              {reversal && (
                <>
                  {reversal.status === "pending" && (
                    <p>
                      {copy.reversal.pendingHelp}{" "}
                      <Link to="/app/finanzas/aprobaciones">
                        {es.finance.receipts.reversal.seeApprovals}
                      </Link>
                    </p>
                  )}
                  {reversal.status === "rejected" && <p>{copy.reversal.rejectedHelp}</p>}
                  <RequestDetails request={reversal} entryLabel={copy.reversal.entry} />
                </>
              )}
              {canAsk && (
                <>
                  {!reversal && <p>{copy.reversal.hint}</p>}
                  <div className="actions">
                    <Button onClick={(event) => action.open("reversal", event.currentTarget)}>
                      <Undo2 aria-hidden="true" />
                      {copy.reversal.ask}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
          {action.asking && (
            <ReasonDialog
              title={copy.reversal.dialogTitle(deposit.number)}
              description={copy.reversal.description}
              submitLabel={copy.reversal.submit}
              missingMessage={copy.reversal.reasonMissing}
              conflictMessage={copy.reversal.conflict}
              run={(reason, operationId) =>
                financeApi.requestDepositReversal(membership, csrfToken, deposit.id, {
                  operation_id: operationId,
                  expected_revision: deposit.revision,
                  reason,
                })
              }
              onDone={() => action.done(copy.reversal.requested)}
              onStale={action.refresh}
              onClose={action.close}
            >
              <dl className="context-details">{boxes}</dl>
            </ReasonDialog>
          )}
        </>
      )}
    </TreasuryFrame>
  );
}
