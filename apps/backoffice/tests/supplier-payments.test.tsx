// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FINANCE_NOW,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  TODAY,
} from "../e2e/finance-fixture";
import { supplier } from "../e2e/supplier-invoice-fixture";
import {
  branchTreasurer,
  openInvoice1,
  openInvoice2,
  ownInvoice,
  PAYER_ID,
  paymentsPath,
  pendingPaymentId,
  postedPayment,
  postedPaymentId,
  reader,
  supplierPaymentBackend,
  treasurer,
  usdInvoice,
} from "../e2e/supplier-payment-fixture";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const copy = es.finance.suppliers;
const payCopy = copy.payments;
const formCopy = payCopy.form;

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function openRegisterForm(backend = supplierPaymentBackend(), userId = PAYER_ID) {
  openFinance(paymentsPath, backend, { membership: treasurer, userId });
  await userEvent.click(await screen.findByRole("button", { name: payCopy.register }));
  const form = await screen.findByRole("region", { name: formCopy.heading });
  return { backend, form };
}

describe("supplier payments list and detail", () => {
  it("lists payments with text status, filters, and shows full detail with entries and advance", async () => {
    const backend = supplierPaymentBackend();
    openFinance(paymentsPath, backend, { membership: treasurer, userId: PAYER_ID });
    expect(textOf(await row(/25 dic 2026/))).toContain(payCopy.statuses.pending);
    expect(textOf(await row(/24 dic 2026/))).toContain(payCopy.statuses.posted);
    expect(textOf(document.body)).toContain(payCopy.subtitle);
    expect(textOf(document.body)).not.toContain(copy.subtitle);

    await userEvent.selectOptions(screen.getByLabelText(es.patterns.filters.statusLabel), "posted");
    await waitFor(() => {
      expect(within(screen.getByRole("table")).queryByText(payCopy.statuses.pending)).toBeNull();
    });

    await userEvent.click(screen.getByRole("link", { name: /24 dic 2026/ }));
    await screen.findByRole("heading", { name: /Pago a Traslados del Este/ });
    expect(textOf(document.body)).toContain(payCopy.subtitle);
    expect(textOf(document.body)).not.toContain(copy.subtitle);
    expect(textOf(document.body)).toContain("RD$ 60.95000000");
    expect(textOf(document.body)).toContain("40.00 USD");
    expect(textOf(document.body)).toContain("60.00 USD");
    expect(screen.getByRole("link", { name: "TR-USD-1 · 24 dic 2026" })).toBeTruthy();
    expect(textOf(document.body)).toContain(`${copy.total} · 100.00 USD`);
    expect(
      screen.getAllByRole("link", { name: postedPayment.entry_number ?? "" }).length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("link", { name: payCopy.allocations.applicationEntry })).toBeTruthy();
    expect(textOf(document.body)).toContain("Pablo Pagador");
    expect(textOf(document.body)).toContain("Marta Sintética");
  }, 15_000);

  it("limits a single-branch user to their own branch without requesting branches", async () => {
    const backend = supplierPaymentBackend({ membership: branchTreasurer, userId: PAYER_ID });
    openFinance(paymentsPath, backend, { membership: branchTreasurer, userId: PAYER_ID });
    await row(/25 dic 2026/);
    expect(screen.queryByLabelText(es.finance.treasury.branch)).toBeNull();
    expect(backend.observed.join()).not.toMatch(/receipt-branches/);
  });
});

describe("registering a supplier payment", () => {
  it("shows own-invoice restriction, pending warning, preserves allocations across pages, calculates advance, and shows pre-submit notices", async () => {
    const { backend, form } = await openRegisterForm();
    const inForm = within(form);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.supplier), supplier.id);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.method), "transfer");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.branch), "puj-01");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.currency), "DOP");
    await userEvent.type(inForm.getByLabelText(formCopy.amount), "1200");
    await userEvent.type(inForm.getByLabelText(formCopy.reference), "TRF-777");

    await inForm.findByRole("row", { name: /TR-301/ });
    expect(inForm.getAllByText(formCopy.invoicesTitle)).toHaveLength(1);
    expect(inForm.getByRole("table", { name: formCopy.invoicesCaption })).toBeTruthy();
    const pendingWarning = inForm.getByText(/Hay RD\$\s200\.00 pendiente de aprobación/);
    expect(pendingWarning).toBeTruthy();
    expect(pendingWarning.getAttribute("role")).toBeNull();
    expect(within(inForm.getByRole("row", { name: /TR-303/ })).queryByRole("checkbox")).toBeNull();
    expect(inForm.getByText(formCopy.ownInvoiceBlocked)).toBeTruthy();

    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-301/ }));
    const alloc1 = inForm.getByRole("textbox", { name: /Aplicar TR-301/ });
    await userEvent.clear(alloc1);
    await userEvent.type(alloc1, "700");

    await press(form, es.patterns.table.nextPage);
    await inForm.findByRole("row", { name: /TR-302/ });
    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-302/ }));
    const alloc2 = inForm.getByRole("textbox", { name: /Aplicar TR-302/ });
    await userEvent.clear(alloc2);
    await userEvent.type(alloc2, "300");

    const text = textOf(form) ?? "";
    expect(text).toContain("2 facturas elegidas");
    expect(text).toContain("RD$ 1,000.00");
    expect(text).toContain("RD$ 200.00");
    expect(text).toContain(formCopy.beforeSendNoPosting);
    expect(text).toContain(formCopy.beforeSendNoMoney);

    await press(form, formCopy.submit);
    await screen.findByText(/Se registró la propuesta de pago por RD\$\s1,200\.00/);
    expect(backend.writes[0].body).toMatchObject({
      supplier_id: supplier.id,
      branch_id: "puj-01",
      currency: "DOP",
      method: "transfer",
      payment_date: TODAY,
      amount: "1200.00",
      reference: "TRF-777",
      allocations: [
        { invoice_id: openInvoice1.invoice_id, amount: "700.00" },
        { invoice_id: openInvoice2.invoice_id, amount: "300.00" },
      ],
    });
  });

  it.each([
    ["supplier_invoice_registered_by_payer", formCopy.conflicts.ownInvoice],
    ["rate_missing", es.finance.posting.obstacles.rate_missing],
    ["period_not_open", es.finance.posting.obstacles.period_not_open],
    ["cash_day_closed", es.finance.posting.obstacles.cash_day_closed],
    ["conflict", formCopy.conflicts.balanceChanged],
  ] as const)("explains %s without clearing what was typed", async (code, expected) => {
    const { backend, form } = await openRegisterForm();
    const inForm = within(form);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.supplier), supplier.id);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.method), "transfer");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.branch), "puj-01");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.currency), "DOP");
    await userEvent.type(inForm.getByLabelText(formCopy.amount), "500");
    await userEvent.type(inForm.getByLabelText(formCopy.reference), "TRF-555");
    await inForm.findByRole("row", { name: /TR-301/ });
    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-301/ }));

    backend.beforeNextWrite(() => financeFailure(409, code));
    await press(form, formCopy.submit);
    await inForm.findByText(expected);
    expect((inForm.getByLabelText(formCopy.amount) as HTMLInputElement).value).toBe("500");
    expect((inForm.getByLabelText(formCopy.reference) as HTMLInputElement).value).toBe("TRF-555");
    expect(
      (inForm.getByRole("checkbox", { name: /Elegir TR-301/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("retries with the same operation id on lost reply and double click", async () => {
    const { backend, form } = await openRegisterForm();
    const inForm = within(form);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.supplier), supplier.id);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.method), "cash");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.branch), "puj-01");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.currency), "DOP");
    await userEvent.type(inForm.getByLabelText(formCopy.amount), "250");

    backend.beforeNextWrite(() => financeFailure(503, "service_unavailable"));
    await userEvent.dblClick(inForm.getByRole("button", { name: formCopy.submit }));
    await inForm.findByText(es.patterns.form.uncertainTitle);
    expect(backend.writes).toHaveLength(1);

    await press(form, es.patterns.form.uncertainRetryOriginal);
    await screen.findByText(/Se registró la propuesta de pago por RD\$\s250\.00/);
    expect(backend.writes).toHaveLength(2);
    expect(backend.writes[1].body.operation_id).toBe(backend.writes[0].body.operation_id);
  });

  it("allows removing chosen invoices from the summary when date moves earlier or invoice is settled", async () => {
    const { backend, form } = await openRegisterForm();
    const inForm = within(form);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.supplier), supplier.id);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.method), "transfer");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.branch), "puj-01");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.currency), "DOP");
    await userEvent.type(inForm.getByLabelText(formCopy.amount), "1000");
    await userEvent.type(inForm.getByLabelText(formCopy.reference), "TRF-DATE");

    await inForm.findByRole("row", { name: /TR-301/ });
    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-301/ }));
    const summaryList = inForm.getByRole("list", { name: formCopy.chosenListLabel });
    expect(within(summaryList).getByRole("button", { name: /Quitar TR-301/ })).toBeTruthy();

    // Case 1: payment_date moves earlier than TR-301's invoice_date (2026-12-20), removing it from table
    const dateInput = inForm.getByLabelText(formCopy.date);
    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, "2026-12-19");
    await waitFor(() => {
      expect(inForm.queryByRole("row", { name: /TR-301/ })).toBeNull();
    });
    expect(within(summaryList).getByText(formCopy.futureInvoice)).toBeTruthy();
    await press(form, formCopy.submit);
    await inForm.findByText(formCopy.missing.futureInvoice);
    expect(backend.writes).toHaveLength(0);

    await userEvent.click(within(summaryList).getByRole("button", { name: /Quitar TR-301/ }));
    expect(inForm.queryByRole("list", { name: formCopy.chosenListLabel })).toBeNull();

    // Restore date, pick TR-301 again, then settle it on a 409 so it disappears from open invoices
    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, TODAY);
    await inForm.findByRole("row", { name: /TR-301/ });
    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-301/ }));
    backend.beforeNextWrite(() => {
      backend.balances.splice(0, 1);
      return financeFailure(409, "conflict");
    });
    await press(form, formCopy.submit);
    await inForm.findByText(formCopy.conflicts.balanceChanged);
    await waitFor(() => {
      expect(inForm.queryByRole("row", { name: /TR-301/ })).toBeNull();
    });
    const listAfterSettle = inForm.getByRole("list", { name: formCopy.chosenListLabel });
    await userEvent.click(within(listAfterSettle).getByRole("button", { name: /Quitar TR-301/ }));
    await press(form, formCopy.submit);
    await screen.findByText(/Se registró la propuesta de pago por RD\$\s1,000\.00/);
  });

  it("validates against the latest balance fetched after a 409 conflict and resets to page 1 on date change", async () => {
    const { backend, form } = await openRegisterForm();
    const inForm = within(form);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.supplier), supplier.id);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.method), "transfer");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.branch), "puj-01");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.currency), "DOP");
    await userEvent.type(inForm.getByLabelText(formCopy.amount), "900");
    await userEvent.type(inForm.getByLabelText(formCopy.reference), "TRF-BAL");

    await inForm.findByRole("row", { name: /TR-301/ });
    await press(form, es.patterns.table.nextPage);
    await inForm.findByRole("row", { name: /TR-302/ });

    // Changing payment_date resets back to page 1
    const dateInput = inForm.getByLabelText(formCopy.date);
    await userEvent.clear(dateInput);
    await userEvent.type(dateInput, "2026-12-24");
    await inForm.findByRole("row", { name: /TR-301/ });

    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-301/ }));
    backend.beforeNextWrite(() => {
      backend.balances[0] = { ...backend.balances[0], balance: "600.00", paid_amount: "900.00" };
      return financeFailure(409, "conflict");
    });
    await press(form, formCopy.submit);
    await inForm.findByText(formCopy.conflicts.balanceChanged);
    expect(
      (await inForm.findAllByText(formCopy.missing.exceedsBalance)).length,
    ).toBeGreaterThanOrEqual(1);

    // Subsequent submit before reducing the allocation is blocked client-side using the refreshed 600.00 balance
    await press(form, formCopy.submit);
    await inForm.findByText(new RegExp(`TR-301: ${formCopy.missing.exceedsBalance}`));
    expect(backend.writes).toHaveLength(1);
  });

  it("refreshes each chosen invoice by id after a 409 and flags settled or missing ones to remove", async () => {
    const { backend, form } = await openRegisterForm();
    const inForm = within(form);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.supplier), supplier.id);
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.method), "transfer");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.branch), "puj-01");
    await userEvent.selectOptions(inForm.getByLabelText(formCopy.currency), "DOP");
    await userEvent.type(inForm.getByLabelText(formCopy.amount), "1800");
    await userEvent.type(inForm.getByLabelText(formCopy.reference), "TRF-SET");

    await inForm.findByRole("row", { name: /TR-301/ });
    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-301/ }));
    await press(form, es.patterns.table.nextPage);
    await inForm.findByRole("row", { name: /TR-302/ });
    await userEvent.click(inForm.getByRole("checkbox", { name: /Elegir TR-302/ }));

    // TR-301 (not on page 2) comes back settled with 0.00 balance; TR-302 disappears completely
    backend.beforeNextWrite(() => {
      backend.balances[0] = {
        ...backend.balances[0],
        status: "settled",
        paid_amount: backend.balances[0].total_amount,
        balance: "0.00",
      };
      backend.balances.splice(2, 1);
      return financeFailure(409, "conflict");
    });

    await press(form, formCopy.submit);
    await inForm.findByText(formCopy.conflicts.balanceChanged);
    const summaryList = inForm.getByRole("list", { name: formCopy.chosenListLabel });
    await within(summaryList).findAllByText(formCopy.settledNoBalance);
    expect(within(summaryList).getAllByText(formCopy.settledNoBalance)).toHaveLength(2);
    expect(backend.observed).toContain(
      `finance/supplier-invoice-balances?invoice_id=${openInvoice1.invoice_id}`,
    );
    expect(backend.observed).toContain(
      `finance/supplier-invoice-balances?invoice_id=${openInvoice2.invoice_id}`,
    );

    await press(form, formCopy.submit);
    await inForm.findByText(new RegExp(`TR-301: ${formCopy.settledNoBalance}`));
    expect(backend.writes).toHaveLength(1);

    await userEvent.click(within(summaryList).getByRole("button", { name: /Quitar TR-301/ }));
    await userEvent.click(within(summaryList).getByRole("button", { name: /Quitar TR-302/ }));
    await press(form, formCopy.submit);
    await screen.findByText(/Se registró la propuesta de pago por RD\$\s1,800\.00/);
  }, 15_000);
});

describe("approvals, reversals, cash closing warning, invoice balance, and access control", () => {
  it("routes payment and reversal approvals to detail, blocks requester, and shows affected applications", async () => {
    const backend = supplierPaymentBackend({ withReversalPayment: true, userId: MANAGER_ID });
    openFinance("/app/finanzas/aprobaciones", backend, {
      membership: treasurer,
      userId: MANAGER_ID,
    });
    const payRow = await row(/Pago a Traslados del Este/);
    expect(within(payRow).queryByRole("button")).toBeNull();
    const revRow = await row(/Reversar pago/);
    expect(within(revRow).queryByRole("button")).toBeNull();

    await userEvent.click(within(revRow).getByRole("link"));
    await screen.findByText(copy.affectedApplications.pendingReversal);
    const reversalSection = await screen.findByRole("region", { name: payCopy.reversal.title });
    await within(reversalSection).findByRole("link", {
      name: `${usdInvoice.number} · 24 dic 2026`,
    });
    expect(textOf(reversalSection)).toContain("40.00 USD");
    expect(within(reversalSection).getByRole("button", { name: "Aprobar" })).toBeTruthy();

    cleanup();
    openFinance(`${paymentsPath}/${pendingPaymentId}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    await screen.findByText(es.finance.approvals.ownRequest);
    expect(screen.queryByRole("button", { name: "Aprobar" })).toBeNull();
  });

  it("shows affected applications before approving an invoice void", async () => {
    const backend = supplierPaymentBackend({ withVoidInvoice: true, userId: MANAGER_ID });
    openFinance(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`, backend, {
      membership: treasurer,
      userId: MANAGER_ID,
    });
    await screen.findByText(copy.affectedApplications.pendingVoid);
    await screen.findByRole("link", { name: /Pago del 20 dic 2026 \(RD\$\s500\.00\)/ });
    expect(textOf(document.body)).toContain("RD$ 500.00");
  });

  it("uses neutral wording for rejected applications without claiming they remain active", async () => {
    const backend = supplierPaymentBackend({ withReversalPayment: true, userId: MANAGER_ID });
    const index = backend.payments.findIndex((item) => item.id === postedPaymentId);
    const payment = index >= 0 ? backend.payments[index] : undefined;
    if (payment?.reversal) {
      backend.payments[index] = {
        ...payment,
        reversal: { ...payment.reversal, status: "rejected" },
      };
    }
    openFinance(`${paymentsPath}/${postedPaymentId}`, backend, {
      membership: treasurer,
      userId: MANAGER_ID,
    });
    await screen.findByText(copy.affectedApplications.rejected);
  });

  it("requests payment reversal with reason", async () => {
    const backend = supplierPaymentBackend();
    openFinance(`${paymentsPath}/${postedPaymentId}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    await userEvent.click(await screen.findByRole("button", { name: payCopy.reversal.ask }));
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.type(within(dialog).getByLabelText("Motivo"), "Error de monto");
    await press(dialog, payCopy.reversal.ask);
    await screen.findByText(payCopy.reversal.requested);
    expect(backend.writes[0].path).toBe(`supplier-payments/${postedPaymentId}/reversal`);
    expect(backend.writes[0].body).toMatchObject({
      expected_revision: 2,
      reason: "Error de monto",
    });
  });

  it("warns blindly when closing cash if pending cash payments exist, and reports if the check fails", async () => {
    const backend = supplierPaymentBackend({ pendingCash: true });
    openFinance("/app/finanzas/caja/cierres", backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    await userEvent.click(
      await screen.findByRole("button", { name: es.finance.treasury.closings.close }),
    );
    await userEvent.selectOptions(screen.getByLabelText(es.finance.treasury.cashBox), "puj-01|DOP");
    await screen.findByText(es.finance.treasury.closings.form.pendingCashWarning);
    expect(document.body.textContent).not.toMatch(/14,?700|4,?200|600\.00/);

    cleanup();
    const errorBackend = supplierPaymentBackend({ pendingCashError: true });
    openFinance("/app/finanzas/caja/cierres", errorBackend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    await userEvent.click(
      await screen.findByRole("button", { name: es.finance.treasury.closings.close }),
    );
    await userEvent.selectOptions(screen.getByLabelText(es.finance.treasury.cashBox), "puj-01|DOP");
    await screen.findByText(es.finance.treasury.closings.form.pendingCashError);
  });

  it("shows paid and balance on supplier invoice with payment link only when allowed", async () => {
    const backend = supplierPaymentBackend();
    openFinance(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    await screen.findByRole("link", { name: copy.balanceSection.registerPayment });
    expect(textOf(document.body)).toContain("RD$ 500.00");
    expect(textOf(document.body)).toContain("RD$ 1,000.00");

    cleanup();
    openFinance(`/app/finanzas/proveedores/facturas/${ownInvoice.invoice_id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    await screen.findByText(copy.balanceSection.ownInvoiceBlocked);
    expect(screen.queryByRole("link", { name: copy.balanceSection.registerPayment })).toBeNull();
  });

  it("hides write actions for finance.view and blocks reservations/sales/operations completely", async () => {
    const readerBackend = supplierPaymentBackend({ membership: reader, userId: PAYER_ID });
    openFinance(paymentsPath, readerBackend, { membership: reader, userId: PAYER_ID });
    await row(/25 dic 2026/);
    expect(screen.queryByRole("button", { name: payCopy.register })).toBeNull();

    for (const profile of ["reservations", "sales", "operations"] as const) {
      cleanup();
      const forbidden = financeMembership({ profile, capabilities: [`${profile}.view`] });
      const backend = supplierPaymentBackend({ membership: forbidden });
      const router = openFinance(paymentsPath, backend, { membership: forbidden });
      await screen.findByRole("heading", { name: es.routes.forbidden.heading, level: 1 });
      expect(backend.observed).toEqual([]);
      expect(router.options.context.queryClient.getQueryCache().getAll()).toHaveLength(0);
    }
  });
});
