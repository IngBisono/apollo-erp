import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { FileInput, Undo2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type {
  FinanceApi,
  FinanceApplication,
  FinanceInvoiceBalance,
  FinanceInvoiceDetail,
  FinanceReceipt,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FormDialog } from "../../components/FormDialog";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { formatCatalogActorLabel } from "../catalog/catalog-format";
import { useErrorFocus } from "../operations/use-error-focus";
import { todayInSantoDomingo } from "../reservations/santo-domingo-time";
import {
  compareAmounts,
  explainedConflict,
  fieldError,
  formatAmount,
  readAmount,
  readPages,
  subtractAmount,
  sumAmounts,
} from "./finance-helpers";
import { StatementLink } from "./finance-shared";
import { readObstacles } from "./posting-obstacles";
import { ReasonDialog } from "./ReasonDialog";

const copy = es.finance.applications;

type ActorProps = { financeApi: FinanceApi; membership: Membership; csrfToken: string };
/** The document on the screen: its applications are read by it, and it pays or is paid by the other kind. */
type Source =
  | { kind: "receipt"; receipt: FinanceReceipt }
  | { kind: "invoice"; invoice: FinanceInvoiceBalance };
/** What is left in one document, as it was seen when choosing it. */
type Side = { id: string; number: string; left: string; date: string };
type Pair = { receipt: Side; invoice: Side };
type Candidate = Side & { blocked: boolean };

const receiptSide = (receipt: FinanceReceipt): Candidate => ({
  id: receipt.id,
  number: receipt.number,
  left: receipt.unapplied_amount,
  date: receipt.receipt_date,
  blocked: receipt.reversal !== null,
});
const invoiceSide = (invoice: FinanceInvoiceBalance): Candidate => ({
  id: invoice.invoice_id,
  number: invoice.number,
  left: invoice.balance,
  date: invoice.invoice_date,
  blocked: false,
});

/** What a receipt paid, or what paid an invoice; asking to undo it, and applying what is left. */
export function Applications({
  financeApi,
  membership,
  csrfToken,
  source,
}: ActorProps & { source: Source }) {
  const queryClient = useQueryClient();
  const triggerRef = useRef<HTMLElement | null>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const [page, setPage] = useState(1);
  const [candidatePage, setCandidatePage] = useState(1);
  const [undoing, setUndoing] = useState<FinanceApplication | null>(null);
  const [applying, setApplying] = useState<Pair | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const { kind } = source;
  const other = kind === "receipt" ? "invoice" : "receipt";
  const own = kind === "receipt" ? receiptSide(source.receipt) : invoiceSide(source.invoice);
  const { currency, customer } = kind === "receipt" ? source.receipt : source.invoice;
  const money = (amount: string) => formatAmount(amount, currency);
  const canWrite = hasCapability(membership, "finance.receivable");
  const canApply = canWrite && !own.blocked && own.left !== "0.00";

  const applicationsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "applications", kind, own.id, page),
    queryFn: ({ signal }) =>
      financeApi.listApplications(membership, { [`${kind}_id`]: own.id, page }, signal),
    // Another person may have applied or decided meanwhile.
    staleTime: 0,
  });
  const applications = applicationsQuery.data?.data ?? [];
  const candidatesQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "application-candidates",
      kind,
      own.id,
      candidatePage,
    ),
    queryFn: async ({ signal }) => {
      const filters = {
        agency_id: customer.agency_id ?? undefined,
        reservation_id: customer.reservation_id ?? undefined,
        currency,
        page: candidatePage,
      };
      if (kind === "receipt") {
        const result = await financeApi.listInvoiceBalances(
          membership,
          { ...filters, status: "open" },
          signal,
        );
        return { ...result, data: result.data.map(invoiceSide) };
      }
      const result = await financeApi.listReceipts(
        membership,
        { ...filters, status: "registered", unapplied: "true" },
        signal,
      );
      return { ...result, data: result.data.map(receiptSide) };
    },
    enabled: canApply,
    staleTime: 0,
  });

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });
  const begin = (trigger: HTMLElement) => {
    triggerRef.current = trigger;
    setNotice("");
  };
  const returnFocus = () => window.setTimeout(() => triggerRef.current?.focus(), 0);

  const columns: readonly DataTableColumn<FinanceApplication>[] = [
    {
      key: "document",
      header: copy.columns[other],
      isRowHeader: true,
      render: (application) => {
        if (other === "invoice" && application.invoice_id !== null) {
          return (
            <Link
              to="/app/finanzas/facturas/$invoiceId"
              params={{ invoiceId: application.invoice_id }}
            >
              {application.invoice_number}
            </Link>
          );
        }
        if (other === "receipt" && application.receipt_id !== null) {
          return (
            <Link
              to="/app/finanzas/cobros/$receiptId"
              params={{ receiptId: application.receipt_id }}
            >
              {application.receipt_number}
            </Link>
          );
        }
        return copy.otherBranch[other];
      },
    },
    {
      key: "date",
      header: copy.columns.date,
      render: (application) => formatCalendarDate(application.application_date),
    },
    {
      key: "by",
      header: copy.columns.by,
      render: (application) =>
        formatCatalogActorLabel(application.applied_by_user_id, application.applied_by_name),
    },
    {
      key: "amount",
      header: copy.columns.amount,
      align: "right",
      className: "tabular-amount",
      render: (application) => money(application.amount),
    },
    {
      key: "applied",
      header: copy.columns.applied,
      align: "right",
      render: (application) => (
        <div className="place-name-cell application-left">
          <strong className="tabular-amount">{money(application.applied_amount)}</strong>
          {application.releases.map((release) => (
            <span key={release.id} className="help">
              {copy.released(money(release.amount), formatCalendarDate(release.release_date))}{" "}
              {copy.causes[release.cause]}{" "}
              <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: release.entry_id }}>
                {copy.releaseEntry(release.number)}
              </Link>
            </span>
          ))}
        </div>
      ),
    },
    ...(canWrite || applications.some((application) => application.pending_release_approval_id)
      ? [
          {
            key: "actions",
            header: es.finance.actions.column,
            align: "right" as const,
            render: (application: FinanceApplication) => {
              if (application.pending_release_approval_id) {
                return <Link to="/app/finanzas/aprobaciones">{copy.waiting}</Link>;
              }
              const document =
                other === "invoice" ? application.invoice_number : application.receipt_number;
              return (
                canWrite &&
                application.status === "applied" &&
                document !== null && (
                  <Button
                    aria-label={copy.undoOne(document)}
                    onClick={(event) => {
                      begin(event.currentTarget);
                      setUndoing(application);
                    }}
                  >
                    <Undo2 aria-hidden="true" />
                    {copy.undo}
                  </Button>
                )
              );
            },
          },
        ]
      : []),
  ];

  const candidateColumns: readonly DataTableColumn<Candidate>[] = [
    {
      key: "document",
      header: copy.columns[other],
      isRowHeader: true,
      render: (candidate) => candidate.number,
    },
    {
      key: "date",
      header: copy.columns.date,
      render: (candidate) => formatCalendarDate(candidate.date),
    },
    {
      key: "left",
      header: copy.columns.left[other],
      align: "right",
      className: "tabular-amount",
      render: (candidate) => money(candidate.left),
    },
    {
      key: "actions",
      header: es.finance.actions.column,
      align: "right",
      render: (candidate) =>
        candidate.blocked ? (
          <span className="help">{copy.waitsReversal}</span>
        ) : (
          <Button
            aria-label={copy.applyOne(candidate.number)}
            onClick={(event) => {
              begin(event.currentTarget);
              setApplying(
                kind === "receipt"
                  ? { receipt: own, invoice: candidate }
                  : { receipt: candidate, invoice: own },
              );
            }}
          >
            <FileInput aria-hidden="true" />
            {copy.apply}
          </Button>
        ),
    },
  ];

  const hidden = applications.some(
    (application) => application.receipt_id === null || application.invoice_id === null,
  );
  const pagination = (
    query: typeof applicationsQuery | typeof candidatesQuery,
    onPageChange: (page: number) => void,
  ) =>
    query.data && (query.data.has_more || query.data.page > 1)
      ? {
          page: query.data.page,
          hasMore: query.data.has_more,
          onPageChange,
          disabled: query.isFetching,
        }
      : undefined;
  return (
    <>
      {notice && (
        <p ref={noticeRef} tabIndex={-1} className="status lab-notice" role="status">
          {notice}
        </p>
      )}
      {hidden && <p className="status lab-notice">{copy.otherBranchHelp}</p>}
      <DataTable
        title={copy.title[kind]}
        icon={<FileInput aria-hidden="true" />}
        caption={copy.caption[kind]}
        columns={columns}
        rows={applications}
        getRowKey={(application) => application.id}
        status={
          applicationsQuery.isPending ? "loading" : applicationsQuery.isError ? "error" : "ready"
        }
        loadingTitle={copy.loading}
        emptyTitle={copy.empty[kind]}
        errorDescription={applicationsQuery.error?.message}
        onRetry={() => void applicationsQuery.refetch()}
        pagination={pagination(applicationsQuery, setPage)}
      />
      {canApply && (
        <>
          <p className="help">{copy.candidatesHelp[kind]}</p>
          <DataTable
            title={copy.candidates[kind]}
            icon={<FileInput aria-hidden="true" />}
            caption={copy.candidatesHelp[kind]}
            columns={candidateColumns}
            rows={candidatesQuery.data?.data ?? []}
            getRowKey={(candidate) => candidate.id}
            status={
              candidatesQuery.isPending ? "loading" : candidatesQuery.isError ? "error" : "ready"
            }
            loadingTitle={copy.loading}
            emptyTitle={copy.noCandidates[kind]}
            errorDescription={candidatesQuery.error?.message}
            onRetry={() => void candidatesQuery.refetch()}
            pagination={pagination(candidatesQuery, setCandidatePage)}
          />
        </>
      )}
      {applying && (
        <ApplyDialog
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          pair={applying}
          currency={currency}
          onStale={refresh}
          onApplied={(amount) => {
            setApplying(null);
            setPage(1);
            setCandidatePage(1);
            setNotice(
              copy.applied(money(amount), applying.receipt.number, applying.invoice.number),
            );
            refresh();
          }}
          onClose={() => {
            setApplying(null);
            returnFocus();
          }}
        />
      )}
      {undoing && (
        <ReasonDialog
          title={copy.undoTitle(undoing.receipt_number ?? "", undoing.invoice_number ?? "")}
          description={copy.undoDescription}
          submitLabel={copy.undoSubmit}
          missingMessage={copy.undoReason}
          conflictMessage={copy.undoConflict}
          run={(reason, operationId) =>
            financeApi.requestApplicationRelease(membership, csrfToken, undoing.id, {
              operation_id: operationId,
              expected_revision: undoing.revision,
              reason,
            })
          }
          onDone={() => {
            setUndoing(null);
            setNotice(copy.undoRequested);
            refresh();
          }}
          onStale={refresh}
          onClose={() => {
            setUndoing(null);
            returnFocus();
          }}
        >
          <p>{copy.undoEffect(money(undoing.applied_amount))}</p>
        </ReasonDialog>
      )}
    </>
  );
}

const amountField = new Set(["amount"] as const);

/** How much is applied, with what is left in both documents before and after. */
function ApplyDialog({
  financeApi,
  membership,
  csrfToken,
  pair: { receipt, invoice },
  currency,
  onApplied,
  onStale,
  onClose,
}: ActorProps & {
  pair: Pair;
  currency: "DOP" | "USD";
  onApplied: (amount: string) => void;
  onStale: () => void;
  onClose: () => void;
}) {
  const text = copy.dialog;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [rejected, setRejected] = useState(false);
  const max = compareAmounts(receipt.left, invoice.left) < 0 ? receipt.left : invoice.left;
  const money = (amount: string) => formatAmount(amount, currency);
  const mutation = useMutation({
    mutationFn: (vars: { amount: string; operationId: string }) =>
      financeApi.applyReceipt(membership, csrfToken, receipt.id, {
        operation_id: vars.operationId,
        expected_revision: 0,
        invoice_id: invoice.id,
        amount: vars.amount,
      }),
  });
  const controller = useServerValidatedForm<{ amount: string }, { amount: string }, string>({
    defaultValues: { amount: "" },
    allowedFields: amountField,
    prepareCommandPayload: ({ amount }) => {
      const read = readAmount(amount);
      if ("error" in read) throw fieldError("amount", read.error);
      if (compareAmounts(read.value, max) > 0) {
        throw fieldError("amount", text.tooMuch(money(max)));
      }
      return read.value;
    },
    onSubmitCommand: async (amount, operationId) => {
      try {
        return await mutation.mutateAsync({ amount, operationId });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 409) throw error;
        // It is posted today, or on the day of the latest document if that one is later.
        const day = [todayInSantoDomingo(), receipt.date, invoice.date].sort().at(-1) ?? "";
        const closed =
          error.code === "period_not_open" ||
          (await readObstacles(financeApi, membership, { day, currency: "DOP" }).catch(() => []))
            .length > 0;
        if (closed) throw explainedConflict(text.periodClosed);
        setRejected(true);
        onStale();
        throw explainedConflict(text.conflict);
      }
    },
    onSuccess: ({ amount }) => onApplied(amount),
  });
  const { errors, submitCount } = controller.form.formState;
  const bodyRef = useErrorFocus<HTMLDivElement>(submitCount);
  const field = controller.form.register("amount");
  const typed = readAmount(controller.form.watch("amount"));
  const amount = "value" in typed && compareAmounts(typed.value, max) <= 0 ? typed.value : null;
  const close = () => {
    // An unconfirmed attempt may have been registered.
    if (controller.uncertain) onStale();
    onClose();
  };
  const side = (label: string, left: string): ReactNode => (
    <div>
      <dt>{label}</dt>
      <dd>
        {text.now} <span className="tabular-amount">{money(left)}</span>
      </dd>
      <dd>
        {text.after}{" "}
        <strong className="tabular-amount">
          {amount ? money(subtractAmount(left, amount)) : "—"}
        </strong>
      </dd>
    </div>
  );

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={text.title(receipt.number, invoice.number)}
      description={text.description}
      pending={controller.pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        inputRef.current?.focus();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div ref={bodyRef}>
        <ValidatedForm controller={controller} className="story-stack">
          <div className="field">
            <FormField
              label={text.amount}
              required
              inputMode="decimal"
              autoComplete="off"
              className="amount-input"
              disabled={controller.pending || rejected}
              hint={text.hint(money(max))}
              error={errors.amount?.message}
              {...field}
              ref={(node) => {
                field.ref(node);
                inputRef.current = node;
              }}
            />
            <div className="actions">
              <Button
                disabled={controller.pending || rejected}
                onClick={() => {
                  controller.form.setValue("amount", max, { shouldDirty: true });
                  controller.form.clearErrors("amount");
                }}
              >
                {text.useMax(money(max))}
              </Button>
            </div>
          </div>
          <dl className="application-balance" aria-live="polite">
            {side(text.receiptLeft(receipt.number), receipt.left)}
            {side(text.invoiceLeft(invoice.number), invoice.left)}
          </dl>
          <div className="actions dialog-actions">
            <Button onClick={close} disabled={controller.pending}>
              {rejected ? es.finance.actions.close : es.catalog.actions.cancelForm}
            </Button>
            {!rejected && (
              <Button
                type="submit"
                variant="primary"
                pending={controller.pending}
                pendingLabel={es.patterns.form.submitting}
              >
                {text.submit}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}

/** What is left to collect of an invoice, and why a credit note may have freed money already collected. */
export function InvoiceBalance({
  invoice,
  ...actor
}: ActorProps & { invoice: Pick<FinanceInvoiceDetail, "id"> }) {
  const { financeApi, membership } = actor;
  const text = copy.balance;
  const balanceQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoice-balance", invoice.id),
    queryFn: async ({ signal }) => {
      const { data } = await financeApi.listInvoiceBalances(
        membership,
        { invoice_id: invoice.id },
        signal,
      );
      if (!data[0]) throw new Error(text.error);
      return data[0];
    },
    staleTime: 0,
  });
  const balance = balanceQuery.data;
  // Only a credited invoice may have had money freed by a note.
  const freedQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoice-freed", invoice.id),
    queryFn: async ({ signal }) => {
      const applications = await readPages((page) =>
        financeApi.listApplications(membership, { invoice_id: invoice.id, page }, signal),
      );
      const releases = applications
        .flatMap((application) => application.releases)
        .filter((release) => release.cause === "credit_note");
      if (releases.length === 0) return [];
      const notes = await readPages((page) =>
        financeApi.listCreditNotes(membership, { invoice_id: invoice.id, page }, signal),
      );
      return notes.flatMap((note) => {
        const amounts = releases
          .filter((release) => release.approval_id === note.approval_id)
          .map((release) => release.amount);
        return amounts.length > 0
          ? [{ id: note.id, number: note.number ?? "", amount: sumAmounts(amounts) }]
          : [];
      });
    },
    enabled: balance !== undefined && balance.credited_amount !== "0.00",
    staleTime: 0,
  });

  if (!balance) {
    return balanceQuery.isPending ? (
      <StatePanel kind="loading" title={text.loading} />
    ) : (
      <StatePanel
        kind="error"
        title={text.error}
        description={balanceQuery.error?.message}
        onRetry={() => void balanceQuery.refetch()}
      />
    );
  }
  const money = (amount: string) => formatAmount(amount, balance.currency);
  return (
    <>
      <section className="editor" aria-label={text.title}>
        <h2>{text.title}</h2>
        <dl className="context-details amounts">
          <dt>{text.total}</dt>
          <dd>{money(balance.total_amount)}</dd>
          <dt>{text.credited}</dt>
          <dd>{money(balance.credited_amount)}</dd>
          <dt>{text.applied}</dt>
          <dd>{money(balance.applied_amount)}</dd>
          <dt>{text.pending}</dt>
          <dd>
            <strong>{money(balance.balance)}</strong>
          </dd>
          <dt>{text.dueDate}</dt>
          <dd>{formatCalendarDate(balance.due_date)}</dd>
          {balance.status === "open" && (
            <>
              <dt>{text.daysOverdue}</dt>
              <dd>{es.finance.receivable.balances.daysOverdue(balance.days_overdue)}</dd>
            </>
          )}
        </dl>
        {balance.status === "settled" && <p>{text.settled}</p>}
        {freedQuery.data?.map((note) => (
          <p key={note.id}>
            {text.freed(money(note.amount))}{" "}
            <Link to="/app/finanzas/notas/$noteId" params={{ noteId: note.id }}>
              {text.seeNote(note.number)}
            </Link>
          </p>
        ))}
        <p>
          <StatementLink customer={balance.customer} currency={balance.currency} />
        </p>
      </section>
      <Applications {...actor} source={{ kind: "invoice", invoice: balance }} />
    </>
  );
}
