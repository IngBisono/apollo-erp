import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, CircleAlert, FileMinus, ReceiptText } from "lucide-react";
import type { RefObject } from "react";
import type { FinanceApi, FinanceCreditNoteListItem } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { FINANCE_STATUSES, type FinanceUrlSearch } from "../../lib/url-filters";
import { formatCatalogActorLabel, formatCatalogInstant } from "../catalog/catalog-format";
import { useApprovalDecision } from "./approval-decision";
import { creditNoteName, creditNoteState } from "./credit-helpers";
import { DocumentDownload } from "./DocumentDownload";
import { formatAmount, formatExchangeRate, fortnightOf } from "./finance-helpers";
import { FinancePageFrame, PagedTable } from "./finance-shared";
import { invoiceLineColumns } from "./InvoicePreview";

const copy = es.finance.credits;
const preview = es.finance.billing.preview;

type Search = FinanceUrlSearch<"credits">;
type ViewProps = {
  financeApi: FinanceApi;
  membership: Membership;
  headingRef?: RefObject<HTMLHeadingElement | null>;
};

const customerOf = ({ customer }: FinanceCreditNoteListItem) =>
  customer.type === "holder" ? preview.direct(customer.name) : customer.name;

const columns: readonly DataTableColumn<FinanceCreditNoteListItem>[] = [
  {
    key: "what",
    header: copy.columns.what,
    isRowHeader: true,
    render: (note) => (
      <Link to="/app/finanzas/notas/$noteId" params={{ noteId: note.id }}>
        {creditNoteName(note)}
      </Link>
    ),
  },
  { key: "status", header: copy.columns.status, render: creditNoteState },
  {
    key: "invoice",
    header: copy.columns.invoice,
    render: (note) => (
      <Link to="/app/finanzas/facturas/$invoiceId" params={{ invoiceId: note.invoice_id }}>
        {note.invoice_number}
      </Link>
    ),
  },
  { key: "customer", header: copy.columns.customer, render: customerOf },
  {
    key: "requested",
    header: copy.columns.requested,
    render: (note) => (
      <div className="place-name-cell">
        <span>{formatCatalogActorLabel(note.requested_by_user_id, note.requested_by_name)}</span>
        <span className="help">{formatCatalogInstant(note.requested_at)}</span>
      </div>
    ),
  },
  {
    key: "total",
    header: copy.columns.total,
    align: "right",
    className: "tabular-amount",
    render: (note) => formatAmount(note.total_amount, note.currency),
  },
];

export function CreditNotesView({
  financeApi,
  membership,
  headingRef,
  search,
  onSearchChange,
}: ViewProps & { search: Search; onSearchChange: (next: Search) => void }) {
  const status = search.status === "all" ? undefined : search.status;
  const notesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "credit-notes", status, search.page),
    queryFn: ({ signal }) =>
      financeApi.listCreditNotes(membership, { status, page: search.page }, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });

  return (
    <FinancePageFrame current="credits" membership={membership} headingRef={headingRef}>
      <p className="status lab-notice">
        {es.finance.invoices.internalNotice}
        {membership.scope.branch_id !== null && ` ${copy.branchNotice}`}
      </p>
      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={FINANCE_STATUSES.credits.map((value) => ({
          value,
          label: value === "all" ? es.finance.filters.all : copy.statuses[value],
        }))}
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({ ...search, status: next.status as Search["status"], page: next.page })
        }
        onClearAll={() => onSearchChange({ ...search, status: "all", page: 1 })}
      />
      <DataTable
        title={copy.tableTitle}
        icon={<FileMinus aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={notesQuery.data?.data ?? []}
        getRowKey={(note) => note.id}
        status={notesQuery.isPending ? "loading" : notesQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={status ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={status ? undefined : copy.emptyDescription}
        errorDescription={notesQuery.error?.message}
        onRetry={() => void notesQuery.refetch()}
        pagination={
          notesQuery.data
            ? {
                page: notesQuery.data.page,
                hasMore: notesQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: notesQuery.isFetching,
              }
            : undefined
        }
      />
    </FinancePageFrame>
  );
}

/** The whole note, before and after the decision. A second person only decides from here. */
export function CreditNoteDetailView({
  financeApi,
  membership,
  csrfToken,
  userId,
  headingRef,
  noteId,
}: ViewProps & { csrfToken: string; userId: number; noteId: string }) {
  const noteQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "credit-note", noteId),
    queryFn: ({ signal }) => financeApi.getCreditNote(membership, noteId, signal),
    // Another person may have decided, or opened or closed the month.
    staleTime: 0,
  });
  const decision = useApprovalDecision({
    financeApi,
    membership,
    csrfToken,
    userId,
    headingRef,
    conflictMessage: copy.decisionConflict,
  });
  const note = noteQuery.data;
  const missing =
    noteQuery.error instanceof ApiRequestError && [404, 422].includes(noteQuery.error.status);
  const pending = note?.status === "pending";

  return (
    <FinancePageFrame
      current="credits"
      title={note ? creditNoteName(note) : copy.detailFallback}
      membership={membership}
      headingRef={headingRef}
    >
      <p className="status lab-notice">{note?.notice ?? es.finance.invoices.internalNotice}</p>
      <div className="actions">
        <Link to="/app/finanzas/notas" className="button-link">
          <ArrowLeft aria-hidden="true" />
          {copy.back}
        </Link>
        {note?.status === "issued" && note.number && (
          <DocumentDownload
            kind="nota-de-credito"
            number={note.number}
            request={(body) => financeApi.downloadCreditNote(membership, csrfToken, note.id, body)}
          />
        )}
      </div>
      {decision.feedback}
      {noteQuery.isPending ? (
        <StatePanel kind="loading" title={copy.loadingDetail} />
      ) : !note ? (
        <StatePanel
          kind={missing ? "empty" : "error"}
          title={missing ? copy.missingTitle : es.finance.errors.read}
          description={missing ? copy.missingDescription : noteQuery.error?.message}
          onRetry={() => void noteQuery.refetch()}
        />
      ) : (
        <>
          <section className="editor" aria-label={copy.summary}>
            <dl className="context-details">
              <dt>{copy.columns.status}</dt>
              <dd>{creditNoteState(note)}</dd>
              <dt>{copy.effect}</dt>
              <dd>{note.voids_invoice ? copy.effects.void : copy.effects.credit}</dd>
              <dt>{copy.columns.invoice}</dt>
              <dd>
                <Link
                  to="/app/finanzas/facturas/$invoiceId"
                  params={{ invoiceId: note.invoice_id }}
                >
                  {note.invoice_number}
                </Link>
                {`, ${formatCalendarDate(note.invoice_date)}`}
              </dd>
              <dt>{copy.columns.customer}</dt>
              <dd>{customerOf(note)}</dd>
              <dt>{preview.branch}</dt>
              <dd>{note.branch_id ?? preview.severalBranches}</dd>
              <dt>{es.finance.reason.label}</dt>
              <dd>{note.reason}</dd>
              <dt>{copy.columns.requested}</dt>
              <dd>
                {formatCatalogActorLabel(note.requested_by_user_id, note.requested_by_name)},{" "}
                {formatCatalogInstant(note.requested_at)}
              </dd>
              {note.decided_by_user_id !== null && note.decided_at !== null && (
                <>
                  <dt>{copy.decidedBy}</dt>
                  <dd>
                    {formatCatalogActorLabel(note.decided_by_user_id, note.decided_by_name)},{" "}
                    {formatCatalogInstant(note.decided_at)}
                  </dd>
                </>
              )}
              {note.note_date && (
                <>
                  <dt>{copy.date}</dt>
                  <dd>{formatCalendarDate(note.note_date)}</dd>
                </>
              )}
              {note.entry_id && (
                <>
                  <dt>{es.finance.invoices.entry}</dt>
                  <dd>
                    <Link to="/app/finanzas/asientos/$entryId" params={{ entryId: note.entry_id }}>
                      {note.number}
                    </Link>
                  </dd>
                </>
              )}
              <dt>{preview.base}</dt>
              <dd>{formatAmount(note.base_amount, note.currency)}</dd>
              <dt>{preview.tax}</dt>
              <dd>
                {preview.exempt} ({formatAmount(note.tax_amount, note.currency)})
              </dd>
              <dt>{copy.columns.total}</dt>
              <dd>
                <strong>{formatAmount(note.total_amount, note.currency)}</strong>
              </dd>
              {note.rate && (
                <>
                  <dt>{es.finance.entries.rate}</dt>
                  <dd>{copy.rateOfInvoice(formatExchangeRate(note.rate))}</dd>
                </>
              )}
            </dl>
            {note.status === "issued" && (
              <p>
                {copy.issuedHelp}{" "}
                <Link
                  to="/app/finanzas/por-facturar"
                  search={{
                    status: "all",
                    from: fortnightOf(note.lines[0].service_date),
                    to: "",
                    journal: "",
                    page: 1,
                  }}
                >
                  {copy.seeBilling}
                </Link>
              </p>
            )}
            {note.status === "rejected" && <p>{copy.rejectedHelp}</p>}
          </section>
          {pending && (
            <section className="editor" aria-label={copy.decisionTitle}>
              <h2>{copy.decisionTitle}</h2>
              {note.obstacles.length > 0 && (
                <>
                  <p>{copy.obstaclesTitle}</p>
                  <ul className="finance-obstacles">
                    {note.obstacles.map((obstacle) => (
                      <li key={obstacle}>
                        <CircleAlert aria-hidden="true" />
                        <span>{copy.obstacles[obstacle]}</span>
                        {obstacle === "period_not_open" && (
                          <Link to="/app/finanzas/meses">{preview.steps.period_not_open}</Link>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p>{copy.pendingHelp}</p>
              {note.rate && <p>{copy.rateHelp}</p>}
              {decision.controls(
                {
                  id: note.approval_id,
                  revision: note.approval_revision,
                  status: "pending",
                  reason: note.reason,
                  requested_by_user_id: note.requested_by_user_id,
                  requested_by_name: note.requested_by_name,
                  what: copy.decisionOf(
                    creditNoteName(note),
                    formatAmount(note.total_amount, note.currency),
                    customerOf(note),
                  ),
                },
                { blocked: note.obstacles.length > 0 },
              )}
            </section>
          )}
          <PagedTable
            title={copy.services}
            icon={<ReceiptText aria-hidden="true" />}
            caption={copy.servicesCaption}
            columns={invoiceLineColumns(membership, note.currency)}
            rows={note.lines}
            getRowKey={(line) => line.service_id}
            status="ready"
            emptyTitle={preview.noLines}
          />
        </>
      )}
      {decision.dialog}
    </FinancePageFrame>
  );
}
