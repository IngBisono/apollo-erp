// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  askedReversal,
  createFinanceBackend,
  december,
  directSale,
  dollarReceipt,
  exchangeRate,
  FINANCE_NOW,
  type FinanceBackend,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  pesoReceipt,
  SOL,
  usedRate,
} from "../e2e/finance-fixture";
import { readAmount, subtractAmount } from "../src/features/finance/finance-helpers";
import { hasCardNumber } from "../src/features/finance/receipt-helpers";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.receipts;
const form = copy.form;
const posting = es.finance.posting;
const LIST = "/app/finanzas/cobros";
const DETAIL = `${LIST}/${dollarReceipt.id}`;
const viewer = financeMembership({ capabilities: ["finance.view"] });
const branchOnly = financeMembership({
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });

async function openForm() {
  await userEvent.click(await screen.findByRole("button", { name: copy.register }));
  const editor = await region(form.heading);
  await within(editor).findByRole("option", { name: SOL.agency_name });
  return editor;
}
const field = (editor: HTMLElement, label: string) => within(editor).getByLabelText(label);
async function fill(
  editor: HTMLElement,
  { currency = "DOP", method = "cash", amount = "1500.5", branch = "puj-01", reference = "" } = {},
) {
  await userEvent.selectOptions(field(editor, form.agency), SOL.agency_id);
  await userEvent.selectOptions(field(editor, copy.filters.branch), branch);
  await userEvent.selectOptions(field(editor, copy.columns.method), method);
  await userEvent.selectOptions(field(editor, es.finance.billing.filters.currency), currency);
  await userEvent.type(field(editor, copy.columns.amount), amount);
  if (reference) await userEvent.type(field(editor, copy.reference), reference);
}
const registered = (backend: FinanceBackend) =>
  backend.writes.filter((write) => write.path === "receipts");

describe("amounts and references", () => {
  it.each([
    ["1500.5", { value: "1500.50" }],
    [" 007 ", { value: "7.00" }],
    ["9999999999.99", { value: "9999999999.99" }],
    ["", { error: es.finance.amount.required }],
    ["1,500", { error: es.finance.amount.comma }],
    ["1500.555", { error: es.finance.amount.decimals }],
    ["0.00", { error: es.finance.amount.positive }],
    ["-5", { error: es.finance.amount.format }],
    ["12345678901", { error: es.finance.amount.tooLarge }],
  ])("reads «%s» without rounding it", (typed, expected) => {
    expect(readAmount(typed)).toEqual(expected);
  });

  it("subtracts exactly", () => {
    expect(subtractAmount("9999999999.99", "0.02")).toBe("9999999999.97");
    expect(subtractAmount("5.00", "5.00")).toBe("0.00");
  });

  it("recognizes a card number and nothing else", () => {
    // Published test number of a card network.
    expect(hasCardNumber("pago 4111 1111 1111 1111")).toBe(true);
    expect(hasCardNumber("TRF-4111111111111112")).toBe(false);
    expect(hasCardNumber("TRF-2026-551")).toBe(false);
  });
});

describe("the list of receipts", () => {
  it("shows what is left to apply and filters by it", async () => {
    const backend = createFinanceBackend({
      receipts: [{ ...dollarReceipt, unapplied_amount: "0.00" }, pesoReceipt],
    });
    const router = openFinance(LIST, backend);
    expect(textOf(await row(/BCU\/2026\/0001/))).toContain("15,000.00 USD0.00 USD");
    expect(textOf(await row(/CJD\/2026\/0008/))).toContain("RD$ 9,000.00RD$ 9,000.00");
    await userEvent.selectOptions(screen.getByLabelText(copy.filters.unapplied), "true");
    await waitFor(() => expect(screen.queryByRole("row", { name: /BCU/ })).toBeNull());
    expect(router.state.location.search).toMatchObject({ unapplied: "true" });
    await userEvent.selectOptions(await screen.findByLabelText(copy.filters.branch), "puj-01");
    expect(await screen.findByText(es.finance.filters.emptyTitle)).toBeTruthy();
    expect(backend.requests.at(-1)?.search).toContain("branch_id=puj-01");
  });

  it("explains an empty list and a failure", async () => {
    openFinance(LIST, createFinanceBackend({ receipts: [] }));
    expect(await screen.findByText(copy.emptyTitle)).toBeTruthy();
    cleanup();
    openFinance(LIST, createFinanceBackend(), {
      failReads: (path) => path.endsWith("/receipts"),
    });
    expect(await screen.findByText("Servicio no disponible.")).toBeTruthy();
  });

  it("shows a single branch its own and does not offer the others", async () => {
    openFinance(LIST, createFinanceBackend({ membership: branchOnly }), {
      membership: branchOnly,
    });
    expect(await row(/BCU/)).toBeTruthy();
    expect(screen.queryByRole("row", { name: /CJD/ })).toBeNull();
    expect(screen.getByText(copy.branchNotice)).toBeTruthy();
    expect(screen.queryByLabelText(copy.filters.branch)).toBeNull();
    const editor = await openForm();
    const branches = within(field(editor, copy.filters.branch)).getAllByRole("option");
    expect(branches.map((option) => option.textContent)).toEqual(["puj-01"]);
  });

  it("does not offer registering without the permission", async () => {
    openFinance(LIST, createFinanceBackend(), { membership: viewer });
    await row(/BCU/);
    expect(screen.queryByRole("button", { name: copy.register })).toBeNull();
  });
});

describe("registering a receipt", () => {
  it("says where the money goes and registers it once on a double click", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    expect(textOf(editor)).toContain(form.goesToHint);
    await fill(editor);
    expect(textOf(editor)).toContain(
      "Entrarán RD$ 1,500.50 en: Caja en pesos de la sucursal puj-01.",
    );
    await userEvent.dblClick(within(editor).getByRole("button", { name: form.submit }));
    const saved = await screen.findByText(/^Se registró el cobro CJD\/2026\/0012/);
    expect(document.activeElement).toBe(saved);
    expect(registered(backend).map((write) => write.body)).toEqual([
      {
        operation_id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        expected_revision: 0,
        agency_id: SOL.agency_id,
        branch_id: "puj-01",
        method: "cash",
        currency: "DOP",
        amount: "1500.50",
        receipt_date: "2026-12-25",
      },
    ]);
    expect(await row(/CJD\/2026\/0012/)).toBeTruthy();
  });

  it("registers a direct sale to the holder of the reservation that was found", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor);
    await userEvent.selectOptions(field(editor, form.customer), "holder");
    await userEvent.type(field(editor, form.code), "R-999");
    await press(editor, form.submit);
    expect(within(editor).getByText(form.missing.sale)).toBeTruthy();
    await press(editor, form.search);
    expect(await within(editor).findByText(form.saleNotFound)).toBeTruthy();
    await userEvent.clear(field(editor, form.code));
    await userEvent.type(
      field(editor, form.code),
      `${directSale.reservation_code.toLowerCase()}{Enter}`,
    );
    expect(
      await within(editor).findByText(
        form.saleFound(directSale.reservation_code, directSale.holder_name),
      ),
    ).toBeTruthy();
    await press(editor, form.submit);
    await screen.findByText(/^Se registró el cobro/);
    const [write] = registered(backend);
    expect(write.body.reservation_id).toBe(directSale.reservation_id);
    expect(write.body).not.toHaveProperty("agency_id");
  });

  it("demands a reference outside cash and refuses a card number", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor, { method: "terminal" });
    await press(editor, form.submit);
    expect(within(editor).getByText(form.missing.reference)).toBeTruthy();
    expect(document.activeElement).toBe(field(editor, copy.reference));
    await userEvent.type(field(editor, copy.reference), "4111-1111-1111-1111");
    await press(editor, form.submit);
    expect(within(editor).getByText(form.missing.card)).toBeTruthy();
    expect(registered(backend)).toEqual([]);
  });

  it("warns that the rate of the day is missing, keeps the form and goes on when it is approved", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor, { currency: "USD" });
    expect(await within(editor).findByText(posting.obstacles.rate_missing)).toBeTruthy();
    await press(editor, form.submit);
    expect(await within(editor).findAllByText(posting.obstacles.rate_missing)).toHaveLength(2);
    expect((field(editor, copy.columns.amount) as HTMLInputElement).value).toBe("1500.5");
    backend.state.rates.push(exchangeRate({ status: "approved", revision: 2 }));
    await press(editor, posting.checkAgain);
    await waitFor(() =>
      expect(within(editor).queryByRole("button", { name: posting.checkAgain })).toBeNull(),
    );
    await press(editor, form.submit);
    expect(await screen.findByText(/^Se registró el cobro CJU/)).toBeTruthy();
  });

  it("warns about a closed month, also when it closes after the form was opened", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor);
    backend.state.periods = [{ ...december, status: "closed", revision: 2 }];
    await press(editor, form.submit);
    expect(await within(editor).findAllByText(posting.obstacles.period_not_open)).toHaveLength(2);
    expect((field(editor, copy.columns.amount) as HTMLInputElement).value).toBe("1500.5");
  });

  it("uses the reason that the server gives", async () => {
    const backend = createFinanceBackend({ rates: [usedRate] });
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor);
    backend.beforeNextWrite(() => financeFailure(409, "period_not_open"));
    await press(editor, form.submit);
    expect(await within(editor).findByText(posting.obstacles.period_not_open)).toBeTruthy();
  });

  it("checks a lost answer instead of registering again", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor);
    backend.beforeNextWrite(() => "lose-reply");
    await press(editor, form.submit);
    await userEvent.click(await within(editor).findByRole("button", { name: form.check.action }));
    expect(await screen.findByText(/^Se registró el cobro CJD\/2026\/0012/)).toBeTruthy();
    expect(registered(backend)).toHaveLength(1);
    expect(backend.state.receipts).toHaveLength(3);
  });

  it("says that it was not registered and sends the same attempt again", async () => {
    const backend = createFinanceBackend();
    openFinance(LIST, backend);
    const editor = await openForm();
    await fill(editor);
    backend.beforeNextWrite(() => financeFailure(503, "service_unavailable"));
    await press(editor, form.submit);
    await userEvent.click(await within(editor).findByRole("button", { name: form.check.action }));
    expect(await within(editor).findByText(form.check.missing)).toBeTruthy();
    await press(editor, es.patterns.form.uncertainRetryOriginal);
    expect(await screen.findByText(/^Se registró el cobro/)).toBeTruthy();
    const [first, second] = registered(backend).map((write) => write.body);
    expect(second).toEqual(first);
    expect(backend.state.receipts).toHaveLength(3);
  });

  it("explains that no branch is ready", async () => {
    openFinance(LIST, createFinanceBackend({ branches: [] }));
    await userEvent.click(await screen.findByRole("button", { name: copy.register }));
    expect(await screen.findByText(form.noBranches)).toBeTruthy();
  });
});

describe("the detail and its reversal", () => {
  it("shows the entry and asks for the reversal with a reason", async () => {
    const backend = createFinanceBackend({
      receipts: [{ ...dollarReceipt, unapplied_amount: "3000.00" }],
    });
    openFinance(DETAIL, backend);
    const summary = await region(copy.summary);
    expect(textOf(summary)).toContain("Banco en dólares de la sucursal puj-01");
    expect(textOf(summary)).toContain(`${copy.applied}12,000.00 USD`);
    expect(
      within(summary).getByRole("link", { name: dollarReceipt.number }).getAttribute("href"),
    ).toBe(`/app/finanzas/asientos/${dollarReceipt.entry_id}`);

    await press(await region(copy.reversal.title), copy.reversal.ask);
    const dialog = await screen.findByRole("alertdialog");
    expect(textOf(dialog)).toContain(copy.reversal.hintApplied("12,000.00 USD"));
    await press(dialog, copy.reversal.submit);
    expect(await within(dialog).findByText(copy.reversal.reasonMissing)).toBeTruthy();
    await userEvent.type(
      within(dialog).getByLabelText(es.finance.reason.label),
      "Se registró dos veces",
    );
    await press(dialog, copy.reversal.submit);
    const notice = await screen.findByText(copy.reversal.requested);
    expect(document.activeElement).toBe(notice);
    expect(backend.writes).toEqual([
      {
        method: "POST",
        path: `receipts/${dollarReceipt.id}/reversal`,
        body: {
          operation_id: expect.any(String),
          expected_revision: 1,
          reason: "Se registró dos veces",
        },
      },
    ]);
    expect(await screen.findByText(new RegExp(copy.reversal.pendingHelp))).toBeTruthy();
    expect(screen.queryByRole("button", { name: copy.reversal.ask })).toBeNull();
  });

  it("does not offer it without the permission nor explain what is missing as an error", async () => {
    openFinance(DETAIL, createFinanceBackend(), { membership: viewer });
    await region(copy.summary);
    expect(screen.queryByRole("region", { name: copy.reversal.title })).toBeNull();
    cleanup();
    openFinance(`${LIST}/${pesoReceipt.id}`, createFinanceBackend({ membership: branchOnly }), {
      membership: branchOnly,
    });
    expect(await screen.findByText(copy.missingTitle)).toBeTruthy();
  });

  it("is decided by another person in the approvals and never by who asked", async () => {
    const receipts = [{ ...dollarReceipt, unapplied_amount: "3000.00", reversal: askedReversal() }];
    openFinance("/app/finanzas/aprobaciones", createFinanceBackend({ receipts }));
    const own = await row(/Reversar el cobro BCU\/2026\/0001/);
    expect(textOf(own)).toContain("retira 12000.00 aplicado a facturas");
    expect(textOf(own)).toContain(es.finance.approvals.ownRequest);
    expect(within(own).queryByRole("button")).toBeNull();
    cleanup();

    const backend = createFinanceBackend({ receipts, userId: MANAGER_ID });
    openFinance("/app/finanzas/aprobaciones", backend, { userId: MANAGER_ID });
    const request = await row(/Reversar el cobro BCU\/2026\/0001/);
    await press(request, es.finance.approvals.actions.approved);
    const dialog = await screen.findByRole("alertdialog");
    await press(dialog, es.finance.approvals.actions.approved);
    await waitFor(() => expect(backend.state.receipts[0].status).toBe("reversed"));
    cleanup();
    openFinance(DETAIL, backend, { userId: MANAGER_ID });
    expect(await screen.findByText(copy.reversedHelp)).toBeTruthy();
    expect(textOf(await region(copy.reversal.title))).toContain("BCU/2026/0099");
    expect(screen.getByRole("button", { name: copy.download })).toBeTruthy();
  });

  it("downloads the receipt PDF and retries a lost answer with the same operation id", async () => {
    const saved: string[] = [];
    Object.assign(URL, { createObjectURL: () => "blob:receipt", revokeObjectURL: () => {} });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push(this.download);
    });
    try {
      const backend = createFinanceBackend();
      backend.beforeNextWrite(() => "lose-reply");
      openFinance(DETAIL, backend, { membership: viewer });
      const downloadButton = await screen.findByRole("button", { name: copy.download });
      await userEvent.click(downloadButton);
      expect((await screen.findByRole("alert")).textContent).toBeTruthy();
      expect(saved).toEqual([]);
      await userEvent.click(downloadButton);
      await waitFor(() => expect(saved).toEqual(["recibo-BCU-2026-0001.pdf"]));
      expect(screen.queryByRole("alert")).toBeNull();
      await userEvent.click(downloadButton);
      await waitFor(() => expect(saved).toHaveLength(2));
      const [first, second, third] = backend.writes.map((write) => write.body.operation_id);
      expect(second).toBe(first);
      expect(third).not.toBe(first);
      expect(backend.writes[0].path).toBe(`receipts/${dollarReceipt.id}/pdf`);
    } finally {
      click.mockRestore();
    }
  });
});
