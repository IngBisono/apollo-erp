import type { FinanceCreditNoteListItem } from "../../api/finance-api";
import { es } from "../../i18n/es";

const copy = es.finance.credits;

type Note = Pick<
  FinanceCreditNoteListItem,
  "number" | "status" | "voids_invoice" | "invoice_number"
>;

/** A request has no number until it is approved, so it is called by what it asks for. */
export function creditNoteName(note: Note): string {
  if (note.number) return copy.numbered(note.number);
  return note.voids_invoice
    ? copy.voidRequest(note.invoice_number)
    : copy.creditRequest(note.invoice_number);
}

export function creditNoteState(note: Pick<Note, "status">) {
  return (
    <span className={note.status === "issued" ? "badge badge-active" : "badge badge-inactive"}>
      {copy.statuses[note.status]}
    </span>
  );
}
