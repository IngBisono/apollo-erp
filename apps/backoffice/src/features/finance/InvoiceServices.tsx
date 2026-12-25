import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { FileMinus, ReceiptText } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { FinanceApi, FinanceInvoiceDetail } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import type { DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { creditNoteName, creditNoteState } from "./credit-helpers";
import { formatAmount, readPages, sumAmounts } from "./finance-helpers";
import { PagedTable, ROWS_PER_PAGE } from "./finance-shared";
import { invoiceLineColumns } from "./InvoicePreview";
import { ReasonDialog } from "./ReasonDialog";

const copy = es.finance.credits.request;
const invoices = es.finance.invoices;

type Line = FinanceInvoiceDetail["lines"][number];
type ActorProps = { financeApi: FinanceApi; membership: Membership };

/** Services named one by one in the confirmation; the others stay marked in the table behind it. */
const NAMED = 5;

/** The notes of an invoice and which one holds each service. Only the notes say it: the invoice never changes. */
function useInvoiceNotes({ financeApi, membership }: ActorProps, invoiceId: string) {
  return useQuery({
    queryKey: scopedQueryKey(membership, "finance", "invoice-notes", invoiceId),
    queryFn: async ({ signal }) => {
      const notes = await readPages((page) =>
        financeApi.listCreditNotes(membership, { invoice_id: invoiceId, page }, signal),
      );
      const holding = await Promise.all(
        notes
          .filter((note) => note.status !== "rejected")
          .map((note) => financeApi.getCreditNote(membership, note.id, signal)),
      );
      // An issued note wins over a request for the same service, which can no longer be approved.
      holding.sort(
        (one, other) => Number(one.status === "issued") - Number(other.status === "issued"),
      );
      return {
        notes,
        byService: new Map(
          holding.flatMap((note) => note.lines.map((line) => [line.service_id, note] as const)),
        ),
      };
    },
    // Another person may have decided meanwhile.
    staleTime: 0,
  });
}

/** The services of an issued invoice, the notes that credited them, and asking for another one. */
export function InvoiceServices({
  financeApi,
  membership,
  csrfToken,
  invoice,
  serviceId,
}: ActorProps & {
  csrfToken: string;
  invoice: FinanceInvoiceDetail;
  /** Service that arrives chosen, from the changes after invoicing. */
  serviceId?: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const hintId = useId();
  const triggerRef = useRef<HTMLElement | null>(null);
  const [chosen, setChosen] = useState<readonly string[]>(serviceId ? [serviceId] : []);
  const [asking, setAsking] = useState<{ lines: readonly Line[]; kept: readonly Line[] } | null>(
    null,
  );
  const [page, setPage] = useState(() => {
    const position = invoice.lines.findIndex((line) => line.service_id === serviceId);
    return Math.floor(Math.max(position, 0) / ROWS_PER_PAGE) + 1;
  });
  const notesQuery = useInvoiceNotes({ financeApi, membership }, invoice.id);
  const { notes = [], byService } = notesQuery.data ?? {};

  const canAsk = hasCapability(membership, "finance.invoice");
  const money = (lines: readonly Line[]) =>
    formatAmount(sumAmounts(lines.map((line) => line.total_amount)), invoice.currency);
  const noteOf = (line: Line) => byService?.get(line.service_id);
  const left = byService ? invoice.lines.filter((line) => noteOf(line)?.status !== "issued") : [];
  const free = left.filter((line) => !noteOf(line));
  const chosenLines = free.filter((line) => chosen.includes(line.service_id));
  const waiting = left.length > free.length;

  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });

  const ask = (lines: readonly Line[], trigger: HTMLElement) => {
    triggerRef.current = trigger;
    setAsking({ lines, kept: left.filter((line) => !lines.includes(line)) });
  };

  const columns: readonly DataTableColumn<Line>[] = [
    ...(canAsk && free.length > 0
      ? [
          {
            key: "choose",
            header: es.finance.billing.list.choose,
            render: (line: Line) =>
              noteOf(line) ? (
                es.finance.billing.groups.none
              ) : (
                <span className="catalog-checkbox">
                  <input
                    type="checkbox"
                    aria-label={es.finance.billing.list.chooseOne(
                      line.reservation_code,
                      formatCalendarDate(line.service_date),
                      line.description,
                    )}
                    aria-describedby={hintId}
                    checked={chosen.includes(line.service_id)}
                    onChange={() =>
                      setChosen((current) =>
                        current.includes(line.service_id)
                          ? current.filter((id) => id !== line.service_id)
                          : [...current, line.service_id],
                      )
                    }
                  />
                </span>
              ),
          },
        ]
      : []),
    ...invoiceLineColumns(membership, invoice.currency),
    ...(byService && byService.size > 0
      ? [
          {
            key: "note",
            header: copy.noteColumn,
            render: (line: Line) => {
              const note = noteOf(line);
              return note ? (
                <Link to="/app/finanzas/notas/$noteId" params={{ noteId: note.id }}>
                  {note.number ? copy.creditedWith(note.number) : copy.waitingLine}
                </Link>
              ) : (
                copy.notCredited
              );
            },
          },
        ]
      : []),
  ];

  const all = asking?.kept.length === 0;
  return (
    <>
      {notesQuery.isError && (
        <StatePanel
          kind="error"
          title={copy.unknown}
          description={notesQuery.error.message}
          onRetry={() => void notesQuery.refetch()}
        />
      )}
      {notes.length > 0 && (
        <PagedTable
          title={copy.notesTitle}
          icon={<FileMinus aria-hidden="true" />}
          caption={copy.notesCaption}
          columns={[
            {
              key: "note",
              header: es.finance.credits.columns.what,
              isRowHeader: true,
              render: (note) => (
                <Link to="/app/finanzas/notas/$noteId" params={{ noteId: note.id }}>
                  {creditNoteName(note)}
                </Link>
              ),
            },
            {
              key: "status",
              header: es.finance.credits.columns.status,
              render: creditNoteState,
            },
            {
              key: "total",
              header: es.finance.credits.columns.total,
              align: "right",
              className: "tabular-amount",
              render: (note) => formatAmount(note.total_amount, note.currency),
            },
          ]}
          rows={notes}
          getRowKey={(note) => note.id}
          status="ready"
          emptyTitle={es.finance.credits.emptyTitle}
        />
      )}
      {canAsk && byService && (
        <section className="editor" aria-label={copy.title}>
          <h2>{copy.title}</h2>
          {left.length === 0 ? (
            <p>{copy.nothingLeft}</p>
          ) : (
            <>
              <p id={hintId}>{copy.hint}</p>
              {waiting && <p>{copy.waitingHint}</p>}
              {chosenLines.length > 0 && (
                <p role="status">
                  <strong>{copy.chosen(chosenLines.length, money(chosenLines))}</strong>
                </p>
              )}
              <div className="actions">
                <Button
                  variant="primary"
                  disabled={chosenLines.length === 0}
                  onClick={(event) => ask(chosenLines, event.currentTarget)}
                >
                  <FileMinus aria-hidden="true" />
                  {copy.credit}
                </Button>
                <Button disabled={waiting} onClick={(event) => ask(left, event.currentTarget)}>
                  {copy.void}
                </Button>
              </div>
            </>
          )}
        </section>
      )}
      <PagedTable
        title={invoices.services}
        icon={<ReceiptText aria-hidden="true" />}
        caption={invoices.servicesCaption}
        columns={columns}
        rows={invoice.lines}
        getRowKey={(line) => line.service_id}
        page={page}
        onPageChange={setPage}
        status="ready"
        emptyTitle={es.finance.billing.preview.noLines}
      />
      {asking && (
        <ReasonDialog
          title={all ? copy.voidTitle(invoice.number) : copy.creditTitle(invoice.number)}
          description={copy.description}
          submitLabel={all ? copy.submitVoid : copy.submitCredit}
          missingMessage={copy.reasonMissing}
          conflictMessage={copy.conflict}
          run={(reason, operationId) =>
            financeApi.requestCreditNote(membership, csrfToken, {
              operation_id: operationId,
              expected_revision: 0,
              invoice_id: invoice.id,
              reason,
              // The chosen ones go by name even when they are all: nothing unseen is ever credited.
              service_ids: asking.lines.map((line) => line.service_id),
            })
          }
          onDone={(note) => {
            refresh();
            void navigate({ to: "/app/finanzas/notas/$noteId", params: { noteId: note.id } });
          }}
          onStale={refresh}
          onClose={() => {
            setAsking(null);
            window.setTimeout(() => triggerRef.current?.focus(), 0);
          }}
        >
          <dl className="context-details">
            <dt>{copy.credited}</dt>
            <dd>
              <strong>{copy.amountOf(money(asking.lines), asking.lines.length)}</strong>
              <ul className="catalog-change-list">
                {asking.lines.slice(0, NAMED).map((line) => (
                  <li key={line.service_id}>
                    {copy.line(
                      line.reservation_code,
                      line.holder_name,
                      formatAmount(line.total_amount, invoice.currency),
                    )}
                  </li>
                ))}
                {asking.lines.length > NAMED && <li>{copy.more(asking.lines.length - NAMED)}</li>}
              </ul>
            </dd>
            <dt>{copy.kept}</dt>
            <dd>
              {all ? copy.keptNothing : copy.amountOf(money(asking.kept), asking.kept.length)}
            </dd>
          </dl>
        </ReasonDialog>
      )}
    </>
  );
}
