// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  agencyInvoice,
  applicationOf,
  askedReversal,
  createFinanceBackend,
  creditRequest,
  december,
  directInvoice,
  dollarReceipt,
  FINANCE_NOW,
  financeMembership,
  MANAGER_ID,
  pesoReceipt,
  releaseOf,
  SOL,
} from "../e2e/finance-fixture";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.applications;
const receivable = es.finance.receivable;
const statement = es.finance.statement;
const RECEIPT = `/app/finanzas/cobros/${dollarReceipt.id}`;
const INVOICE = `/app/finanzas/facturas/${agencyInvoice.id}`;
const AGING = "/app/finanzas/por-cobrar";
const STATEMENT = `${AGING}/estado?agency=${SOL.agency_id}`;
const branchOnly = financeMembership({
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});
const partlyPaid = () => ({
  receipts: [{ ...dollarReceipt, unapplied_amount: "10000.00" }, pesoReceipt],
  applications: [applicationOf(dollarReceipt, agencyInvoice, "5000.00")],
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
const start = async (name: RegExp) => userEvent.click(await screen.findByRole("button", { name }));
const amountOf = (dialog: HTMLElement) =>
  within(dialog).getByLabelText<HTMLInputElement>(copy.dialog.amount);

describe("applying a receipt", () => {
  it("shows both balances before and after, and applies only the typed part", async () => {
    const backend = createFinanceBackend();
    openFinance(RECEIPT, backend);
    await start(/^Aplicar: VEN\/2026\/0001/);
    const dialog = await screen.findByRole("alertdialog");
    expect(amountOf(dialog).value).toBe("");
    expect(document.activeElement).toBe(amountOf(dialog));
    expect(textOf(dialog)).toContain(
      "Pendiente de la factura VEN/2026/0001Ahora 20,000.00 USDDespués —",
    );
    await userEvent.type(amountOf(dialog), "5000.25");
    expect(textOf(dialog)).toContain(
      "Sin aplicar del cobro BCU/2026/0001Ahora 15,000.00 USDDespués 9,999.75 USD",
    );
    expect(textOf(dialog)).toContain("Ahora 20,000.00 USDDespués 14,999.75 USD");
    await userEvent.dblClick(within(dialog).getByRole("button", { name: copy.dialog.submit }));
    const notice = await screen.findByText(/^Se aplicaron 5,000.25/);
    expect(document.activeElement).toBe(notice);
    expect(backend.writes).toEqual([
      {
        method: "POST",
        path: `receipts/${dollarReceipt.id}/applications`,
        body: {
          operation_id: expect.any(String),
          expected_revision: 0,
          invoice_id: agencyInvoice.id,
          amount: "5000.25",
        },
      },
    ]);
    const paid = await region(copy.title.receipt);
    expect(textOf(await within(paid).findByRole("row", { name: /VEN\/2026\/0001/ }))).toContain(
      "5,000.25 USD",
    );
  });

  it("applies from the invoice, offers the maximum and refuses more than it", async () => {
    const backend = createFinanceBackend();
    openFinance(INVOICE, backend);
    await start(/^Aplicar: BCU\/2026\/0001/);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(amountOf(dialog), "15000.01");
    await press(dialog, copy.dialog.submit);
    expect(textOf(dialog)).toContain(copy.dialog.tooMuch("15,000.00 USD"));
    expect(backend.writes).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: /^Usar 15,000.00/ }));
    await press(dialog, copy.dialog.submit);
    await screen.findByText(/^Se aplicaron 15,000.00/);
    await waitFor(async () =>
      expect(textOf(await region(copy.balance.title))).toContain(
        `${copy.balance.applied}15,000.00 USD${copy.balance.pending}5,000.00 USD`,
      ),
    );
  });

  it("does not invent what is left when somebody else used it before", async () => {
    const backend = createFinanceBackend();
    openFinance(RECEIPT, backend);
    await start(/^Aplicar: VEN/);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(amountOf(dialog), "15000");
    backend.state.receipts[0] = { ...dollarReceipt, unapplied_amount: "1.00" };
    await press(dialog, copy.dialog.submit);
    expect(await within(dialog).findByText(copy.dialog.conflict)).toBeTruthy();
    expect(within(dialog).queryByRole("button", { name: copy.dialog.submit })).toBeNull();
    expect(backend.state.applications).toEqual([]);
  });

  it("explains a closed month and keeps what was typed", async () => {
    const backend = createFinanceBackend({ periods: [{ ...december, status: "closed" }] });
    openFinance(RECEIPT, backend);
    await start(/^Aplicar: VEN/);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(amountOf(dialog), "100");
    await press(dialog, copy.dialog.submit);
    expect(await within(dialog).findByText(copy.dialog.periodClosed)).toBeTruthy();
    expect(amountOf(dialog).value).toBe("100");
  });

  it("retries a lost answer without applying twice", async () => {
    const backend = createFinanceBackend();
    openFinance(RECEIPT, backend);
    await start(/^Aplicar: VEN/);
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(amountOf(dialog), "100");
    backend.beforeNextWrite(() => "lose-reply");
    await press(dialog, copy.dialog.submit);
    await userEvent.click(
      await within(dialog).findByRole("button", {
        name: es.patterns.form.uncertainRetryOriginal,
      }),
    );
    await screen.findByText(/^Se aplicaron 100.00/);
    expect(backend.state.applications).toHaveLength(1);
  });

  it("does not offer it without the permission, nor a receipt that waits for its reversal", async () => {
    openFinance(RECEIPT, createFinanceBackend(), {
      membership: financeMembership({ capabilities: ["finance.view", "finance.treasury"] }),
    });
    await region(copy.title.receipt);
    expect(screen.queryByRole("region", { name: copy.candidates.receipt })).toBeNull();
    cleanup();
    openFinance(
      INVOICE,
      createFinanceBackend({ receipts: [{ ...dollarReceipt, reversal: askedReversal() }] }),
    );
    expect(await screen.findByText(copy.waitsReversal)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Aplicar: BCU/ })).toBeNull();
  });
});

describe("undoing an application", () => {
  it("is asked with a reason and decided by another person", async () => {
    const backend = createFinanceBackend(partlyPaid());
    openFinance(RECEIPT, backend);
    await start(/^Deshacer la aplicación: VEN/);
    const dialog = await screen.findByRole("alertdialog");
    expect(textOf(dialog)).toContain(copy.undoEffect("5,000.00 USD"));
    await press(dialog, copy.undoSubmit);
    expect(await within(dialog).findByText(copy.undoReason)).toBeTruthy();
    await userEvent.type(within(dialog).getByLabelText(es.finance.reason.label), "Otra factura");
    await press(dialog, copy.undoSubmit);
    expect(document.activeElement).toBe(await screen.findByText(copy.undoRequested));
    expect(await screen.findByRole("link", { name: copy.waiting })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Deshacer/ })).toBeNull();
    const [request] = backend.state.approvals;
    cleanup();

    const others = createFinanceBackend({ ...partlyPaid(), userId: MANAGER_ID });
    others.state.approvals.unshift(request);
    openFinance("/app/finanzas/aprobaciones", others, { userId: MANAGER_ID });
    await press(
      await row(/Retirar USD 5000.00 del cobro BCU\/2026\/0001 aplicado a la factura VEN/),
      es.finance.approvals.actions.approved,
    );
    await press(await screen.findByRole("alertdialog"), es.finance.approvals.actions.approved);
    await waitFor(() => expect(others.state.applications[0].status).toBe("released"));
    cleanup();
    openFinance(RECEIPT, others, { userId: MANAGER_ID });
    const released = await row(/VEN\/2026\/0001.*Se retiraron/);
    expect(textOf(released)).toContain(copy.causes.application_release);
    expect(within(released).queryByRole("button", { name: /^Deshacer/ })).toBeNull();
  });

  it("explains what belongs to another branch instead of leaving it empty", async () => {
    const backend = createFinanceBackend({
      membership: branchOnly,
      applications: [
        applicationOf(dollarReceipt, agencyInvoice, "5000.00", {
          receipt_id: null,
          receipt_number: null,
        }),
      ],
    });
    openFinance(INVOICE, backend, { membership: branchOnly });
    const hidden = await row(/Cobro de otra sucursal/);
    expect(textOf(hidden)).toContain("5,000.00 USD");
    expect(within(hidden).queryByRole("button")).toBeNull();
    expect(screen.getByText(copy.otherBranchHelp)).toBeTruthy();
  });
});

describe("the balance of an invoice", () => {
  it("tells why a credit note freed money already collected", async () => {
    const note = creditRequest(agencyInvoice, [agencyInvoice.lines[0].service_id], {
      status: "issued",
      number: "NCR/2026/0001",
      note_date: "2026-12-25",
    });
    openFinance(
      INVOICE,
      createFinanceBackend({
        notes: [note],
        applications: [
          applicationOf(dollarReceipt, agencyInvoice, "15000.00", {
            revision: 2,
            applied_amount: "8000.00",
            releases: [releaseOf("credit_note", "7000.00", note.approval_id)],
          }),
        ],
      }),
    );
    const balance = await region(copy.balance.title);
    expect(textOf(balance)).toContain(
      "Total facturado20,000.00 USDAcreditado con notas12,000.00 USDCobrado8,000.00 USDPendiente0.00 USD",
    );
    expect(
      (
        await within(balance).findByRole("link", { name: "Ver la nota NCR/2026/0001" })
      ).getAttribute("href"),
    ).toBe(`/app/finanzas/notas/${note.id}`);
    expect(textOf(balance)).toContain(copy.balance.freed("7,000.00 USD"));
    expect(textOf(await row(/BCU\/2026\/0001/))).toContain(copy.causes.credit_note);
  });
});

describe("who owes what", () => {
  it("separates currencies, ages from due dates and filters overdue invoice balances", async () => {
    const old = {
      ...agencyInvoice,
      id: `${agencyInvoice.id.slice(0, -1)}9`,
      number: "VEN/2026/0090",
      invoice_date: "2026-11-10",
      due_date: "2026-11-10",
    };
    const notDue = {
      ...agencyInvoice,
      id: `${agencyInvoice.id.slice(0, -1)}8`,
      number: "VEN/2026/0091",
      invoice_date: "2026-12-25",
      due_date: "2027-01-10",
    };
    const backend = createFinanceBackend({
      invoices: [agencyInvoice, old, notDue, directInvoice],
    });
    openFinance(AGING, backend);
    const termsLink = await screen.findByRole("link", { name: receivable.paymentTerms.open });
    expect(termsLink.getAttribute("href")).toBe("/app/finanzas/por-cobrar/plazos");

    const agency = await row(/^Agencia Sol Sintética/);
    expect(textOf(agency)).toBe(
      "Agencia Sol SintéticaDólares20,000.00 USD20,000.00 USD20,000.00 USD0.00 USD0.00 USD60,000.00 USD",
    );
    const totals = await region(receivable.totalsTitle);
    expect(within(totals).getAllByRole("row")).toHaveLength(3);
    expect(textOf(totals)).toContain("RD$ 9,000.00");

    const balancesRegion = await region(receivable.balances.title);
    expect(within(balancesRegion).getAllByRole("row").length).toBeGreaterThanOrEqual(4);
    expect(
      textOf(await within(balancesRegion).findByRole("row", { name: /VEN\/2026\/0001/ })),
    ).toContain("24 dic 202624 dic 20261 día20,000.00 USD");
    expect(
      backend.requests.some(
        (req) => req.path.endsWith("invoice-balances") && req.search.includes("status=open"),
      ),
    ).toBe(true);

    await userEvent.selectOptions(
      within(balancesRegion).getByLabelText(receivable.balances.overdueLabel),
      "true",
    );
    await waitFor(() =>
      expect(
        backend.requests.some(
          (req) => req.path.endsWith("invoice-balances") && req.search.includes("overdue=true"),
        ),
      ).toBe(true),
    );
    expect(within(balancesRegion).queryByText("VEN/2026/0091")).toBeNull();

    const link = within(agency).getByRole("link");
    expect(link.getAttribute("href")).toContain(`agency=${SOL.agency_id}`);
    await userEvent.click(link);
    expect(
      await screen.findByRole("heading", { level: 1, name: statement.titleOf(SOL.agency_name) }),
    ).toBeTruthy();
  });

  it("shows the statement of one currency at a time, overdue balance and credit in favor", async () => {
    const backend = createFinanceBackend({
      receipts: [{ ...dollarReceipt, amount: "25000.00", unapplied_amount: "25000.00" }],
    });
    const router = openFinance(`${STATEMENT}&currency=USD`, backend);
    const summaryRegion = await region(statement.summary);
    expect(textOf(summaryRegion)).toContain(`${statement.balance}5,000.00 USD a favor del cliente`);
    expect(textOf(summaryRegion)).toContain("Vencido al 25 dic 202620,000.00 USD");
    expect(await row(/^Cobro BCU\/2026\/0001/)).toBeTruthy();
    expect(textOf(await row(/^Cobro BCU/))).toContain("-25,000.00 USD");
    await userEvent.click(screen.getByRole("button", { name: "Pesos" }));
    expect(await screen.findByText(statement.emptyTitle)).toBeTruthy();
    expect(router.state.location.search).toMatchObject({ currency: "DOP" });
    expect(backend.requests.at(-1)?.search).toContain("currency=DOP");
  });

  it("explains the limit of one branch, a missing customer and a failure", async () => {
    openFinance(`${STATEMENT}&currency=USD`, createFinanceBackend({ membership: branchOnly }), {
      membership: branchOnly,
    });
    expect(await screen.findByText(statement.branchNotice)).toBeTruthy();
    cleanup();
    openFinance(`${AGING}/estado`, createFinanceBackend());
    expect(await screen.findByText(statement.noCustomer)).toBeTruthy();
    cleanup();
    openFinance(AGING, createFinanceBackend(), {
      failReads: (path) => path.endsWith("receivables-aging"),
    });
    expect(await screen.findByText("Servicio no disponible.")).toBeTruthy();
    cleanup();
    openFinance(AGING, createFinanceBackend({ invoices: [] }));
    expect(await screen.findByText(receivable.emptyTitle)).toBeTruthy();
  });
});
