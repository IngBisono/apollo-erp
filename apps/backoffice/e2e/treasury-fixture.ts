import type {
  FinanceApprovalListItem,
  FinanceBoxId,
  FinanceCashClosing,
  FinanceDeposit,
  FinanceExpense,
  FinanceTreasuryBox,
  FinanceTreasuryMovement,
  FinanceTreasuryRequest,
} from "../src/api/finance-api";
import { createReconciliations, type Sheet } from "./reconciliation-fixture";

/** Synthetic cash boxes and banks: the balances always come from their movements, as in the server. */
type Reply = { status: number; body: unknown };
type Body = Record<string, unknown>;
export type BoxMovement = FinanceTreasuryMovement & FinanceBoxId;

const TODAY = "2026-12-25";
const NOW = "2026-12-25T14:00:00+00:00";
const uuid = (prefix: string, index: number) =>
  `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;
const cents = (amount: string) => Number(amount.replace(".", ""));
const written = (value: number) => (value / 100).toFixed(2);

export const movement = (
  index: number,
  box: FinanceBoxId,
  entry_date: string,
  amount: string,
  patch: Partial<FinanceTreasuryMovement> = {},
): BoxMovement => ({
  ...box,
  entry_id: uuid("44444444", 200 + index),
  number: `${box.type === "cash" ? "CJ" : "BC"}${box.currency[0]}/2026/${String(100 + index)}`,
  entry_date,
  description: amount.startsWith("-") ? "Depósito de caja al banco" : "Cobro de cliente",
  label: `Movimiento sintético ${index}`,
  amount,
  reverses_entry_id: null,
  ...patch,
});

export const pujCash: FinanceBoxId = { branch_id: "puj-01", type: "cash", currency: "DOP" };
export const bavCash: FinanceBoxId = { branch_id: "bav-02", type: "cash", currency: "DOP" };
const pujBank: FinanceBoxId = { ...pujCash, type: "bank" };

/** The last movement is later than the closing, so nobody who counts may see it. */
export const boxMovements: BoxMovement[] = [
  movement(1, pujCash, "2026-12-20", "9000.00"),
  movement(2, pujCash, "2026-12-23", "1500.00"),
  movement(3, pujCash, TODAY, "4200.00"),
  movement(4, bavCash, "2026-12-22", "3300.00"),
  movement(5, { ...pujBank, currency: "USD" }, "2026-12-24", "15000.00"),
];

/** With the last one not yet in the statement of 1,135.00, which also has a fee of 15.00 that nobody registered. */
export const bankMovements: BoxMovement[] = [
  movement(21, pujBank, "2026-12-10", "1000.00"),
  movement(22, pujBank, "2026-12-15", "-250.00", { description: "Reverso del cobro" }),
  movement(23, pujBank, "2026-12-20", "400.00"),
  movement(24, pujBank, "2026-12-24", "90.00"),
];

export const closing: FinanceCashClosing = {
  id: uuid("99999999", 1),
  status: "closed",
  revision: 1,
  branch_id: "puj-01",
  currency: "DOP",
  closing_date: "2026-12-24",
  counted_amount: "10500.00",
  expected_amount: "10500.00",
  difference_amount: "0.00",
  difference_status: "none",
  closed_by_user_id: 7,
  closed_by_name: "Teresa Sintética",
  closed_at: "2026-12-24T22:00:00+00:00",
  adjustment: null,
  reopening: null,
};

export const deposit: FinanceDeposit = {
  id: uuid("88888888", 1),
  number: "CJD/2026/0050",
  status: "registered",
  revision: 1,
  entry_id: uuid("44444444", 250),
  branch_id: "bav-02",
  currency: "DOP",
  rate: null,
  amount: "800.00",
  deposit_date: "2026-12-21",
  reference: "DEP-551",
  registered_by_user_id: 9,
  registered_by_name: "Marta Sintética",
  registered_at: "2026-12-21T20:00:00+00:00",
  reversal: null,
};

export const treasuryRequest = (
  patch: Partial<FinanceTreasuryRequest> = {},
): FinanceTreasuryRequest => ({
  status: "pending",
  reason: "Se devolvió cambio de más",
  approval_id: uuid("bbbbbbbb", 80),
  approval_revision: 1,
  requested_by_user_id: 7,
  requested_by_name: "Teresa Sintética",
  requested_at: "2026-12-25T13:30:00+00:00",
  decided_by_user_id: null,
  decided_by_name: null,
  decided_at: null,
  entry_id: null,
  number: null,
  entry_date: null,
  ...patch,
});

type Kind = "deposit_reversal" | "cash_difference" | "cash_reopening" | "expense_void";
const KINDS: readonly string[] = [
  "deposit_reversal",
  "cash_difference",
  "cash_reopening",
  "bank_reopening",
  "expense_void",
];

export type TreasuryTools = {
  reply: (body: unknown) => Reply;
  failure: (status: number, code: string) => Reply;
  conflict: () => Reply;
  page: <T>(url: URL, items: readonly T[]) => Reply;
  between: (url: URL, day: string) => boolean;
  withStatus: (url: URL, status: string) => boolean;
};

export function createTreasury({
  boxes,
  ownBranch,
  userId,
  tools,
  ...initial
}: {
  boxes: readonly string[];
  ownBranch: string | null;
  userId: number;
  movements: readonly BoxMovement[];
  deposits: readonly FinanceDeposit[];
  expenses?: readonly FinanceExpense[];
  closings: readonly FinanceCashClosing[];
  reconciliations: readonly Sheet[];
  tools: TreasuryTools;
}) {
  const { reply, failure, conflict, page, between, withStatus } = tools;
  const state = {
    movements: [...initial.movements],
    deposits: [...initial.deposits],
    expenses: [...(initial.expenses ?? [])],
    closings: [...initial.closings],
  };
  const same = (one: FinanceBoxId, other: FinanceBoxId) =>
    one.branch_id === other.branch_id && one.type === other.type && one.currency === other.currency;
  const boxOf = (body: Body, type: FinanceBoxId["type"]): FinanceBoxId => ({
    branch_id: String(body.branch_id),
    type,
    currency: body.currency as FinanceBoxId["currency"],
  });
  const closedThrough = (box: FinanceBoxId) =>
    state.closings
      .filter((item) => item.status === "closed" && same({ ...item, type: "cash" }, box))
      .map((item) => item.closing_date)
      .sort()
      .at(-1) ?? null;
  const balance = (box: FinanceBoxId, day: string) =>
    state.movements
      .filter((item) => same(item, box) && item.entry_date <= day)
      .reduce((sum, item) => sum + cents(item.amount), 0);
  const post = (box: FinanceBoxId, day: string, amount: string, patch = {}) => {
    const added = movement(state.movements.length + 1, box, day, amount, patch);
    state.movements.unshift(added);
    return added;
  };
  const isClosed = (box: FinanceBoxId, day: string) => day <= (closedThrough(box) ?? "");
  const visible = (item: { branch_id: string }) => [null, item.branch_id].includes(ownBranch);
  const replace = <T extends { id: string }>(items: T[], next: NoInfer<T>) => {
    items[items.findIndex((item) => item.id === next.id)] = next;
  };
  const allBoxes = (): FinanceTreasuryBox[] =>
    boxes
      .flatMap((branch_id) =>
        (["cash", "bank"] as const).flatMap((type) =>
          (["DOP", "USD"] as const).map((currency) => ({ branch_id, type, currency })),
        ),
      )
      .filter(visible)
      .map((box) => {
        const balance_date = box.type === "bank" ? TODAY : closedThrough(box);
        return {
          ...box,
          balance_date,
          balance: balance_date === null ? null : written(balance(box, balance_date)),
        };
      });

  function approvalOf(
    kind: Kind,
    item: FinanceDeposit | FinanceCashClosing | FinanceExpense,
    request: FinanceTreasuryRequest,
  ): FinanceApprovalListItem {
    const { currency, branch_id } = item;
    const subject =
      kind === "expense_void" && "expense_date" in item
        ? `Anular el gasto ${item.number} · ${currency} ${item.amount} · ${branch_id}`
        : "number" in item
          ? `Reversar el depósito ${item.number} · ${currency} ${item.amount} · ${branch_id}`
          : kind === "cash_reopening"
            ? `Reabrir la caja ${currency} · ${branch_id} · ${item.closing_date}`
            : `${item.difference_amount.startsWith("-") ? "Faltante" : "Sobrante"} de caja · ${currency} ${item.difference_amount.replace("-", "")} · ${branch_id} · ${item.closing_date}`;
    const { approval_id, approval_revision, entry_id, number, entry_date, ...rest } = request;
    return {
      ...rest,
      id: approval_id,
      kind,
      subject_id: item.id,
      subject_revision: item.revision,
      subject,
      revision: approval_revision,
    };
  }
  const isLast = (item: FinanceCashClosing) =>
    item.status === "closed" && closedThrough({ ...item, type: "cash" }) === item.closing_date;
  const asked = (body: Body) =>
    treasuryRequest({
      approval_id: String(body.operation_id),
      reason: String(body.reason),
      requested_by_user_id: userId,
      requested_at: NOW,
    });
  const reconciliations = createReconciliations({
    sheets: initial.reconciliations,
    movements: () => state.movements,
    visible,
    userId,
    now: NOW,
    asked,
    tools,
  });

  return {
    state: { ...state, reconciliations },
    isClosed,
    post,
    approvals: (): FinanceApprovalListItem[] => [
      ...reconciliations.approvals(),
      ...state.deposits.flatMap((item) =>
        item.reversal ? [approvalOf("deposit_reversal", item, item.reversal)] : [],
      ),
      ...state.expenses.flatMap((item) =>
        item.void ? [approvalOf("expense_void", item, item.void)] : [],
      ),
      ...state.closings.flatMap((item) => [
        ...(item.adjustment ? [approvalOf("cash_difference", item, item.adjustment)] : []),
        ...(item.reopening ? [approvalOf("cash_reopening", item, item.reopening)] : []),
      ]),
    ],
    read(
      resource: string,
      id: string | undefined,
      action: string | undefined,
      url: URL,
    ): Reply | null {
      if (resource === "bank-reconciliations") return reconciliations.read(id, action, url);
      const wanted = (field: string, value: string) =>
        [null, value].includes(url.searchParams.get(field));
      if (resource === "treasury-boxes") return reply({ data: allBoxes() });
      if (resource === "treasury-movements") {
        const type = url.searchParams.get("type") === "bank" ? "bank" : "cash";
        const box = boxOf(Object.fromEntries(url.searchParams), type);
        if (!visible(box)) return failure(403, "access_denied");
        // Whoever counts must not add up what came after the last closing.
        const until = box.type === "cash" ? (closedThrough(box) ?? "") : "9999";
        return page(
          url,
          state.movements
            .filter((item) => same(item, box) && item.entry_date <= until)
            .filter((item) => between(url, item.entry_date))
            .sort((one, other) => other.entry_date.localeCompare(one.entry_date))
            .map(({ branch_id, type, currency, ...item }) => item),
        );
      }
      if (resource === "expenses") {
        const seen = state.expenses.filter(visible);
        if (id) {
          const found = seen.find((item) => item.id === id);
          return found ? reply({ data: found }) : failure(404, "not_found");
        }
        return page(
          url,
          seen
            .filter(
              (item) =>
                between(url, item.expense_date) &&
                withStatus(url, item.status) &&
                wanted("branch_id", item.branch_id) &&
                wanted("currency", item.currency) &&
                wanted("method", item.method) &&
                wanted("category", item.category) &&
                [null, String(item.without_receipt)].includes(
                  url.searchParams.get("without_receipt"),
                ),
            )
            .sort((one, other) => other.expense_date.localeCompare(one.expense_date)),
        );
      }
      const list =
        resource === "deposits"
          ? state.deposits.map((item) => ({ item, day: item.deposit_date }))
          : resource === "cash-closings"
            ? state.closings.map((item) => ({ item, day: item.closing_date }))
            : null;
      if (!list) return null;
      const seen = list.filter(({ item }) => visible(item));
      if (id) {
        const found = seen.find(({ item }) => item.id === id);
        return found ? reply({ data: found.item }) : failure(404, "not_found");
      }
      return page(
        url,
        seen
          .filter(
            ({ item, day }) =>
              between(url, day) &&
              withStatus(url, item.status) &&
              wanted("branch_id", item.branch_id) &&
              wanted("currency", item.currency),
          )
          .sort((one, other) => other.day.localeCompare(one.day))
          .map(({ item }) => item),
      );
    },
    /** The approval that it asks for, or the answer. */
    change(
      resource: string,
      id: string | undefined,
      action: string | undefined,
      body: Body,
      blocked: (day: string, currency: string) => boolean,
    ): Reply | FinanceApprovalListItem | null {
      if (resource === "bank-reconciliations") return reconciliations.change(id, action, body);
      if (resource === "expenses") {
        if (id) {
          const item = state.expenses.find((row) => row.id === id);
          if (!item || !visible(item)) return failure(404, "not_found");
          if (item.status !== "registered" || item.void?.status === "pending") {
            return conflict();
          }
          const next = { ...item, void: asked(body) };
          replace(state.expenses, next);
          return approvalOf("expense_void", next, next.void);
        }
        const method = body.method as FinanceExpense["method"];
        const box = boxOf(body, method === "cash" ? "cash" : "bank");
        const day = String(body.expense_date);
        const amount = String(body.amount);
        if (!visible(box)) return failure(403, "access_denied");
        if (blocked(day, box.currency)) return conflict();
        if (method === "cash" && isClosed(box, day)) return failure(409, "cash_day_closed");
        if (method === "cash") {
          const later = state.movements
            .filter((item) => same(item, box) && item.entry_date > day)
            .map((item) => item.entry_date);
          if (Math.min(...[day, ...later].map((date) => balance(box, date))) < cents(amount)) {
            return failure(409, "cash_insufficient");
          }
        }
        const keyOf = (text: string) => text.replace(/\s+/g, "").toUpperCase();
        const merchant = typeof body.merchant === "string" ? body.merchant : null;
        const receiptNumber = typeof body.receipt_number === "string" ? body.receipt_number : null;
        const noReceiptReason =
          typeof body.no_receipt_reason === "string" ? body.no_receipt_reason : null;
        if (
          merchant &&
          receiptNumber &&
          state.expenses.some(
            (row) =>
              row.status === "registered" &&
              row.merchant !== null &&
              row.receipt_number !== null &&
              keyOf(row.merchant) === keyOf(merchant) &&
              keyOf(row.receipt_number) === keyOf(receiptNumber),
          )
        ) {
          return failure(409, "expense_receipt_repeated");
        }
        const entry = post(box, day, `-${amount}`, {
          description: `Gasto: ${String(body.category)}`,
          label:
            merchant && receiptNumber ? `${merchant} · ${receiptNumber}` : String(body.recipient),
        });
        const reservationId = typeof body.reservation_id === "string" ? body.reservation_id : null;
        const answer = {
          id: String(body.operation_id),
          number: entry.number,
          status: "registered" as const,
          revision: 1,
          entry_id: entry.entry_id,
          branch_id: box.branch_id,
          method,
          currency: box.currency,
          rate: box.currency === "USD" ? "61.12345678" : null,
          amount,
          expense_date: day,
          category: body.category as FinanceExpense["category"],
          description: typeof body.description === "string" ? body.description : null,
          recipient: String(body.recipient),
          reservation_id: reservationId,
          reservation_code: reservationId ? "R-000103" : null,
          merchant,
          receipt_number: receiptNumber,
          no_receipt_reason: noReceiptReason,
          without_receipt: receiptNumber === null,
          registered_by_user_id: userId,
          registered_at: NOW,
        };
        state.expenses.unshift({
          ...answer,
          registered_by_name: "Teresa Sintética",
          void: null,
        });
        return reply({ data: answer });
      }
      if (resource === "deposits") {
        if (id) {
          const item = state.deposits.find((row) => row.id === id);
          if (!item) return failure(404, "not_found");
          if (item.status !== "registered" || item.reversal?.status === "pending") {
            return conflict();
          }
          const next = { ...item, reversal: asked(body) };
          replace(state.deposits, next);
          return approvalOf("deposit_reversal", next, next.reversal);
        }
        const box = boxOf(body, "cash");
        const day = String(body.deposit_date);
        const amount = String(body.amount);
        if (!visible(box)) return failure(403, "access_denied");
        if (blocked(day, box.currency)) return conflict();
        if (isClosed(box, day)) return failure(409, "cash_day_closed");
        const later = state.movements
          .filter((item) => same(item, box) && item.entry_date > day)
          .map((item) => item.entry_date);
        if (Math.min(...[day, ...later].map((date) => balance(box, date))) < cents(amount)) {
          return failure(409, "cash_insufficient");
        }
        const label = String(body.reference);
        const entry = post(box, day, `-${amount}`, { label });
        post({ ...box, type: "bank" }, day, amount, { ...entry, label, amount });
        const { reversal, registered_by_name, ...answer }: FinanceDeposit = {
          ...deposit,
          id: String(body.operation_id),
          number: entry.number,
          entry_id: entry.entry_id,
          branch_id: box.branch_id,
          currency: box.currency,
          amount,
          deposit_date: day,
          reference: label,
          registered_by_user_id: userId,
          registered_by_name: "Teresa Sintética",
          registered_at: NOW,
        };
        state.deposits.unshift({ ...answer, reversal, registered_by_name });
        return reply({ data: answer });
      }
      if (resource !== "cash-closings") return null;
      if (id) {
        const item = state.closings.find((row) => row.id === id);
        if (!item) return failure(404, "not_found");
        const explaining = action === "difference";
        if (
          !isLast(item) ||
          (explaining
            ? !["unexplained", "rejected"].includes(item.difference_status)
            : item.reopening?.status === "pending")
        ) {
          return conflict();
        }
        const request = asked(body);
        const next: FinanceCashClosing = explaining
          ? { ...item, adjustment: request, difference_status: "pending" }
          : { ...item, reopening: request };
        replace(state.closings, next);
        return approvalOf(explaining ? "cash_difference" : "cash_reopening", next, request);
      }
      const box = boxOf(body, "cash");
      const day = String(body.closing_date);
      if (!visible(box)) return failure(403, "access_denied");
      if (isClosed(box, day)) return failure(409, "cash_day_closed");
      const expected = balance(box, day);
      const counted = String(body.counted_amount);
      const difference = cents(counted) - expected;
      const { adjustment, reopening, closed_by_name, ...answer }: FinanceCashClosing = {
        ...closing,
        id: String(body.operation_id),
        branch_id: box.branch_id,
        currency: box.currency,
        closing_date: day,
        counted_amount: counted,
        expected_amount: written(expected),
        difference_amount: written(difference),
        difference_status: difference === 0 ? "none" : "unexplained",
        closed_by_user_id: userId,
        closed_at: NOW,
      };
      state.closings.unshift({ ...answer, adjustment, reopening, closed_by_name });
      return reply({ data: answer });
    },
    handles: (kind: string) => KINDS.includes(kind),
    /** Whether the decision could be applied. */
    decide(approval: FinanceApprovalListItem, approving: boolean, monthIsOpen: boolean): boolean {
      const decided = {
        status: approving ? ("approved" as const) : ("rejected" as const),
        approval_revision: 2,
        decided_by_user_id: userId,
        decided_by_name: "Marta Sintética",
        decided_at: NOW,
      };
      const posted = (entry: FinanceTreasuryMovement) => ({
        entry_id: entry.entry_id,
        number: entry.number,
        entry_date: entry.entry_date,
      });
      if (approval.kind === "bank_reopening") {
        return reconciliations.decide(approval, approving, decided);
      }
      if (approval.kind === "expense_void") {
        const exp = state.expenses.find((row) => row.id === approval.subject_id);
        if (!exp?.void) return false;
        const box: FinanceBoxId = {
          branch_id: exp.branch_id,
          type: exp.method === "cash" ? "cash" : "bank",
          currency: exp.currency,
        };
        if (approving && (!monthIsOpen || (exp.method === "cash" && isClosed(box, TODAY)))) {
          return false;
        }
        const entry = approving
          ? post(box, TODAY, exp.amount, {
              description: `Anulación del gasto ${exp.number}`,
              reverses_entry_id: exp.entry_id,
            })
          : null;
        replace(state.expenses, {
          ...exp,
          ...(approving ? { status: "voided" as const, revision: 2 } : {}),
          void: { ...exp.void, ...decided, ...(entry ? posted(entry) : {}) },
        });
        return true;
      }
      const item = state.deposits.find((row) => row.id === approval.subject_id);
      if (item?.reversal) {
        const box: FinanceBoxId = { ...item, type: "cash" };
        if (approving && (!monthIsOpen || isClosed(box, TODAY))) return false;
        const patch = { description: "Reverso del depósito", reverses_entry_id: item.entry_id };
        const entry = approving ? post(box, TODAY, item.amount, patch) : null;
        if (entry) post({ ...box, type: "bank" }, TODAY, `-${item.amount}`, patch);
        replace(state.deposits, {
          ...item,
          ...(approving ? { status: "reversed" as const, revision: 2 } : {}),
          reversal: { ...item.reversal, ...decided, ...(entry ? posted(entry) : {}) },
        });
        return true;
      }
      const row = state.closings.find((candidate) => candidate.id === approval.subject_id);
      if (!row) return false;
      if (approving && !isLast(row)) return false;
      if (approval.kind === "cash_reopening" && row.reopening) {
        replace(state.closings, {
          ...row,
          ...(approving ? { status: "reopened" as const, revision: 2 } : {}),
          reopening: { ...row.reopening, ...decided },
        });
      } else if (row.adjustment) {
        const entry = approving
          ? post({ ...row, type: "cash" }, row.closing_date, row.difference_amount, {
              description: "Diferencia de caja",
            })
          : null;
        replace(state.closings, {
          ...row,
          difference_status: decided.status,
          adjustment: { ...row.adjustment, ...decided, ...(entry ? posted(entry) : {}) },
        });
      }
      return true;
    },
  };
}
