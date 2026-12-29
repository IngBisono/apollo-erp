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
} from "../e2e/finance-fixture";
import { closedSheet, openSheet, sheet } from "../e2e/reconciliation-fixture";
import { bankMovements, treasuryRequest } from "../e2e/treasury-fixture";
import { readAmount } from "../src/features/finance/finance-helpers";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.treasury.reconciliations;
const text = copy.movements;
const LIST = "/app/finanzas/caja/conciliaciones";
const DETAIL = `${LIST}/${openSheet.id}`;
const PATH = `bank-reconciliations/${openSheet.id}`;
const [first, second, third, fourth] = bankMovements;
const base = { movements: bankMovements, reconciliations: [openSheet] };
const FEE = { amount: "-15.00", reason: "Comisión del banco" };
const explained = sheet(1, {
  statement_balance: "1135.00",
  items: [FEE],
  entry_ids: [first, second, third].map((item) => item.entry_id),
});
const viewer = financeMembership({ capabilities: ["finance.view"] });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });
const main = () => screen.getByRole("main");
const patches = (backend: FinanceBackend) =>
  backend.writes.filter((write) => write.method === "PATCH");
const box = (number: string) => screen.findByRole("checkbox", { name: new RegExp(number) });
const isChosen = async (number: string) => ((await box(number)) as HTMLInputElement).checked;
const unexplained = (amount: string) =>
  waitFor(() =>
    expect(textOf(document.querySelector(".reconciliation-balance") as HTMLElement)).toContain(
      `${copy.balance.unexplained}${amount}`,
    ),
  );
async function openDetail(backend = createFinanceBackend(base), options = {}) {
  openFinance(DETAIL, backend, options);
  await screen.findByRole("heading", { level: 1, name: copy.detailTitle("24 dic 2026") });
  await screen.findAllByRole("row", { name: /BCD/ });
  return backend;
}

it("reads signed amounts exactly", () => {
  const signed = { signed: true, allowZero: true };
  expect(readAmount("-1200.5", signed)).toEqual({ value: "-1200.50" });
  expect(readAmount("-0", signed)).toEqual({ value: "0.00" });
  expect(readAmount("-5")).toHaveProperty("error");
  expect(readAmount("--5", signed)).toHaveProperty("error");
});

describe("starting one", () => {
  const form = copy.form;
  async function openForm(backend: FinanceBackend) {
    openFinance(LIST, backend);
    await userEvent.click(await screen.findByRole("button", { name: copy.begin }));
    const editor = await region(form.heading);
    await within(editor).findByRole("option", { name: "puj-01 · pesos" });
    await userEvent.selectOptions(
      within(editor).getByLabelText(copy.columns.bank),
      "puj-01 · pesos",
    );
    return editor;
  }
  const fill = async (editor: HTMLElement, date: string, balance: string) => {
    const day = within(editor).getByLabelText(form.date);
    await userEvent.clear(day);
    await userEvent.type(day, date);
    const amount = within(editor).getByLabelText(form.balance);
    await userEvent.clear(amount);
    await userEvent.type(amount, balance);
  };

  it("goes after the last closed statement, keeps its items and opens the detail", async () => {
    const backend = createFinanceBackend({
      movements: bankMovements,
      reconciliations: [closedSheet(5, { items: [FEE] })],
    });
    const editor = await openForm(backend);
    expect(await within(editor).findByText(form.last("30 nov 2026"))).toBeTruthy();
    await fill(editor, "2026-11-30", "-20");
    await press(editor, form.submit);
    expect(await within(editor).findAllByText(form.notLater("30 nov 2026"))).not.toHaveLength(0);
    expect(backend.writes).toHaveLength(0);
    await fill(editor, "2026-12-24", "-20");
    await press(editor, form.submit);
    await screen.findByRole("heading", { level: 1, name: copy.detailTitle("24 dic 2026") });
    expect(backend.writes[0].body).toMatchObject({
      expected_revision: 0,
      branch_id: "puj-01",
      currency: "DOP",
      statement_date: "2026-12-24",
      statement_balance: "-20.00",
    });
    expect(textOf(await region(copy.items.title))).toContain(FEE.reason);
  });

  it("leads to the one that is already open", async () => {
    const editor = await openForm(createFinanceBackend(base));
    const link = await within(editor).findByRole("link", { name: copy.seeOpen });
    expect(link.getAttribute("href")).toBe(DETAIL);
    expect(
      (within(editor).getByRole("button", { name: form.submit }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("checks an attempt without an answer instead of repeating it", async () => {
    const backend = createFinanceBackend({ movements: bankMovements });
    const editor = await openForm(backend);
    await fill(editor, "2026-12-24", "1135");
    backend.beforeNextWrite(() => "lose-reply");
    await press(editor, form.submit);
    await userEvent.click(await screen.findByRole("button", { name: form.check.action }));
    await screen.findByRole("heading", { level: 1, name: copy.detailTitle("24 dic 2026") });
    expect(backend.writes).toHaveLength(1);
  });
});

describe("marking movements", () => {
  it("keeps what is chosen across pages and sends it once", async () => {
    const backend = createFinanceBackend({ ...base, pageSize: 2 });
    await openDetail(backend);
    await unexplained("RD$ 1,135.00");
    await userEvent.click(await box(third.number));
    await userEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    await userEvent.click(await box(first.number));
    (await box(second.number)).focus();
    await userEvent.keyboard(" ");
    expect(screen.getByText(text.chosen(3, "RD$ 1,150.00"))).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Página anterior" }));
    expect(await isChosen(third.number)).toBe(true);
    await press(main(), text.submit.in_transit(3));
    expect(await screen.findByText(text.done.in_transit(3))).toBeTruthy();
    expect(patches(backend)).toHaveLength(1);
    expect(patches(backend)[0].body).toMatchObject({
      expected_revision: 1,
      mark_entry_ids: [third.entry_id, first.entry_id, second.entry_id],
    });
    await unexplained("RD$ -15.00");
    expect(screen.getAllByText(copy.next.less("RD$ 15.00"))).toHaveLength(2);
    expect(screen.getByText(text.none)).toBeTruthy();
  });

  it("takes marks away", async () => {
    const backend = createFinanceBackend({ ...base, reconciliations: [explained] });
    await openDetail(backend);
    await userEvent.click(screen.getByRole("button", { name: text.views.marked(3) }));
    await userEvent.click(await box(first.number));
    await press(main(), text.submit.marked(1));
    expect(await screen.findByText(text.done.marked(1))).toBeTruthy();
    expect(patches(backend)[0].body).toMatchObject({ unmark_entry_ids: [first.entry_id] });
  });

  it("applies nothing when another person changed it, and keeps only what can still be sent", async () => {
    const backend = await openDetail();
    await userEvent.click(await box(first.number));
    await userEvent.click(await box(third.number));
    backend.treasury.reconciliations.revise(openSheet.id, { entry_ids: [first.entry_id] });
    await press(main(), text.submit.in_transit(2));
    expect(await screen.findByText(copy.conflict)).toBeTruthy();
    expect(await screen.findByText(text.chosen(1, "RD$ 400.00"))).toBeTruthy();
    await screen.findByRole("button", { name: text.views.marked(1) });
    expect(screen.queryByRole("checkbox", { name: new RegExp(first.number) })).toBeNull();
    expect(backend.treasury.reconciliations.rows[0].entry_ids).toEqual([first.entry_id]);
    await press(main(), text.submit.in_transit(1));
    expect(await screen.findByText(text.done.in_transit(1))).toBeTruthy();
    expect(patches(backend)[1].body).toMatchObject({
      expected_revision: 2,
      mark_entry_ids: [third.entry_id],
    });
  });

  it("keeps the selection when neither the change nor the reading after it gets through", async () => {
    let offline = false;
    let failed = 0;
    const backend = await openDetail(undefined, {
      failReads: (path: string) => {
        const fails = offline && path.endsWith("/movements");
        if (fails) failed += 1;
        return fails;
      },
    });
    await userEvent.click(await box(third.number));
    backend.beforeNextWrite(() => {
      offline = true;
      return financeFailure(409, "conflict");
    });
    await press(main(), text.submit.in_transit(1));
    // The selection and the list on screen are read again, each on its own.
    await waitFor(() => expect(failed).toBeGreaterThan(1));
    offline = false;
    expect(await screen.findByText(text.chosen(1, "RD$ 400.00"))).toBeTruthy();
  });

  it("repeats an attempt without an answer with the same id", async () => {
    const backend = await openDetail();
    await userEvent.click(await box(fourth.number));
    backend.beforeNextWrite(() => "lose-reply");
    await press(main(), text.submit.in_transit(1));
    await press(main(), es.patterns.form.uncertainRetryOriginal);
    expect(await screen.findByText(text.done.in_transit(1))).toBeTruthy();
    const [one, two] = patches(backend);
    expect(two.body).toEqual(one.body);
    expect(backend.treasury.reconciliations.rows[0].revision).toBe(2);
  });

  it("warns before leaving with something chosen", async () => {
    await openDetail();
    await userEvent.click(await box(first.number));
    await userEvent.click(screen.getByRole("link", { name: copy.back }));
    const dialog = await screen.findByRole("alertdialog");
    await press(dialog, es.patterns.unsavedChanges.cancelStay);
    expect(await isChosen(first.number)).toBe(true);
  });
});

describe("the statement and its items", () => {
  it("notes what left with its sign, next to the ones that were there", async () => {
    const other = { amount: "7.00", reason: "Abono sin cobro" };
    const backend = await openDetail(
      createFinanceBackend({
        ...base,
        reconciliations: [sheet(1, { ...openSheet, items: [other] })],
      }),
    );
    await press(main(), copy.items.add);
    const dialog = await screen.findByRole("alertdialog");
    expect(textOf(dialog)).toContain(copy.items.dialogDescription);
    await press(dialog, copy.items.submit);
    expect(await within(dialog).findByText(es.finance.amount.required)).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText("Importe"), "15");
    await press(dialog, copy.items.submit);
    expect(await within(dialog).findByText(copy.items.reasonMissing)).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText(copy.items.reason), " Comisión  del banco ");
    await press(dialog, copy.items.submit);
    expect(await screen.findByText(copy.items.added)).toBeTruthy();
    expect(patches(backend)[0].body.items).toEqual([other, FEE]);
  });

  it("asks before taking an item away", async () => {
    const backend = await openDetail(
      createFinanceBackend({ ...base, reconciliations: [explained] }),
    );
    await press(main(), copy.items.removeOne("Salió RD$\u00a015.00", FEE.reason));
    await press(await screen.findByRole("alertdialog"), copy.items.remove);
    expect(await screen.findByText(copy.items.removed)).toBeTruthy();
    expect(patches(backend)[0].body.items).toEqual([]);
  });

  it("does not overwrite what another person noted meanwhile", async () => {
    const backend = await openDetail();
    await press(main(), copy.items.add);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText("Importe"), "15");
    await userEvent.type(within(dialog).getByLabelText(copy.items.reason), "Comisión");
    backend.treasury.reconciliations.revise(openSheet.id, { items: [FEE] });
    await press(dialog, copy.items.submit);
    expect(await within(dialog).findByText(copy.conflict)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: copy.items.submit })).toBeNull();
    await press(dialog, es.finance.actions.close);
    expect(textOf(await region(copy.items.title))).toContain(FEE.reason);
    expect(backend.treasury.reconciliations.rows[0].items).toEqual([FEE]);
  });

  it("corrects the date and the balance", async () => {
    const backend = await openDetail();
    await press(main(), copy.statement.edit);
    const dialog = await screen.findByRole("alertdialog");
    const balance = within(dialog).getByLabelText(copy.form.balance);
    await userEvent.clear(balance);
    await userEvent.type(balance, "-3.5");
    await press(dialog, copy.statement.submit);
    expect(await screen.findByText(copy.statement.saved)).toBeTruthy();
    expect(patches(backend)[0].body).toMatchObject({
      statement_date: "2026-12-24",
      statement_balance: "-3.50",
    });
  });
});

describe("closing, discarding and reopening", () => {
  const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

  it("closes only with nothing left to explain", async () => {
    await openDetail();
    expect(button(copy.closure.close).disabled).toBe(true);
    const help = document.getElementById(
      button(copy.closure.close).getAttribute("aria-describedby") ?? "",
    );
    expect(help?.textContent).toBe(copy.next.more("RD$\u00a01,135.00"));
    cleanup();
    const backend = await openDetail(
      createFinanceBackend({ ...base, reconciliations: [explained] }),
    );
    await press(main(), copy.closure.close);
    const dialog = await screen.findByRole("alertdialog");
    expect(textOf(dialog)).toContain(copy.closure.closeDescription("24 dic 2026"));
    await press(dialog, copy.closure.close);
    expect(await screen.findByText(copy.closure.closed)).toBeTruthy();
    expect(backend.writes[0].path).toBe(`${PATH}/closure`);
    await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
    expect(screen.getByText(copy.closedHelp)).toBeTruthy();
  });

  it("explains a movement that arrived just before closing", async () => {
    const backend = await openDetail(
      createFinanceBackend({ ...base, reconciliations: [explained] }),
    );
    await press(main(), copy.closure.close);
    backend.beforeNextWrite(() => financeFailure(409, "not_reconciled"));
    await press(await screen.findByRole("alertdialog"), copy.closure.close);
    expect(await screen.findByText(copy.closure.notReconciled)).toBeTruthy();
  });

  it("asks before discarding", async () => {
    const backend = await openDetail();
    await userEvent.click(await box(first.number));
    await press(main(), copy.closure.discard);
    const dialog = await screen.findByRole("alertdialog");
    expect(textOf(dialog)).toContain(copy.closure.discardDescription);
    await press(dialog, copy.closure.discard);
    expect(await screen.findByText(copy.closure.discarded)).toBeTruthy();
    expect(await screen.findByText(copy.discardedHelp)).toBeTruthy();
    expect(backend.writes.map((write) => write.path)).toEqual([`${PATH}/discard`]);
  });

  const reconciled = closedSheet(1, {
    ...explained,
    status: "closed",
    revision: 4,
    closed_by_user_id: 7,
    closed_at: "2026-12-25T13:00:00+00:00",
    closed: { book: 124000, transit: [fourth.entry_id] },
  });

  it("asks another person to reopen it, who decides it in the approvals", async () => {
    const backend = await openDetail(
      createFinanceBackend({ ...base, reconciliations: [reconciled] }),
    );
    await userEvent.click(await screen.findByRole("button", { name: copy.reopening.ask }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(
      within(dialog).getByLabelText(es.finance.reason.label),
      "Faltaba un cobro",
    );
    await press(dialog, copy.reopening.submit);
    expect(await screen.findByText(copy.reopening.requested)).toBeTruthy();
    expect(backend.writes[0].body).toMatchObject({
      expected_revision: 4,
      reason: "Faltaba un cobro",
    });
    expect(await screen.findByText(copy.pending)).toBeTruthy();
    expect(screen.queryByRole("button", { name: copy.reopening.ask })).toBeNull();
    cleanup();

    const decided = createFinanceBackend({
      ...base,
      reconciliations: [{ ...reconciled, reopening: treasuryRequest() }],
      userId: MANAGER_ID,
    });
    openFinance("/app/finanzas/aprobaciones", decided, { userId: MANAGER_ID });
    const request = await row(/Reabrir la conciliación del banco DOP · puj-01 · 24 dic 2026/);
    expect(
      within(request)
        .getByRole("link", { name: /Ver la conciliación/ })
        .getAttribute("href"),
    ).toBe(DETAIL);
    await press(request, es.finance.approvals.actions.approved);
    await press(await screen.findByRole("alertdialog"), es.finance.approvals.actions.approved);
    await waitFor(() => expect(decided.treasury.reconciliations.rows[0].status).toBe("open"));
  });

  it("explains why an earlier one, or one with another open, cannot be reopened", async () => {
    const later = closedSheet(3, { statement_date: "2026-12-25" });
    await openDetail(createFinanceBackend({ ...base, reconciliations: [reconciled, later] }));
    expect(await screen.findByText(copy.reopening.notLast("25 dic 2026"))).toBeTruthy();
    cleanup();
    const other = sheet(3, { statement_date: "2026-12-25" });
    await openDetail(createFinanceBackend({ ...base, reconciliations: [reconciled, other] }));
    expect(await screen.findByText(copy.reopening.otherOpen)).toBeTruthy();
  });
});

describe("who can see and act", () => {
  it("only shows it without the treasury permission", async () => {
    await openDetail(createFinanceBackend({ ...base, membership: viewer }), {
      membership: viewer,
    });
    expect(screen.queryByRole("checkbox")).toBeNull();
    for (const name of [copy.closure.close, copy.items.add, copy.statement.edit]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("does not find the one of another branch", async () => {
    const membership = financeMembership({
      scope: { operator_id: "alcega-rd", branch_id: "bav-02", assigned_user_id: null },
    });
    openFinance(DETAIL, createFinanceBackend({ ...base, membership }), { membership });
    expect(await screen.findByText(copy.missingTitle)).toBeTruthy();
  });

  it("lists every one with its state", async () => {
    openFinance(
      LIST,
      createFinanceBackend({ ...base, reconciliations: [openSheet, closedSheet(5)] }),
    );
    expect(textOf(await row(/24 dic 2026/))).toContain("AbiertaRD$ 1,135.00RD$ 1,135.00");
    expect(textOf(await row(/30 nov 2026/))).toContain(copy.statuses.closed);
  });
});
