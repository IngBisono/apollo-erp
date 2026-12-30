// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINANCE_NOW,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  TODAY,
} from "../e2e/finance-fixture";
import {
  accountant,
  bill,
  detail,
  payables,
  service,
  supplier,
  supplierBackend,
} from "../e2e/supplier-invoice-fixture";
import { treasuryRequest } from "../e2e/treasury-fixture";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.suppliers;
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const choose = async (n: number) =>
  userEvent.click(await screen.findByRole("checkbox", { name: new RegExp(`RES-${n} `) }));
const charge = (n: number) =>
  screen.getByRole("textbox", { name: new RegExp(`${copy.charged} RES-${n} `) });
async function setCharge(n: number, amount: string) {
  const input = charge(n);
  await userEvent.clear(input);
  await userEvent.type(input, amount);
}
function start(url = payables) {
  const backend = supplierBackend();
  openFinance(url, backend, { membership: accountant });
  return backend;
}
const success = (pending = false) => ({
  status: 200,
  body: { data: { ...bill, status: pending ? "pending" : "registered" } },
});

describe("services awaiting a supplier invoice", () => {
  it("keeps each chosen service and its charge across pages, and asks about offsetting differences", async () => {
    const backend = start();
    expect(within(await row(/RES-3/)).queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(copy.missing.cost_rule_pending)).toBeTruthy();
    await choose(1);
    expect(within(await row(/RES-4/)).queryByRole("checkbox")).toBeNull();
    expect(within(await row(/RES-6/)).queryByRole("checkbox")).toBeNull();
    const number = screen.getByLabelText(copy.number);
    await userEvent.type(number, "PRO-009");
    await setCharge(1, "1450.14");
    await press(document.body, es.patterns.table.nextPage);
    await choose(2);
    await setCharge(2, "1450.12");
    expect(textOf(document.body)).toContain("RD$ 2,900.26");
    expect(screen.getByText(copy.needsApproval)).toBeTruthy();
    await press(document.body, copy.propose);
    expect(backend.writes).toHaveLength(0);
    await userEvent.type(screen.getByLabelText(es.finance.reason.label), "Ajuste de centavos");
    backend.beforeNextWrite(() => success(true));
    await press(document.body, copy.propose);
    await screen.findByText(copy.proposed);
    expect(backend.writes[0].body).toEqual({
      operation_id: expect.any(String),
      expected_revision: 0,
      supplier_id: supplier.id,
      number: "PRO-009",
      invoice_date: TODAY,
      currency: "DOP",
      reason: "Ajuste de centavos",
      total_amount: "2900.26",
      lines: [
        { service_id: service(1).service_id, cost_revision: 2, no_show: false, amount: "1450.14" },
        { service_id: service(2).service_id, cost_revision: 2, no_show: false, amount: "1450.12" },
      ],
    });
  });
  it("rejects more than 92 inclusive days and limits a branch user to the assigned branch", async () => {
    const membership = { ...accountant, scope: { ...accountant.scope, branch_id: "puj-01" } };
    const backend = supplierBackend({ membership });
    openFinance(`${payables}?from=2026-09-30&to=2026-12-31&branch=bav-02`, backend, { membership });
    await screen.findByText(copy.invalid);
    expect(backend.observed.some((path) => path.includes("payable-services"))).toBe(false);
    expect(screen.queryByLabelText(es.finance.treasury.branch)).toBeNull();
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-10-01" } });
    await choose(1);
    const read = backend.observed.find((path) => path.includes("payable-services"));
    expect(read).toContain("branch_id=puj-01");
    expect(backend.observed.join()).not.toMatch(/bav-02|receipt-branches/);
  });
  it("makes no-show a separate explicit choice and sends no number without a document", async () => {
    const backend = start();
    await choose(1);
    expect(screen.queryByText(/RES-5/)).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText(copy.execution), "no_show");
    await choose(5);
    expect(screen.getByText(copy.needsApproval)).toBeTruthy();
    await userEvent.type(screen.getByLabelText(copy.number), "not sent");
    await userEvent.click(screen.getByLabelText(copy.without));
    await userEvent.type(screen.getByLabelText("Motivo"), "El proveedor exige el cargo");
    backend.beforeNextWrite(() => success(true));
    await press(document.body, copy.propose);
    await screen.findByText(copy.proposed);
    expect(backend.writes[0].body).not.toHaveProperty("number");
    expect(backend.writes[0].body).toMatchObject({
      without_document: true,
      lines: [{ no_show: false }, { no_show: true }],
    });
  });
  it("does not infer an absent document from an empty number", async () => {
    const backend = start();
    await choose(1);
    await press(document.body, copy.submit);
    await screen.findByText(copy.missingNumber);
    await userEvent.click(screen.getByLabelText(copy.without));
    expect(screen.getByText(copy.needsApproval)).toBeTruthy();
    await press(document.body, copy.propose);
    expect(backend.writes).toHaveLength(0);
    expect(document.activeElement).toBe(screen.getByLabelText("Motivo"));
  });
  it.each([
    ...Object.entries(copy.conflicts),
    ...Object.entries(es.finance.posting.obstacles).filter(([key]) => key !== "cash_day_closed"),
  ])("explains %s and keeps the draft", async (code, message) => {
    const backend = start();
    await choose(1);
    await userEvent.type(screen.getByLabelText(copy.number), "FP-17");
    await setCharge(1, "1450.13");
    backend.beforeNextWrite(() => financeFailure(409, code));
    await press(document.body, copy.submit);
    await screen.findByText(message);
    expect((screen.getByLabelText(copy.number) as HTMLInputElement).value).toBe("FP-17");
    expect((charge(1) as HTMLInputElement).value).toBe("1450.13");
  });
  it("retries the original operation after a lost reply, even after a double click", async () => {
    const backend = start();
    await choose(1);
    await userEvent.type(screen.getByLabelText(copy.number), "FP-17");
    backend.beforeNextWrite(() => financeFailure(503, "service_unavailable"));
    await userEvent.dblClick(screen.getByRole("button", { name: copy.submit }));
    await screen.findByText(es.patterns.form.uncertainTitle);
    expect(backend.writes).toHaveLength(1);
    backend.beforeNextWrite(() => success());
    await press(document.body, es.patterns.form.uncertainRetryOriginal);
    await screen.findByText(copy.saved);
    expect(backend.writes).toHaveLength(2);
    expect(backend.writes[1]).toEqual(backend.writes[0]);
  });
  it("shows a rejection that happened before a lost reply was checked", async () => {
    const backend = supplierBackend({ invoice: { ...bill, status: "rejected" } });
    openFinance(payables, backend, { membership: accountant });
    await choose(1);
    await userEvent.type(screen.getByLabelText(copy.number), bill.number ?? "");
    await setCharge(1, bill.total_amount);
    await userEvent.type(screen.getByLabelText("Motivo"), "Espera");
    backend.beforeNextWrite(() => financeFailure(503, "service_unavailable"));
    await press(document.body, copy.propose);
    await screen.findByText(es.patterns.form.uncertainTitle);
    await press(document.body, copy.check.action);
    await screen.findByText(copy.status.rejected);
    expect(screen.queryByText(copy.saved)).toBeNull();
    expect(backend.writes).toHaveLength(1);
    expect(backend.observed).toContain(
      `finance/supplier-invoices/${backend.writes[0].body.operation_id}`,
    );
  });
});

describe("supplier invoice access and decisions", () => {
  it.each(["reservations", "sales", "operations"] as const)(
    "does not read, display or cache financial data for %s",
    async (profile) => {
      const membership = financeMembership({ profile, capabilities: [`${profile}.view`] });
      const backend = supplierBackend({ membership });
      const router = openFinance(detail, backend, { membership });
      await screen.findByRole("heading", { name: es.routes.forbidden.heading, level: 1 });
      expect(backend.observed).toEqual([]);
      expect(document.body.textContent).not.toMatch(/TR-218|1,450\.13|Traslados del Este/);
      expect(router.options.context.queryClient.getQueryCache().getAll()).toHaveLength(0);
    },
  );
  it("does not request posting data or offer selection to a reader", async () => {
    const membership = financeMembership({ capabilities: ["finance.view"] });
    const backend = supplierBackend({ membership });
    openFinance(payables, backend, { membership });
    await row(/RES-1/);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(backend.observed.join()).not.toMatch(/periods|exchange-rates/);
  });
  it("prevents a decision from the list and shows a requester the reason and differences", async () => {
    const backend = start("/app/finanzas/aprobaciones");
    const request = await row(/Factura TR-218/);
    expect(within(request).queryByRole("button")).toBeNull();
    await userEvent.click(within(request).getByRole("link"));
    await screen.findByText(es.finance.approvals.ownRequest);
    expect(screen.getByText(copy.more("RD$ 48.87"))).toBeTruthy();
    expect(screen.getByText(copy.changes.cost)).toBeTruthy();
    expect(screen.getByText(bill.approval?.reason ?? "")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Aprobar" })).toBeNull();
    expect(backend.writes).toHaveLength(0);
  });
  it("requires the full invoice and only permits rejection with missing prerequisites", async () => {
    const invoice = { ...bill, obstacles: ["rate_missing", "period_not_open"] as const };
    openFinance(detail, supplierBackend({ invoice }), {
      membership: accountant,
      userId: MANAGER_ID,
    });
    await screen.findByText(copy.approvalBlocked);
    expect((screen.getByRole("button", { name: "Aprobar" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect((screen.getByRole("button", { name: "Rechazar" }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });
  it("sends the revision and reason when requesting a void", async () => {
    const invoice = {
      ...bill,
      status: "registered" as const,
      revision: 2,
      approval: treasuryRequest({ status: "approved" }),
    };
    const backend = supplierBackend({ invoice });
    openFinance(detail, backend, { membership: accountant });
    await userEvent.click(await screen.findByRole("button", { name: copy.requestVoid }));
    const dialog = await screen.findByRole("alertdialog");
    await press(dialog, copy.requestVoid);
    expect(backend.writes).toHaveLength(0);
    await userEvent.type(within(dialog).getByLabelText("Motivo"), "Documento sustituido");
    backend.beforeNextWrite(() => success());
    await press(dialog, copy.requestVoid);
    await waitFor(() =>
      expect(backend.writes[0].body).toMatchObject({
        expected_revision: 2,
        reason: "Documento sustituido",
      }),
    );
    expect(backend.writes[0].path).toBe(`supplier-invoices/${bill.id}/void`);
  });
});
