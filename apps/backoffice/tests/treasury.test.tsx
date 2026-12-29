// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createFinanceBackend,
  FINANCE_NOW,
  type FinanceBackend,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  SOL,
} from "../e2e/finance-fixture";
import { closing, deposit, treasuryRequest } from "../e2e/treasury-fixture";
import { readAmount } from "../src/features/finance/finance-helpers";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.treasury;
const posting = es.finance.posting;
const LIST = "/app/finanzas/caja";
const DEPOSITS = `${LIST}/depositos`;
const CLOSINGS = `${LIST}/cierres`;
const CLOSING = `${CLOSINGS}/${closing.id}`;
const PUJ = "Caja en pesos de la sucursal puj-01";
const PUJ_OPTION = "puj-01 · pesos";
const BAV = "Caja en pesos de la sucursal bav-02";
const viewer = financeMembership({ capabilities: ["finance.view"] });
const branchOnly = financeMembership({
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});
/** The box has 14,700.00 today, and 4,200.00 of it came after its last closing. */
const EXPECTED = /14,?700|4,?200/;
const lacking = {
  ...closing,
  counted_amount: "10400.00",
  difference_amount: "-100.00",
  difference_status: "unexplained" as const,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });
const field = (scope: HTMLElement, label: string) => within(scope).getByLabelText(label);
const typed = (scope: HTMLElement, label: string) =>
  (field(scope, label) as HTMLInputElement).value;
const written = (backend: FinanceBackend, path: string) =>
  backend.writes.filter((write) => write.path === path);
async function setDate(scope: HTMLElement, label: string, value: string) {
  await userEvent.clear(field(scope, label));
  await userEvent.type(field(scope, label), value);
}
async function answer(reason: string, submit: string) {
  const dialog = await screen.findByRole("alertdialog");
  await userEvent.type(field(dialog, es.finance.reason.label), reason);
  await press(dialog, submit);
}

describe("the balances", () => {
  it("gives a cash box the balance of its last closed day and a bank the one of today", async () => {
    openFinance(LIST, createFinanceBackend());
    expect(textOf(await row(new RegExp(PUJ)))).toContain("Al cierre del 24 dic 2026RD$ 10,500.00");
    expect(textOf(await row(new RegExp(BAV)))).toContain(
      copy.balances.neverClosedDate + copy.balances.neverClosed,
    );
    expect(textOf(await row(/Banco en dólares de la sucursal puj-01/))).toContain(
      "Hoy, 25 dic 202615,000.00 USD",
    );
    expect(screen.getByText(copy.balances.help)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(EXPECTED);
  });

  it("shows a single branch its own", async () => {
    openFinance(LIST, createFinanceBackend({ membership: branchOnly }), { membership: branchOnly });
    await row(new RegExp(PUJ));
    expect(screen.queryByRole("row", { name: /bav-02/ })).toBeNull();
    expect(screen.getByText(copy.branchNotice)).toBeTruthy();
  });

  it("explains why the movements of a cash box stop at its last closed day", async () => {
    openFinance(LIST, createFinanceBackend());
    await userEvent.click(
      within(await row(new RegExp(PUJ))).getByRole("link", { name: new RegExp(copy.balances.see) }),
    );
    expect(textOf(await row(/CJD\/2026\/102/))).toContain("RD$ 1,500.00");
    expect(screen.getByText(copy.movements.closedThrough("24 dic 2026"))).toBeTruthy();
    expect(document.body.textContent).not.toMatch(EXPECTED);
  });

  it("explains a cash box that was never closed and a box that does not exist", async () => {
    openFinance(`${LIST}/movimientos?branch=bav-02&box=cash&currency=DOP`, createFinanceBackend());
    expect(await screen.findByText(copy.movements.neverClosed)).toBeTruthy();
    expect(await screen.findByText(copy.movements.emptyTitle)).toBeTruthy();
    cleanup();
    openFinance(
      `${LIST}/movimientos?branch=bav-02&box=cash&currency=DOP`,
      createFinanceBackend({ membership: branchOnly }),
      { membership: branchOnly },
    );
    expect(await screen.findByText(copy.movements.missingTitle)).toBeTruthy();
  });
});

describe("a deposit", () => {
  const text = copy.deposits;
  async function openForm() {
    await userEvent.click(await screen.findByRole("button", { name: text.register }));
    const editor = await region(text.form.heading);
    await within(editor).findByRole("option", { name: PUJ_OPTION });
    return editor;
  }
  async function fill(editor: HTMLElement, amount: string, box = PUJ_OPTION) {
    await userEvent.selectOptions(field(editor, text.form.box), box);
    await userEvent.type(field(editor, text.columns.amount), amount);
    await userEvent.type(field(editor, text.columns.reference), "  DEP   900 ");
  }

  it("says where the money leaves and where it enters, and registers it", async () => {
    const backend = createFinanceBackend();
    openFinance(DEPOSITS, backend);
    const editor = await openForm();
    await fill(editor, "2500");
    expect(textOf(editor)).toContain(
      `Saldrán RD$ 2,500.00 de: ${PUJ}. Entrarán en: Banco en pesos de la sucursal puj-01.`,
    );
    await press(editor, text.form.submit);
    const link = await screen.findByRole("link", { name: text.seeSaved });
    expect(document.activeElement).toBe(link.parentElement);
    expect(written(backend, "deposits")[0].body).toMatchObject({
      expected_revision: 0,
      branch_id: "puj-01",
      currency: "DOP",
      amount: "2500.00",
      deposit_date: "2026-12-25",
      reference: "DEP 900",
    });
  });

  it("says that there is not enough cash without telling how much there is", async () => {
    openFinance(DEPOSITS, createFinanceBackend());
    const editor = await openForm();
    await fill(editor, "20000");
    await press(editor, text.form.submit);
    expect(await within(editor).findAllByText(text.form.insufficient)).not.toHaveLength(0);
    expect(typed(editor, text.columns.amount)).toBe("20000");
    expect(typed(editor, text.columns.reference)).toContain("DEP");
    expect(document.body.textContent).not.toMatch(EXPECTED);
  });

  it("warns that the day is already closed and keeps what was typed", async () => {
    const backend = createFinanceBackend();
    openFinance(DEPOSITS, backend);
    const editor = await openForm();
    await fill(editor, "100");
    await setDate(editor, text.form.date, "2026-12-24");
    expect(await within(editor).findByText(posting.obstacles.cash_day_closed)).toBeTruthy();
    await press(editor, text.form.submit);
    expect(await within(editor).findAllByText(posting.obstacles.cash_day_closed)).toHaveLength(2);
    expect(typed(editor, text.columns.amount)).toBe("100");
    expect(backend.treasury.deposits).toHaveLength(1);
  });

  it("asks for what is missing before sending", async () => {
    const backend = createFinanceBackend();
    openFinance(DEPOSITS, backend);
    const editor = await openForm();
    await press(editor, text.form.submit);
    expect(await within(editor).findAllByText(text.form.missing.box)).not.toHaveLength(0);
    await userEvent.selectOptions(field(editor, text.form.box), PUJ_OPTION);
    await userEvent.type(field(editor, text.columns.amount), "10");
    await press(editor, text.form.submit);
    expect(await within(editor).findAllByText(text.form.missing.reference)).not.toHaveLength(0);
    expect(backend.writes).toHaveLength(0);
  });

  it("checks whether an attempt without an answer was registered", async () => {
    const backend = createFinanceBackend();
    openFinance(DEPOSITS, backend);
    const editor = await openForm();
    await fill(editor, "300");
    backend.beforeNextWrite(() => "lose-reply");
    await press(editor, text.form.submit);
    await userEvent.click(await screen.findByRole("button", { name: text.form.check.action }));
    expect(await screen.findByRole("link", { name: text.seeSaved })).toBeTruthy();
    expect(backend.treasury.deposits).toHaveLength(2);
  });

  it("asks for its reversal, and again after a rejection", async () => {
    const backend = createFinanceBackend({
      deposits: [{ ...deposit, reversal: treasuryRequest({ status: "rejected" }) }],
    });
    openFinance(`${DEPOSITS}/${deposit.id}`, backend);
    expect(await screen.findByText(text.reversal.rejectedHelp)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: text.reversal.ask }));
    await answer("Se registró dos veces", text.reversal.submit);
    expect(await screen.findByText(text.reversal.requested)).toBeTruthy();
    expect(await screen.findByText(new RegExp(text.reversal.pendingHelp))).toBeTruthy();
    expect(screen.queryByRole("button", { name: text.reversal.ask })).toBeNull();
  });

  it("is only read without the permission", async () => {
    openFinance(`${DEPOSITS}/${deposit.id}`, createFinanceBackend(), { membership: viewer });
    expect(await screen.findByText(deposit.reference)).toBeTruthy();
    expect(screen.getByText(es.finance.readOnlyNotice)).toBeTruthy();
    expect(screen.queryByRole("button", { name: text.reversal.ask })).toBeNull();
  });
});

describe("closing a cash box", () => {
  const text = copy.closings;
  const form = text.form;
  async function openForm() {
    await userEvent.click(await screen.findByRole("button", { name: text.close }));
    const editor = await region(form.heading);
    await within(editor).findByRole("option", { name: PUJ_OPTION });
    return editor;
  }

  it("reads zero as an amount only where it is one", () => {
    expect(readAmount("0", { allowZero: true })).toEqual({ value: "0.00" });
    expect(readAmount("0")).toEqual({ error: es.finance.amount.positive });
  });

  it("does not tell what is expected until the count is saved, whatever it is", async () => {
    const backend = createFinanceBackend();
    const router = openFinance(CLOSINGS, backend);
    await row(/24 dic 2026/);
    const editor = await openForm();
    expect(screen.queryByRole("table")).toBeNull();
    await userEvent.selectOptions(field(editor, copy.cashBox), PUJ_OPTION);
    await userEvent.type(field(editor, form.counted), "14650");
    expect(within(editor).getByText(form.lastClosed("24 dic 2026"))).toBeTruthy();
    expect(within(editor).getByText(form.final)).toBeTruthy();
    expect(within(editor).getByText(form.blocks("25 dic 2026"))).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/14,?700|4,?200|10,?500/);
    await press(editor, form.submit);

    const summary = await region(text.summary);
    expect(textOf(summary)).toContain("Esperado por la contabilidadRD$ 14,700.00");
    expect(textOf(summary)).toContain("ContadoRD$ 14,650.00");
    expect(textOf(summary)).toContain("Faltan RD$ 50.00");
    expect(router.state.location.pathname).toMatch(new RegExp(`${CLOSINGS}/.+`));
    expect(written(backend, "cash-closings")[0].body).not.toHaveProperty("reason");
    expect(backend.state.approvals.some((item) => item.kind === "cash_difference")).toBe(false);

    await userEvent.click(screen.getByRole("button", { name: text.difference.explain }));
    await answer("Se devolvió cambio de más", text.difference.submit);
    expect(await screen.findByText(text.difference.requested)).toBeTruthy();
    expect(await screen.findByText(new RegExp(text.difference.pending))).toBeTruthy();
    expect(backend.state.approvals[0]).toMatchObject({
      kind: "cash_difference",
      reason: "Se devolvió cambio de más",
    });
  });

  it("closes an empty box that matches without asking for anything else", async () => {
    openFinance(CLOSINGS, createFinanceBackend({ movements: [] }));
    const editor = await openForm();
    await userEvent.selectOptions(field(editor, copy.cashBox), "bav-02 · pesos");
    expect(within(editor).getByText(form.neverClosed)).toBeTruthy();
    await press(editor, form.submit);
    expect(await within(editor).findAllByText(form.missing.counted)).not.toHaveLength(0);
    await userEvent.type(field(editor, form.counted), "0");
    await press(editor, form.submit);
    expect(textOf(await region(text.summary))).toContain(text.differences.none);
    expect(screen.queryByRole("region", { name: text.difference.title })).toBeNull();
  });

  it("does not say whether a second count of the same day was right", async () => {
    const backend = createFinanceBackend();
    openFinance(CLOSINGS, backend);
    const editor = await openForm();
    await userEvent.selectOptions(field(editor, copy.cashBox), PUJ_OPTION);
    await setDate(editor, form.date, "2026-12-24");
    await userEvent.type(field(editor, form.counted), "10500");
    await press(editor, form.submit);
    expect(await within(editor).findAllByText(form.dayClosed)).not.toHaveLength(0);
    expect(typed(editor, form.counted)).toBe("10500");
    expect(backend.treasury.closings).toHaveLength(1);
  });

  it("checks whether an attempt without an answer closed it", async () => {
    const backend = createFinanceBackend();
    openFinance(CLOSINGS, backend);
    const editor = await openForm();
    await userEvent.selectOptions(field(editor, copy.cashBox), PUJ_OPTION);
    await userEvent.type(field(editor, form.counted), "14700");
    backend.beforeNextWrite(() => "lose-reply");
    await press(editor, form.submit);
    await userEvent.click(await screen.findByRole("button", { name: form.check.action }));
    expect(textOf(await region(text.summary))).toContain(text.differences.none);
    expect(backend.treasury.closings).toHaveLength(2);
  });

  it("tells the difference of each closing in the list", async () => {
    openFinance(
      CLOSINGS,
      createFinanceBackend({
        closings: [
          lacking,
          { ...closing, id: deposit.id, closing_date: "2026-12-22", status: "reopened" },
        ],
      }),
    );
    expect(textOf(await row(/24 dic 2026/))).toContain(
      `Faltan RD$ 100.00${text.differences.unexplained}`,
    );
    expect(textOf(await row(/22 dic 2026/))).toContain(text.statuses.reopened);
  });

  it("can be explained again after a rejection, but not once there is a later closing", async () => {
    const rejected = {
      ...lacking,
      difference_status: "rejected" as const,
      adjustment: treasuryRequest({ status: "rejected" }),
    };
    openFinance(CLOSING, createFinanceBackend({ closings: [rejected] }));
    expect(await screen.findByText(text.difference.rejected)).toBeTruthy();
    expect(screen.getByRole("button", { name: text.difference.explain })).toBeTruthy();
    cleanup();
    openFinance(
      CLOSING,
      createFinanceBackend({
        closings: [rejected, { ...closing, id: deposit.id, closing_date: "2026-12-25" }],
      }),
    );
    expect(await screen.findByText(text.difference.notLast)).toBeTruthy();
    expect(screen.queryByRole("button", { name: text.difference.explain })).toBeNull();
    expect(screen.getByText(text.reopening.notLast("25 dic 2026"))).toBeTruthy();
    expect(screen.queryByRole("button", { name: text.reopening.ask })).toBeNull();
  });

  it("asks for a reopening and explains one that was no longer possible", async () => {
    const backend = createFinanceBackend();
    openFinance(CLOSING, backend);
    await userEvent.click(await screen.findByRole("button", { name: text.reopening.ask }));
    backend.beforeNextWrite(() => financeFailure(409, "conflict"));
    await answer("Faltó un cobro", text.reopening.submit);
    expect(await screen.findByText(text.reopening.conflict)).toBeTruthy();
    await press(screen.getByRole("alertdialog"), es.finance.actions.close);
    await userEvent.click(screen.getByRole("button", { name: text.reopening.ask }));
    await answer("Faltó un cobro", text.reopening.submit);
    expect(await screen.findByText(text.reopening.requested)).toBeTruthy();
    expect(await screen.findByText(text.pending)).toBeTruthy();
  });

  it("keeps a reopened closing readable", async () => {
    openFinance(
      CLOSING,
      createFinanceBackend({
        closings: [
          { ...lacking, status: "reopened", reopening: treasuryRequest({ status: "approved" }) },
        ],
      }),
    );
    expect(await screen.findByText(text.reopenedHelp)).toBeTruthy();
    expect(screen.getByText(text.difference.reopened)).toBeTruthy();
    expect(screen.queryByRole("button", { name: text.reopening.ask })).toBeNull();
  });
});

describe("what the rest of finance says about it", () => {
  it("reads each request with its document, and whoever asked cannot decide", async () => {
    const closings = [
      { ...lacking, difference_status: "pending" as const, adjustment: treasuryRequest() },
    ];
    openFinance("/app/finanzas/aprobaciones", createFinanceBackend({ closings }));
    const mine = await row(/Faltante de caja · DOP 100.00 · puj-01 · 24 dic 2026/);
    expect(within(mine).getByText(es.finance.approvals.ownRequest)).toBeTruthy();
    expect(
      within(mine)
        .getByRole("link", { name: new RegExp(es.finance.approvals.seeSource.cash_difference) })
        .getAttribute("href"),
    ).toBe(CLOSING);
    cleanup();

    const backend = createFinanceBackend({ closings, userId: MANAGER_ID });
    openFinance("/app/finanzas/aprobaciones", backend, {
      userId: MANAGER_ID,
      membership: financeMembership({ capabilities: ["finance.view", "finance.refund"] }),
    });
    await press(await row(/Faltante de caja/), es.finance.approvals.actions.approved);
    await press(await screen.findByRole("alertdialog"), es.finance.approvals.actions.approved);
    await waitFor(() => expect(backend.treasury.closings[0].difference_status).toBe("approved"));
  });

  it("explains a cash receipt of a day that is already closed", async () => {
    const receipts = es.finance.receipts;
    openFinance("/app/finanzas/cobros", createFinanceBackend());
    await userEvent.click(await screen.findByRole("button", { name: receipts.register }));
    const editor = await region(receipts.form.heading);
    await within(editor).findByRole("option", { name: SOL.agency_name });
    await userEvent.selectOptions(field(editor, receipts.form.agency), SOL.agency_id);
    await userEvent.selectOptions(field(editor, receipts.filters.branch), "puj-01");
    await userEvent.selectOptions(field(editor, receipts.columns.method), "cash");
    await userEvent.selectOptions(field(editor, es.finance.billing.filters.currency), "DOP");
    await userEvent.type(field(editor, receipts.columns.amount), "50");
    await setDate(editor, receipts.form.date, "2026-12-24");
    expect(await within(editor).findByText(posting.obstacles.cash_day_closed)).toBeTruthy();
    await press(editor, receipts.form.submit);
    expect(await within(editor).findAllByText(posting.obstacles.cash_day_closed)).toHaveLength(2);
    // The bank has no closings of cash.
    await userEvent.selectOptions(field(editor, receipts.columns.method), "transfer");
    await waitFor(() =>
      expect(within(editor).queryByRole("button", { name: posting.checkAgain })).toBeNull(),
    );
  });
});
