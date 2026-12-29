import type {
  FinanceApprovalListItem,
  FinanceBoxId,
  FinanceReconciliation,
  FinanceTreasuryRequest,
} from "../src/api/finance-api";
import type { BoxMovement, TreasuryTools } from "./treasury-fixture";

/** Synthetic bank reconciliations: every figure comes from the movements, as in the server. */
export type Sheet = Pick<
  FinanceReconciliation,
  | "id"
  | "status"
  | "revision"
  | "branch_id"
  | "currency"
  | "statement_date"
  | "statement_balance"
  | "items"
  | "opened_by_user_id"
  | "opened_by_name"
  | "opened_at"
  | "closed_by_user_id"
  | "closed_by_name"
  | "closed_at"
  | "reopening"
> & {
  entry_ids: readonly string[];
  /** What it had when it was closed. */
  closed?: { book: number; transit: readonly string[] };
};

const cents = (amount: string) => Number(amount.replace(".", ""));
const written = (value: number) => (value / 100).toFixed(2);

export const sheet = (index: number, patch: Partial<Sheet> = {}): Sheet => ({
  id: `77777777-0000-4000-8000-${String(index).padStart(12, "0")}`,
  status: "open",
  revision: 1,
  branch_id: "puj-01",
  currency: "DOP",
  statement_date: "2026-12-24",
  statement_balance: "0.00",
  items: [],
  entry_ids: [],
  opened_by_user_id: 7,
  opened_by_name: "Teresa Sintética",
  opened_at: "2026-12-25T13:00:00+00:00",
  closed_by_user_id: null,
  closed_by_name: null,
  closed_at: null,
  reopening: null,
  ...patch,
});

export const closedSheet = (index: number, patch: Partial<Sheet> = {}): Sheet =>
  sheet(index, {
    status: "closed",
    revision: 2,
    statement_date: "2026-11-30",
    closed_by_user_id: 7,
    closed_by_name: "Teresa Sintética",
    closed_at: "2026-12-01T14:00:00+00:00",
    closed: { book: 0, transit: [] },
    ...patch,
  });

export const openSheet = sheet(1, { statement_balance: "1135.00" });

export function createReconciliations({
  sheets,
  movements,
  visible,
  userId,
  now,
  asked,
  tools: { reply, failure, conflict, page, between, withStatus },
}: {
  sheets: readonly Sheet[];
  movements: () => readonly BoxMovement[];
  visible: (item: { branch_id: string }) => boolean;
  userId: number;
  now: string;
  asked: (body: Record<string, unknown>) => FinanceTreasuryRequest;
  tools: TreasuryTools;
}) {
  const rows = [...sheets];
  const replace = (next: Sheet) => {
    rows[rows.findIndex((row) => row.id === next.id)] = next;
  };
  const same = (one: Omit<FinanceBoxId, "type">, other: Omit<FinanceBoxId, "type">) =>
    one.branch_id === other.branch_id && one.currency === other.currency;
  const ofBank = (row: Omit<FinanceBoxId, "type">, day: string) =>
    movements().filter((item) => item.type === "bank" && same(item, row) && item.entry_date <= day);
  /** The movements up to that day that no closed one has. */
  const free = (row: Omit<FinanceBoxId, "type">, day: string) => {
    const taken = new Set(
      rows
        .filter((other) => other.status === "closed" && same(other, row))
        .flatMap((other) => other.entry_ids),
    );
    return ofBank(row, day).filter((item) => !taken.has(item.entry_id));
  };
  const sum = (items: readonly { amount: string }[]) =>
    items.reduce((total, item) => total + cents(item.amount), 0);
  const listed = (row: Sheet, state: string) => {
    if (state === "marked") {
      return movements().filter((item) => row.entry_ids.includes(item.entry_id));
    }
    return row.closed
      ? movements().filter((item) => row.closed?.transit.includes(item.entry_id))
      : free(row, row.statement_date).filter((item) => !row.entry_ids.includes(item.entry_id));
  };
  const detail = (row: Sheet): FinanceReconciliation => {
    const { entry_ids, closed, ...rest } = row;
    const marked = listed(row, "marked");
    const transit = listed(row, "in_transit");
    const book = closed?.book ?? sum(ofBank(row, row.statement_date));
    return {
      ...rest,
      book_balance: written(book),
      marked_amount: written(sum(marked)),
      marked_count: marked.length,
      in_transit_amount: written(sum(transit)),
      in_transit_count: transit.length,
      items_amount: written(sum(row.items)),
      unexplained_amount: written(
        cents(row.statement_balance) - book + sum(transit) - sum(row.items),
      ),
    };
  };
  const answer = (row: Sheet): { status: number; body: unknown } => {
    const { reopening, opened_by_name, closed_by_name, ...body } = detail(row);
    return reply({ data: body });
  };
  const lastOf = (row: Omit<FinanceBoxId, "type">) =>
    rows
      .filter((other) => other.status === "closed" && same(other, row))
      .sort((one, other) => other.statement_date.localeCompare(one.statement_date))[0];
  const hasOpen = (row: Omit<FinanceBoxId, "type">) =>
    rows.some((other) => other.status === "open" && same(other, row));

  function approvalOf(row: Sheet, request: FinanceTreasuryRequest): FinanceApprovalListItem {
    const { approval_id, approval_revision, entry_id, number, entry_date, ...rest } = request;
    return {
      ...rest,
      id: approval_id,
      kind: "bank_reopening",
      subject_id: row.id,
      subject_revision: row.revision,
      subject: `Reabrir la conciliación del banco ${row.currency} · ${row.branch_id} · ${row.statement_date}`,
      revision: approval_revision,
    };
  }

  return {
    rows,
    approvals: () => rows.flatMap((row) => (row.reopening ? [approvalOf(row, row.reopening)] : [])),
    /** Another person works on it, without going through the screen. */
    revise(id: string, patch: Partial<Sheet>) {
      const row = rows.find((item) => item.id === id);
      if (row) replace({ ...row, ...patch, revision: row.revision + 1 });
    },
    read(id: string | undefined, action: string | undefined, url: URL) {
      const wanted = (field: string, value: string) =>
        [null, value].includes(url.searchParams.get(field));
      if (!id) {
        return page(
          url,
          rows
            .filter(
              (row) =>
                visible(row) &&
                between(url, row.statement_date) &&
                withStatus(url, row.status) &&
                wanted("branch_id", row.branch_id) &&
                wanted("currency", row.currency),
            )
            .sort((one, other) => other.statement_date.localeCompare(one.statement_date))
            .map(detail),
        );
      }
      const row = rows.find((item) => item.id === id);
      if (!row || !visible(row)) return failure(404, "not_found");
      if (action !== "movements") return reply({ data: detail(row) });
      return page(
        url,
        listed(row, String(url.searchParams.get("state")))
          .sort((one, other) => other.entry_date.localeCompare(one.entry_date))
          .map(({ branch_id, type, currency, ...item }) => item),
      );
    },
    change(id: string | undefined, action: string | undefined, body: Record<string, unknown>) {
      if (!id) {
        const bank = {
          branch_id: String(body.branch_id),
          currency: body.currency as FinanceBoxId["currency"],
        };
        const day = String(body.statement_date);
        if (!visible(bank)) return failure(403, "access_denied");
        const last = lastOf(bank);
        if (hasOpen(bank) || day <= (last?.statement_date ?? "")) return conflict();
        const added = sheet(0, {
          ...bank,
          id: String(body.operation_id),
          statement_date: day,
          statement_balance: String(body.statement_balance),
          items: last?.items ?? [],
          opened_by_user_id: userId,
          opened_at: now,
        });
        rows.unshift(added);
        return answer(added);
      }
      const row = rows.find((item) => item.id === id);
      if (!row || !visible(row)) return failure(404, "not_found");
      if (row.revision !== body.expected_revision) return conflict();
      if (action === "reopening") {
        if (lastOf(row)?.id !== id || hasOpen(row) || row.reopening?.status === "pending") {
          return conflict();
        }
        const next = { ...row, reopening: asked(body) };
        replace(next);
        return approvalOf(next, next.reopening);
      }
      if (row.status !== "open") return conflict();
      const revision = row.revision + 1;
      let next: Sheet;
      if (action === "discard") next = { ...row, revision, status: "discarded" };
      else if (action === "closure") {
        if (detail(row).unexplained_amount !== "0.00") return failure(409, "not_reconciled");
        next = {
          ...row,
          revision,
          status: "closed",
          closed_by_user_id: userId,
          closed_by_name: "Teresa Sintética",
          closed_at: now,
          closed: {
            book: sum(ofBank(row, row.statement_date)),
            transit: listed(row, "in_transit").map((item) => item.entry_id),
          },
        };
      } else {
        const { operation_id, expected_revision, mark_entry_ids, unmark_entry_ids, ...changes } =
          body as Partial<Sheet> & Record<string, unknown>;
        const unmarked = (unmark_entry_ids ?? []) as string[];
        next = {
          ...row,
          ...changes,
          revision,
          entry_ids: [
            ...new Set([
              ...row.entry_ids.filter((entry) => !unmarked.includes(entry)),
              ...((mark_entry_ids ?? []) as string[]),
            ]),
          ],
        };
        const allowed = new Set(free(next, next.statement_date).map((item) => item.entry_id));
        if (
          next.entry_ids.some((entry) => !allowed.has(entry)) ||
          next.statement_date <= (lastOf(next)?.statement_date ?? "")
        ) {
          return conflict();
        }
      }
      replace(next);
      return answer(next);
    },
    decide(
      approval: FinanceApprovalListItem,
      approving: boolean,
      decided: Partial<FinanceTreasuryRequest>,
    ): boolean {
      const row = rows.find((item) => item.id === approval.subject_id);
      if (!row?.reopening) return false;
      if (approving && (lastOf(row)?.id !== row.id || hasOpen(row))) return false;
      const { closed, ...rest } = row;
      replace({
        ...(approving ? rest : row),
        ...(approving
          ? {
              status: "open" as const,
              revision: row.revision + 1,
              closed_by_user_id: null,
              closed_by_name: null,
              closed_at: null,
            }
          : {}),
        reopening: { ...row.reopening, ...decided },
      });
      return true;
    },
  };
}
