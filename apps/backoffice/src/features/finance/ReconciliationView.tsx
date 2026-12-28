import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  LockKeyhole,
  LockKeyholeOpen,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import { type RefObject, useId, useState } from "react";
import type {
  FinanceApi,
  FinanceReconciliation,
  FinanceTreasuryMovement,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import {
  explainedConflict,
  formatAmount,
  readPages,
  sumAmounts,
  unsignedAmount,
} from "./finance-helpers";
import { useFinanceAction, useFinanceBlocker } from "./finance-shared";
import { ReasonDialog } from "./ReasonDialog";
import { ItemDialog, type ReconciliationChange, StatementDialog } from "./ReconciliationDialogs";
import { useBankState } from "./ReconciliationForm";
import { bankOf, ReconciliationState } from "./ReconciliationsView";
import { RequestDetails } from "./RequestDetails";
import { movementColumns } from "./TreasuryView";
import { TreasuryFrame } from "./treasury-shared";

const copy = es.finance.treasury.reconciliations;
const text = copy.movements;

/** The server takes at most this many in one change. */
const MAX_CHOSEN = 100;
const MAX_ITEMS = 50;
const VIEWS = ["in_transit", "marked"] as const;
type View = (typeof VIEWS)[number];
/** Entry and amount of what is chosen, which may be on other pages. */
type Chosen = ReadonlyMap<string, string>;
const NOTHING: Record<View, Chosen> = { in_transit: new Map(), marked: new Map() };

type Dialog = "statement" | "item" | "reopening";
/** One change of the reconciliation, against the revision that was on the screen when it was asked. */
type Attempt = { id: string; revision: number; notice: string } & (
  | { kind: "revise"; change: ReconciliationChange; view?: View; removing?: string }
  | { kind: "close" | "discard" }
);

const moved = (amount: string, currency: string) =>
  copy.items[amount.startsWith("-") ? "leaves" : "enters"](
    formatAmount(unsignedAmount(amount), currency),
  );

const nextStep = ({ unexplained_amount: amount, currency }: FinanceReconciliation) =>
  amount === "0.00"
    ? copy.next.zero
    : copy.next[amount.startsWith("-") ? "less" : "more"](
        formatAmount(unsignedAmount(amount), currency),
      );

export function ReconciliationView({
  financeApi,
  membership,
  csrfToken,
  headingRef,
  reconciliationId,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  reconciliationId: string;
}) {
  const nextId = useId();
  const blocker = useFinanceBlocker();
  const [view, setView] = useState<View>("in_transit");
  const [page, setPage] = useState(1);
  const [chosenBy, setChosenBy] = useState(NOTHING);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const chosen = chosenBy[view];
  const choose = (next: Chosen) => setChosenBy((all) => ({ ...all, [view]: next }));
  useUnsavedChangesRegistry(
    "finance-reconciliation-marks",
    VIEWS.some((item) => chosenBy[item].size > 0),
  );

  const query = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "reconciliation", reconciliationId),
    queryFn: ({ signal }) => financeApi.getReconciliation(membership, reconciliationId, signal),
    // Another person may be working on it.
    staleTime: 0,
  });
  const reconciliation = query.data;
  const movements = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "reconciliation-movements",
      reconciliationId,
      view,
      page,
    ),
    enabled: reconciliation !== undefined,
    queryFn: ({ signal }) =>
      financeApi.listReconciliationMovements(
        membership,
        reconciliationId,
        { state: view, page },
        signal,
      ),
    staleTime: 0,
  });
  const bankState = useBankState(
    financeApi,
    membership,
    reconciliation?.status === "closed" ? reconciliation : undefined,
  );

  /** After a rejection only what can still be sent stays chosen. */
  async function keepWhatIsStillThere() {
    const kept = await Promise.all(
      VIEWS.map(async (state): Promise<Chosen> => {
        if (chosenBy[state].size === 0) return chosenBy[state];
        try {
          const now = await readPages((at) =>
            financeApi.listReconciliationMovements(membership, reconciliationId, {
              state,
              page: at,
            }),
          );
          const ids = new Set(now.map((item) => item.entry_id));
          return new Map([...chosenBy[state]].filter(([id]) => ids.has(id)));
        } catch {
          // Without an answer nothing is known to have gone: the server checks it again when sending.
          return chosenBy[state];
        }
      }),
    );
    setChosenBy({ in_transit: kept[0], marked: kept[1] });
  }

  const revise = (revision: number, change: ReconciliationChange, operationId: string) =>
    financeApi.reviseReconciliation(membership, csrfToken, reconciliationId, {
      operation_id: operationId,
      expected_revision: revision,
      ...change,
    });
  const action = useFinanceAction<Attempt>({
    membership,
    headingRef,
    conflictMessage: copy.conflict,
    run: async (attempt, operationId) => {
      if (attempt.kind === "revise") return revise(attempt.revision, attempt.change, operationId);
      const command = { operation_id: operationId, expected_revision: attempt.revision };
      if (attempt.kind === "discard") {
        return financeApi.discardReconciliation(membership, csrfToken, reconciliationId, command);
      }
      try {
        return await financeApi.closeReconciliation(
          membership,
          csrfToken,
          reconciliationId,
          command,
        );
      } catch (error) {
        throw error instanceof ApiRequestError && error.code === "not_reconciled"
          ? explainedConflict(copy.closure.notReconciled)
          : error;
      }
    },
    successNotice: (attempt) => attempt.notice,
    onApplied: (attempt) => {
      if (attempt.kind !== "revise") setChosenBy(NOTHING);
      else if (attempt.view) {
        const applied = attempt.view;
        setChosenBy((all) => ({ ...all, [applied]: new Map() }));
        setPage(1);
      }
    },
    onRejected: () => void keepWhatIsStillThere(),
  });

  const missing = query.error instanceof ApiRequestError && [404, 422].includes(query.error.status);
  const date = reconciliation ? formatCalendarDate(reconciliation.statement_date) : "";
  const canAct = hasCapability(membership, "finance.treasury");
  const open = reconciliation?.status === "open";
  const editing = open && canAct;
  const busy = action.pending || action.locked;
  const target = action.target;
  const reopening = reconciliation?.reopening;
  const { open: otherOpen, closed: lastClosed } = bankState.data ?? {};
  const laterClosed =
    reconciliation && lastClosed && lastClosed.statement_date > reconciliation.statement_date;

  const openDialog = (next: Dialog, trigger: HTMLElement) => {
    action.begin(trigger);
    setDialog(next);
  };
  const dialogProps = reconciliation && {
    reconciliation,
    run: (change: ReconciliationChange, operationId: string) =>
      revise(reconciliation.revision, change, operationId),
    onDone: (notice: string) => {
      setDialog(null);
      action.finish(notice);
      action.refresh();
    },
    onStale: () => {
      action.refresh();
      void keepWhatIsStillThere();
    },
    onClose: () => {
      setDialog(null);
      action.finish();
    },
  };

  const rows = movements.data?.data ?? [];
  const toggle = (movement: FinanceTreasuryMovement) => {
    const next = new Map(chosen);
    if (!next.delete(movement.entry_id)) next.set(movement.entry_id, movement.amount);
    choose(next);
  };
  const choosePage = () => {
    const next = new Map(chosen);
    for (const { entry_id, amount } of rows) {
      if (next.size < MAX_CHOSEN) next.set(entry_id, amount);
    }
    choose(next);
  };
  const columns = (
    currency: FinanceReconciliation["currency"],
  ): readonly DataTableColumn<FinanceTreasuryMovement>[] => [
    ...(editing
      ? [
          {
            key: "choose",
            header: text.choose,
            render: (movement: FinanceTreasuryMovement) => (
              <span className="catalog-checkbox">
                <input
                  type="checkbox"
                  aria-label={text.chooseOne(
                    movement.number,
                    formatCalendarDate(movement.entry_date),
                    moved(movement.amount, currency),
                  )}
                  checked={chosen.has(movement.entry_id)}
                  disabled={busy || (!chosen.has(movement.entry_id) && chosen.size >= MAX_CHOSEN)}
                  onChange={() => toggle(movement)}
                />
              </span>
            ),
          },
        ]
      : []),
    ...movementColumns(currency),
  ];

  return (
    <TreasuryFrame
      section="reconciliations"
      title={reconciliation ? copy.detailTitle(date) : copy.detailFallback}
      subtitle={reconciliation ? bankOf(reconciliation) : copy.subtitle}
      membership={membership}
      headingRef={headingRef}
    >
      <div className="actions">
        <Link to="/app/finanzas/caja/conciliaciones" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
      </div>
      {query.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !reconciliation ? (
        <StatePanel
          kind={missing ? "empty" : "error"}
          title={missing ? copy.missingTitle : es.finance.errors.read}
          description={missing ? copy.missingDescription : query.error?.message}
          onRetry={() => void query.refetch()}
        />
      ) : (
        <>
          <h2 className="sr-only">{copy.balance.title}</h2>
          <dl className="reconciliation-balance">
            {(
              [
                ["statement", reconciliation.statement_balance],
                ["book", reconciliation.book_balance],
                ["transit", reconciliation.in_transit_amount],
                ["items", reconciliation.items_amount],
                ["unexplained", reconciliation.unexplained_amount],
              ] as const
            ).map(([key, amount]) => (
              <div key={key}>
                <dt>{copy.balance[key]}</dt>
                <dd>
                  {key === "unexplained" ? (
                    <strong>{formatAmount(amount, reconciliation.currency)}</strong>
                  ) : (
                    formatAmount(amount, reconciliation.currency)
                  )}
                </dd>
              </div>
            ))}
          </dl>
          {action.feedback}
          <section className="editor" aria-label={copy.detailTitle(date)}>
            <dl className="context-details">
              <dt>{copy.columns.status}</dt>
              <dd>
                <ReconciliationState {...reconciliation} />
              </dd>
              <dt>{copy.openedBy}</dt>
              <dd>
                {formatCatalogActorLabel(
                  reconciliation.opened_by_user_id,
                  reconciliation.opened_by_name,
                )}
                , {formatCatalogInstant(reconciliation.opened_at)}
              </dd>
              {reconciliation.closed_by_user_id !== null && reconciliation.closed_at !== null && (
                <>
                  <dt>{copy.closedBy}</dt>
                  <dd>
                    {formatCatalogActorLabel(
                      reconciliation.closed_by_user_id,
                      reconciliation.closed_by_name,
                    )}
                    , {formatCatalogInstant(reconciliation.closed_at)}
                  </dd>
                </>
              )}
            </dl>
            <p className="help">{copy.balanceHelp}</p>
            {open ? (
              <p id={nextId}>
                <strong>{nextStep(reconciliation)}</strong>
              </p>
            ) : (
              <p>{reconciliation.status === "closed" ? copy.closedHelp : copy.discardedHelp}</p>
            )}
            {editing && (
              <div className="actions">
                <Button
                  disabled={busy}
                  onClick={(event) => openDialog("statement", event.currentTarget)}
                >
                  <Pencil aria-hidden="true" />
                  {copy.statement.edit}
                </Button>
              </div>
            )}
          </section>

          {reconciliation.status !== "discarded" && (
            <>
              <section className="editor" aria-label={text.title}>
                {editing && <p>{text.help}</p>}
                {/* biome-ignore lint/a11y/useSemanticElements: buttons that change a table, not fields of a form */}
                <div className="actions" role="group" aria-label={text.viewLabel}>
                  {VIEWS.map((item) => (
                    <Button
                      key={item}
                      aria-pressed={view === item}
                      variant={view === item ? "primary" : undefined}
                      onClick={() => {
                        setView(item);
                        setPage(1);
                      }}
                    >
                      {text.views[item](
                        item === "marked"
                          ? reconciliation.marked_count
                          : reconciliation.in_transit_count,
                      )}
                    </Button>
                  ))}
                </div>
                {editing && (
                  <>
                    <p className="reconciliation-chosen" role="status">
                      {chosen.size === 0
                        ? text.none
                        : text.chosen(
                            chosen.size,
                            formatAmount(sumAmounts([...chosen.values()]), reconciliation.currency),
                          )}
                      {chosen.size >= MAX_CHOSEN && ` · ${text.full}`}
                    </p>
                    <div className="actions">
                      <Button
                        variant="primary"
                        disabled={chosen.size === 0 || busy}
                        onClick={(event) => {
                          const ids = [...chosen.keys()];
                          action.runNow(
                            {
                              id: reconciliation.id,
                              revision: reconciliation.revision,
                              kind: "revise",
                              view,
                              change:
                                view === "marked"
                                  ? { unmark_entry_ids: ids }
                                  : { mark_entry_ids: ids },
                              notice: text.done[view](ids.length),
                            },
                            event.currentTarget,
                          );
                        }}
                      >
                        {view === "marked" ? (
                          <Undo2 aria-hidden="true" />
                        ) : (
                          <Check aria-hidden="true" />
                        )}
                        {text.submit[view](chosen.size)}
                      </Button>
                      <Button
                        disabled={busy || rows.length === 0 || chosen.size >= MAX_CHOSEN}
                        onClick={choosePage}
                      >
                        {text.choosePage}
                      </Button>
                      {chosen.size > 0 && (
                        <Button disabled={busy} onClick={() => choose(new Map())}>
                          {text.clear}
                        </Button>
                      )}
                    </div>
                  </>
                )}
              </section>
              <DataTable
                title={text.title}
                icon={<ArrowLeftRight aria-hidden="true" />}
                caption={text.caption[view]}
                columns={columns(reconciliation.currency)}
                rows={rows}
                getRowKey={(movement) => movement.entry_id}
                status={movements.isPending ? "loading" : movements.isError ? "error" : "ready"}
                emptyTitle={text.empty[view]}
                errorDescription={movements.error?.message}
                onRetry={() => void movements.refetch()}
                pagination={
                  movements.data
                    ? {
                        page: movements.data.page,
                        hasMore: movements.data.has_more,
                        onPageChange: setPage,
                        disabled: movements.isFetching,
                      }
                    : undefined
                }
              />
              <section className="editor" aria-label={copy.items.title}>
                <h2>{copy.items.title}</h2>
                <p>{copy.items.help}</p>
                {reconciliation.items.length === 0 ? (
                  <p>{copy.items.empty}</p>
                ) : (
                  <ul className="reconciliation-items">
                    {reconciliation.items.map((item, index) => {
                      const amount = moved(item.amount, reconciliation.currency);
                      return (
                        // biome-ignore lint/suspicious/noArrayIndexKey: two equal items are allowed and have no id
                        <li key={`${index}-${item.amount}-${item.reason}`}>
                          <span>
                            <strong>{amount}</strong>: {item.reason}
                          </span>
                          {editing && (
                            <Button
                              disabled={busy}
                              aria-label={copy.items.removeOne(amount, item.reason)}
                              onClick={(event) =>
                                action.request(
                                  {
                                    id: reconciliation.id,
                                    revision: reconciliation.revision,
                                    kind: "revise",
                                    change: {
                                      items: reconciliation.items.filter((_, at) => at !== index),
                                    },
                                    removing: copy.items.removeDescription(amount, item.reason),
                                    notice: copy.items.removed,
                                  },
                                  event.currentTarget,
                                )
                              }
                            >
                              <Trash2 aria-hidden="true" />
                              {copy.items.remove}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {editing &&
                  (reconciliation.items.length >= MAX_ITEMS ? (
                    <p>{copy.items.full}</p>
                  ) : (
                    <div className="actions">
                      <Button
                        disabled={busy}
                        onClick={(event) => openDialog("item", event.currentTarget)}
                      >
                        <Plus aria-hidden="true" />
                        {copy.items.add}
                      </Button>
                    </div>
                  ))}
              </section>
            </>
          )}

          {editing && (
            <section className="editor" aria-label={copy.closure.title}>
              <h2>{copy.closure.title}</h2>
              <p>{nextStep(reconciliation)}</p>
              <div className="actions">
                {(["close", "discard"] as const).map((kind) => (
                  <Button
                    key={kind}
                    variant={kind === "close" ? "primary" : undefined}
                    disabled={
                      busy || (kind === "close" && reconciliation.unexplained_amount !== "0.00")
                    }
                    aria-describedby={kind === "close" ? nextId : undefined}
                    onClick={(event) =>
                      action.request(
                        {
                          id: reconciliation.id,
                          revision: reconciliation.revision,
                          kind,
                          notice: copy.closure[kind === "close" ? "closed" : "discarded"],
                        },
                        event.currentTarget,
                      )
                    }
                  >
                    {kind === "close" ? (
                      <LockKeyhole aria-hidden="true" />
                    ) : (
                      <Trash2 aria-hidden="true" />
                    )}
                    {copy.closure[kind]}
                  </Button>
                ))}
              </div>
            </section>
          )}

          {(reopening || (reconciliation.status === "closed" && canAct)) && (
            <section className="editor" aria-label={copy.reopening.title}>
              <h2>{copy.reopening.title}</h2>
              {reopening && (
                <>
                  <p>
                    {copy.reopening[`${reopening.status}Help`]}{" "}
                    {reopening.status === "pending" && (
                      <Link to="/app/finanzas/aprobaciones">
                        {es.finance.receipts.reversal.seeApprovals}
                      </Link>
                    )}
                  </p>
                  <RequestDetails request={reopening} />
                </>
              )}
              {reconciliation.status === "closed" &&
                canAct &&
                reopening?.status !== "pending" &&
                (laterClosed ? (
                  <p>{copy.reopening.notLast(formatCalendarDate(lastClosed.statement_date))}</p>
                ) : otherOpen ? (
                  <p>{copy.reopening.otherOpen}</p>
                ) : (
                  <>
                    {!reopening && <p>{copy.reopening.hint}</p>}
                    <div className="actions">
                      <Button onClick={(event) => openDialog("reopening", event.currentTarget)}>
                        <LockKeyholeOpen aria-hidden="true" />
                        {copy.reopening.ask}
                      </Button>
                    </div>
                  </>
                ))}
            </section>
          )}

          {target && (
            <ConfirmDialog
              open
              onOpenChange={(next) => {
                if (!next && !action.pending) action.cancel();
              }}
              title={
                target.kind === "revise"
                  ? copy.items.removeTitle
                  : copy.closure[target.kind === "close" ? "closeTitle" : "discardTitle"]
              }
              description={
                target.kind === "revise"
                  ? (target.removing ?? "")
                  : target.kind === "close"
                    ? copy.closure.closeDescription(date)
                    : copy.closure.discardDescription
              }
              confirmLabel={
                target.kind === "revise" ? copy.items.remove : copy.closure[target.kind]
              }
              cancelLabel={es.catalog.actions.cancelForm}
              tone={target.kind === "close" ? "default" : "danger"}
              pending={action.pending}
              onConfirm={action.confirm}
            />
          )}
          {dialogProps && dialog === "statement" && <StatementDialog {...dialogProps} />}
          {dialogProps && dialog === "item" && <ItemDialog {...dialogProps} />}
          {dialogProps && dialog === "reopening" && (
            <ReasonDialog
              title={copy.reopening.dialogTitle(date)}
              description={copy.reopening.description}
              submitLabel={copy.reopening.submit}
              missingMessage={copy.reopening.reasonMissing}
              conflictMessage={copy.reopening.conflict}
              run={(reason, operationId) =>
                financeApi.requestBankReopening(membership, csrfToken, reconciliation.id, {
                  operation_id: operationId,
                  expected_revision: reconciliation.revision,
                  reason,
                })
              }
              onDone={() => dialogProps.onDone(copy.reopening.requested)}
              onStale={action.refresh}
              onClose={dialogProps.onClose}
            />
          )}
        </>
      )}
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </TreasuryFrame>
  );
}
