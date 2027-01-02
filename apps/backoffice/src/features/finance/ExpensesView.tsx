import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Plus, Receipt, Undo2 } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { FinanceApi, FinanceExpense } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { EXPENSE_CATEGORIES, FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { ExpenseForm, type SavedExpense } from "./ExpenseForm";
import { formatAmount, formatExchangeRate } from "./finance-helpers";
import {
  FinanceDateRange,
  FinancePageFrame,
  ReservationCode,
  useFinanceBlocker,
} from "./finance-shared";
import { ReasonDialog } from "./ReasonDialog";
import { RequestDetails } from "./RequestDetails";
import { boxName, useDetailAction } from "./treasury-shared";

const copy = es.finance.expenses;

type Search = FinanceUrlSearch<"expenses">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const expenseStatusBadge = ({ status, void: voidRequest }: FinanceExpense) => {
  const pending = voidRequest?.status === "pending";
  return (
    <span
      className={
        status === "registered" && !pending ? "badge badge-active" : "badge badge-inactive"
      }
    >
      {pending ? copy.pendingVoid : copy.statuses[status]}
    </span>
  );
};

const receiptCell = (expense: FinanceExpense) =>
  expense.without_receipt ? (
    <span className="badge badge-inactive">{copy.noReceiptBadge}</span>
  ) : (
    <div className="place-name-cell">
      <span>{expense.merchant}</span>
      <span className="help">{expense.receipt_number}</span>
    </div>
  );

const branchNames = (branches: readonly { branch_id: string }[] = [], chosen = "") => [
  ...new Set([...(chosen ? [chosen] : []), ...branches.map(({ branch_id }) => branch_id)]),
];

export function ExpensesView({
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
  const [saved, setSaved] = useState<SavedExpense | null>(null);
  const canRegister = hasCapability(membership, "finance.treasury");
  useEffect(() => {
    if (saved) noticeRef.current?.focus();
  }, [saved]);

  const branchesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "receipt-branches"),
    queryFn: ({ signal }) => financeApi.listReceiptBranches(membership, signal),
  });
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });

  const filters = {
    from: search.from || undefined,
    to: search.to || undefined,
    branch_id: search.branch,
    category: search.category,
    without_receipt: search.without_receipt,
    status: search.status === "all" ? undefined : search.status,
  };
  const hasFilters = Object.values(filters).some(Boolean);
  const expensesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "expenses", filters, search.page),
    queryFn: ({ signal }) =>
      financeApi.listExpenses(membership, { ...filters, page: search.page }, signal),
    staleTime: 0,
  });

  const change = (patch: Partial<Search>) => onSearchChange({ ...search, ...patch, page: 1 });

  const columns: readonly DataTableColumn<FinanceExpense>[] = [
    {
      key: "number",
      header: copy.columns.number,
      isRowHeader: true,
      render: (expense) => (
        <div className="place-name-cell">
          <Link to="/app/finanzas/gastos/$expenseId" params={{ expenseId: expense.id }}>
            {expense.number}
          </Link>
          <span className="help">{formatCalendarDate(expense.expense_date)}</span>
        </div>
      ),
    },
    { key: "status", header: copy.columns.status, render: expenseStatusBadge },
    {
      key: "category",
      header: copy.columns.category,
      render: (expense) => (
        <div className="place-name-cell">
          <span>{copy.categories[expense.category]}</span>
          {expense.description && <span className="help">{expense.description}</span>}
        </div>
      ),
    },
    { key: "receipt", header: copy.columns.receipt, render: receiptCell },
    {
      key: "recipient",
      header: copy.columns.recipient,
      render: (expense) => (
        <div className="place-name-cell">
          <span>{expense.recipient}</span>
          {expense.reservation_id && expense.reservation_code && (
            <span className="help">
              <ReservationCode
                membership={membership}
                id={expense.reservation_id}
                code={expense.reservation_code}
              />
            </span>
          )}
        </div>
      ),
    },
    {
      key: "branch",
      header: copy.columns.branch,
      render: (expense) => (
        <div className="place-name-cell">
          <span>{expense.branch_id}</span>
          <span className="help">{copy.methods[expense.method]}</span>
        </div>
      ),
    },
    {
      key: "amount",
      header: copy.columns.amount,
      align: "right",
      className: "tabular-amount",
      render: (expense) => formatAmount(expense.amount, expense.currency),
    },
  ];

  return (
    <FinancePageFrame current="expenses" membership={membership} headingRef={headingRef}>
      {!canRegister && <p className="status lab-notice">{es.finance.readOnlyNotice}</p>}
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{copy.branchNotice}</p>
      )}
      {saved && (
        <div ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {copy.savedNotice(saved.number, formatAmount(saved.amount, saved.currency))}{" "}
          <Link to="/app/finanzas/gastos/$expenseId" params={{ expenseId: saved.id }}>
            {copy.seeSaved}
          </Link>
        </div>
      )}
      {registering && canRegister && (
        <ExpenseForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          onSaved={(expense) => {
            setRegistering(false);
            setSaved(expense);
            refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setRegistering(false);
              refresh();
              window.setTimeout(() => triggerRef.current?.focus(), 0);
            })
          }
        />
      )}
      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={FINANCE_STATUSES.expenses.map((value) => ({
          value,
          label: value === "all" ? es.finance.filters.all : copy.statuses[value],
        }))}
        extraSelects={[
          {
            key: "category",
            label: copy.filters.category,
            value: search.category ?? "all",
            options: [
              { value: "all", label: copy.filters.allCategories },
              ...EXPENSE_CATEGORIES.map((value) => ({
                value,
                label: copy.categories[value],
              })),
            ],
            onChange: (value) =>
              change({
                category: value === "all" ? undefined : (value as Search["category"]),
              }),
          },
          ...(membership.scope.branch_id === null
            ? [
                {
                  key: "branch",
                  label: copy.filters.branch,
                  value: search.branch ?? "all",
                  options: [
                    { value: "all", label: copy.filters.allBranches },
                    ...branchNames(branchesQuery.data, search.branch).map((value) => ({
                      value,
                      label: value,
                    })),
                  ],
                  onChange: (value: string) =>
                    change({ branch: value === "all" ? undefined : value }),
                },
              ]
            : []),
          {
            key: "without_receipt",
            label: copy.filters.receipt,
            value: search.without_receipt ?? "all",
            options: [
              { value: "all", label: copy.filters.allReceipts },
              { value: "false", label: copy.filters.withReceipt },
              { value: "true", label: copy.filters.withoutReceipt },
            ],
            onChange: (value) =>
              change({
                without_receipt: value === "all" ? undefined : (value as "true" | "false"),
              }),
          },
        ]}
        extraActiveCount={Number(Boolean(search.from)) + Number(Boolean(search.to))}
        extraFields={
          <FinanceDateRange from={search.from} to={search.to} onChange={(range) => change(range)} />
        }
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({ ...search, status: next.status as Search["status"], page: next.page })
        }
        onClearAll={() => onSearchChange({ status: "all", from: "", to: "", journal: "", page: 1 })}
      />
      <DataTable
        title={copy.tableTitle}
        icon={<Receipt aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={expensesQuery.data?.data ?? []}
        getRowKey={(expense) => expense.id}
        status={expensesQuery.isPending ? "loading" : expensesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={hasFilters ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={hasFilters ? es.finance.filters.emptyDescription : copy.emptyDescription}
        errorDescription={expensesQuery.error?.message}
        onRetry={() => void expensesQuery.refetch()}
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
          expensesQuery.data
            ? {
                page: expensesQuery.data.page,
                hasMore: expensesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: expensesQuery.isFetching,
              }
            : undefined
        }
      />
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </FinancePageFrame>
  );
}

export function ExpenseDetailView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  expenseId,
}: ViewProps & { expenseId: string }) {
  const action = useDetailAction<"void">(membership, headingRef);
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "expense", expenseId),
    queryFn: ({ signal }) => financeApi.getExpense(membership, expenseId, signal),
    staleTime: 0,
  });
  const expense = query.data;
  const missing = query.error instanceof ApiRequestError && [404, 422].includes(query.error.status);
  const voidRequest = expense?.void;
  const canAsk =
    expense?.status === "registered" &&
    voidRequest?.status !== "pending" &&
    hasCapability(membership, "finance.treasury");

  const summaryRows = expense && (
    <>
      <dt>{copy.columns.date}</dt>
      <dd>{formatCalendarDate(expense.expense_date)}</dd>
      <dt>{copy.columns.category}</dt>
      <dd>{copy.categories[expense.category]}</dd>
      <dt>{copy.form.description}</dt>
      <dd>{expense.description ?? copy.noDescription}</dd>
      <dt>{copy.columns.recipient}</dt>
      <dd>{expense.recipient}</dd>
      <dt>{copy.box}</dt>
      <dd>
        {boxName({
          branch_id: expense.branch_id,
          type: expense.method === "cash" ? "cash" : "bank",
          currency: expense.currency,
        })}
      </dd>
      <dt>{copy.columns.amount}</dt>
      <dd>
        <strong>{formatAmount(expense.amount, expense.currency)}</strong>
      </dd>
      <dt>{copy.columns.receipt}</dt>
      <dd>
        {expense.without_receipt ? (
          <div className="place-name-cell">
            <span className="badge badge-inactive">{copy.noReceiptBadge}</span>
            <span>{expense.no_receipt_reason}</span>
          </div>
        ) : (
          `${expense.merchant} · ${expense.receipt_number}`
        )}
      </dd>
    </>
  );

  return (
    <FinancePageFrame
      current="expenses"
      title={expense ? copy.detailTitle(expense.number) : copy.detailFallback}
      subtitle={copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      {membership.scope.branch_id !== null && (
        <p className="status lab-notice">{copy.branchNotice}</p>
      )}
      <div className="actions">
        <Link to="/app/finanzas/gastos" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {action.notice}
      {query.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !expense ? (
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
              <dd>{expenseStatusBadge(expense)}</dd>
              {summaryRows}
              <dt>{copy.reservation}</dt>
              <dd>
                {expense.reservation_id && expense.reservation_code ? (
                  <ReservationCode
                    membership={membership}
                    id={expense.reservation_id}
                    code={expense.reservation_code}
                  />
                ) : (
                  copy.noReservation
                )}
              </dd>
              <dt>{copy.registered}</dt>
              <dd>
                {formatCatalogActorLabel(expense.registered_by_user_id, expense.registered_by_name)}
                , {formatCatalogInstant(expense.registered_at)}
              </dd>
              <dt>{es.finance.request.entry}</dt>
              <dd>
                <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: expense.entry_id }}>
                  {expense.number}
                </Link>
              </dd>
              {expense.rate && (
                <>
                  <dt>{es.finance.entries.rate}</dt>
                  <dd>{es.finance.entries.rateOf(formatExchangeRate(expense.rate))}</dd>
                </>
              )}
            </dl>
            {expense.status === "voided" && <p>{copy.voidedHelp}</p>}
          </section>
          {(voidRequest || canAsk) && (
            <section className="editor" aria-label={copy.void.title}>
              <h2>{copy.void.title}</h2>
              {voidRequest && (
                <>
                  {voidRequest.status === "pending" && (
                    <p>
                      {copy.void.pendingHelp}{" "}
                      <Link to="/app/finanzas/aprobaciones">
                        {es.finance.receipts.reversal.seeApprovals}
                      </Link>
                    </p>
                  )}
                  {voidRequest.status === "rejected" && <p>{copy.void.rejectedHelp}</p>}
                  <RequestDetails request={voidRequest} entryLabel={copy.void.entry} />
                </>
              )}
              {canAsk && (
                <>
                  {!voidRequest && <p>{copy.void.hint}</p>}
                  <div className="actions">
                    <Button onClick={(event) => action.open("void", event.currentTarget)}>
                      <Undo2 aria-hidden="true" />
                      {copy.void.ask}
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}
          {action.asking && (
            <ReasonDialog
              title={copy.void.dialogTitle(expense.number)}
              description={copy.void.description}
              submitLabel={copy.void.submit}
              missingMessage={copy.void.reasonMissing}
              conflictMessage={copy.void.conflict}
              run={(reason, operationId) =>
                financeApi.requestExpenseVoid(membership, csrfToken, expense.id, {
                  operation_id: operationId,
                  expected_revision: expense.revision,
                  reason,
                })
              }
              onDone={() => action.done(copy.void.requested)}
              onStale={action.refresh}
              onClose={action.close}
            >
              <dl className="context-details">{summaryRows}</dl>
            </ReasonDialog>
          )}
        </>
      )}
    </FinancePageFrame>
  );
}
