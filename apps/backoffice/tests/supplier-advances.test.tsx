// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  december,
  FINANCE_NOW,
  financeFailure,
  financeMembership,
  MANAGER_ID,
} from "../e2e/finance-fixture";
import { payablesBackend, supplierStatementPath } from "../e2e/payables-fixture";
import { supplier } from "../e2e/supplier-invoice-fixture";
import {
  openInvoice1,
  openInvoice2,
  ownInvoice,
  PAYER_ID,
  paymentsPath,
  postedPayment,
  postedPaymentId,
  reader,
  supplierPaymentBackend,
  treasurer,
  usdInvoice,
} from "../e2e/supplier-payment-fixture";
import type {
  FinanceSupplierInvoiceBalance,
  FinanceSupplierPaymentDetail,
} from "../src/api/finance-api";
import { es } from "../src/i18n/es";
import { openFinance, press, row, textOf } from "./finance-harness";

const suppliersCopy = es.finance.suppliers;
const appCopy = suppliersCopy.applications;
const approvalsCopy = es.finance.approvals;

const dopAdvancePayment: FinanceSupplierPaymentDetail = {
  ...postedPayment,
  id: "72bbbbbb-0000-4000-8000-000000000009",
  currency: "DOP",
  rate: null,
  amount: "1200.00",
  entry_number: "BCO/2026/0509",
  allocations: [
    {
      invoice_id: openInvoice1.invoice_id,
      invoice_number: openInvoice1.number,
      invoice_date: openInvoice1.invoice_date,
      invoice_total_amount: openInvoice1.total_amount,
      amount: "500.00",
      settled_before: "0.00",
      entry_id: "44444444-0000-4000-8000-000000000509",
      release_entry_id: null,
    },
  ],
};

const dopExtraInvoice: FinanceSupplierInvoiceBalance = {
  ...openInvoice2,
  invoice_id: "71aaaaaa-0000-4000-8000-000000000009",
  number: "TR-309",
  entry_number: "COM/2026/0039",
  total_amount: "400.00",
  balance: "400.00",
};

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });

describe("supplier advance applications", () => {
  it("shows remaining unapplied advance, original allocations, later applications, and paginated open invoices with ownInvoiceRestriction", async () => {
    const backend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, ownInvoice, openInvoice2, dopExtraInvoice, usdInvoice],
    });
    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });

    await screen.findByRole("heading", { name: /Pago a Traslados del Este/ });
    const appsTable = await region(appCopy.title.payment);
    expect(textOf(await within(appsTable).findByRole("row", { name: /TR-301/ }))).toContain(
      appCopy.origins.allocation,
    );
    expect(textOf(document.body)).toContain("RD$ 500.00");
    expect(textOf(document.body)).toContain("RD$ 700.00");

    const candidatesTable = await region(appCopy.candidates.title);
    expect(within(candidatesTable).getByRole("row", { name: /TR-301/ })).toBeTruthy();
    const ownRow = within(candidatesTable).getByRole("row", { name: /TR-303/ });
    expect(within(ownRow).queryByRole("button")).toBeNull();
    expect(textOf(ownRow)).toContain(suppliersCopy.payments.form.ownInvoiceBlocked);

    // Pagination reaches page 2 (TR-302 and TR-309) and filters out USD invoice
    await press(candidatesTable, es.patterns.table.nextPage);
    await within(candidatesTable).findByRole("row", { name: /TR-302/ });
    expect(within(candidatesTable).queryByRole("row", { name: /TR-USD-1/ })).toBeNull();

    // Proposes min(paymentLeft=700, invoiceBalance=400) = 400.00 on TR-309, allows changing, warns immediate posting
    await userEvent.click(
      within(candidatesTable).getByRole("button", { name: "Aplicar a TR-309" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(textOf(dialog)).toContain("Se contabiliza al momento");
    const amountInput = within(dialog).getByLabelText<HTMLInputElement>(appCopy.dialog.amount);
    expect(amountInput.value).toBe("400.00");
    expect(document.activeElement).toBe(amountInput);
    expect(textOf(dialog)).toContain(
      "Sin aplicar del pago BCO/2026/0509Ahora RD$ 700.00Después RD$ 300.00",
    );
    expect(textOf(dialog)).toContain("Saldo de la factura TR-309Ahora RD$ 400.00Después RD$ 0.00");

    // Rejects more than max, then applies partial 250.00
    await userEvent.clear(amountInput);
    await userEvent.type(amountInput, "450.00");
    await press(dialog, appCopy.dialog.submit);
    expect(await within(dialog).findByText(appCopy.dialog.tooMuch("RD$ 400.00"))).toBeTruthy();
    expect(backend.writes).toEqual([]);

    await userEvent.clear(amountInput);
    await userEvent.type(amountInput, "250");
    expect(textOf(dialog)).toContain("Después RD$ 450.00");
    expect(textOf(dialog)).toContain("Después RD$ 150.00");
    await press(dialog, appCopy.dialog.submit);

    const notice = await screen.findByText(/Se aplicaron RD\$\s250\.00 del pago BCO\/2026\/0509/);
    expect(document.activeElement).toBe(notice);
    expect(textOf(document.body)).toContain("RD$ 450.00");
    const updatedApps = await region(appCopy.title.payment);
    const newRow = await within(updatedApps).findByRole("row", { name: /TR-309/ });
    expect(textOf(newRow)).toContain(appCopy.origins.advance);
    expect(textOf(newRow)).toContain("RD$ 250.00");
    expect(textOf(newRow)).toContain(appCopy.applied);
  }, 15_000);

  it("explains closed month, changed balance, and own invoice without losing typed amount, and retries lost reply with same operation_id", async () => {
    const backend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      periods: [{ ...december, status: "closed" }],
    });
    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });

    const candidates = await region(appCopy.candidates.title);
    await userEvent.click(
      await within(candidates).findByRole("button", { name: "Aplicar a TR-301" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    const amountInput = within(dialog).getByLabelText<HTMLInputElement>(appCopy.dialog.amount);
    await userEvent.clear(amountInput);
    await userEvent.type(amountInput, "300");

    // 1) Closed period
    await press(dialog, appCopy.dialog.submit);
    expect(await within(dialog).findByText(appCopy.dialog.periodClosed)).toBeTruthy();
    expect(amountInput.value).toBe("300");

    // Open period again and test 2) own-invoice conflict from server
    backend.state.periods[0] = { ...december, status: "open" };
    backend.beforeNextWrite(() => financeFailure(409, "supplier_invoice_registered_by_payer"));
    await press(dialog, appCopy.dialog.submit);
    expect(await within(dialog).findByText(appCopy.dialog.ownInvoice)).toBeTruthy();
    expect(amountInput.value).toBe("300");
    await press(dialog, es.finance.actions.close);

    // 3) Balance changed while typing
    await userEvent.click(within(candidates).getByRole("button", { name: "Aplicar a TR-301" }));
    const dialog2 = await screen.findByRole("alertdialog");
    const input2 = within(dialog2).getByLabelText<HTMLInputElement>(appCopy.dialog.amount);
    await userEvent.clear(input2);
    await userEvent.type(input2, "700");
    backend.balances[0] = { ...backend.balances[0], balance: "200.00" };
    await press(dialog2, appCopy.dialog.submit);
    expect(await within(dialog2).findByText(appCopy.dialog.conflict)).toBeTruthy();
    expect(input2.value).toBe("700");
    await press(dialog2, es.finance.actions.close);

    // 4) Lost reply reuses same operation_id via UncertainOperationBanner, and double click does not duplicate
    await waitFor(() => expect(textOf(candidates)).toContain("RD$ 200.00"));
    await userEvent.click(within(candidates).getByRole("button", { name: "Aplicar a TR-301" }));
    const dialog3 = await screen.findByRole("alertdialog");
    backend.beforeNextWrite(() => "lose-reply");
    await press(dialog3, appCopy.dialog.submit);
    await within(dialog3).findByText(es.patterns.form.uncertainTitle);
    expect(backend.writes).toHaveLength(4);
    await press(dialog3, es.patterns.form.uncertainRetryOriginal);
    await screen.findByText(/Se aplicaron RD\$\s200\.00/);
    expect(backend.writes).toHaveLength(5);
    expect(backend.writes[4].body.operation_id).toBe(backend.writes[3].body.operation_id);
    expect(
      backend.supplierApplications.filter((a) => a.invoice_id === openInvoice1.invoice_id),
    ).toHaveLength(2);
  }, 15_000);

  it("does not apply twice on double click", async () => {
    const backend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
    });
    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    const candidates = await region(appCopy.candidates.title);
    await userEvent.click(
      await within(candidates).findByRole("button", { name: "Aplicar a TR-301" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    const input = within(dialog).getByLabelText<HTMLInputElement>(appCopy.dialog.amount);
    await userEvent.clear(input);
    await userEvent.type(input, "100");
    await userEvent.dblClick(within(dialog).getByRole("button", { name: appCopy.dialog.submit }));
    await screen.findByText(/Se aplicaron RD\$\s100\.00/);
    expect(backend.writes).toHaveLength(1);
    expect(
      backend.supplierApplications.filter((a) => a.invoice_id === openInvoice1.invoice_id),
    ).toHaveLength(2);
  }, 15_000);
});

describe("invoice advance access, statement link, release request, and approvals", () => {
  it("shows invoice applications and advance access when supplier has unapplied advances, and hides when none", async () => {
    const backend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
    });
    openFinance(`/app/finanzas/proveedores/facturas/${openInvoice2.invoice_id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });

    const useLink = await screen.findByRole("link", {
      name: suppliersCopy.balanceSection.useAdvance,
    });
    expect(useLink.getAttribute("href")).toContain(`supplier=${supplier.id}`);
    expect(useLink.getAttribute("href")).toContain("currency=DOP");
    expect(useLink.getAttribute("href")).toContain("status=posted");
    expect(textOf(document.body)).toContain("RD$ 700.00 en anticipos sin aplicar");
    expect(textOf(document.body)).toContain(suppliersCopy.balanceSection.useAdvanceHint);

    const apps = await region(appCopy.title.invoice);
    expect(within(apps).getByText(appCopy.empty.invoice)).toBeTruthy();

    cleanup();
    const zeroAdvanceBackend = supplierPaymentBackend({
      payments: [{ ...dopAdvancePayment, amount: "500.00" }],
      balances: [openInvoice2],
    });
    openFinance(
      `/app/finanzas/proveedores/facturas/${openInvoice2.invoice_id}`,
      zeroAdvanceBackend,
      {
        membership: treasurer,
        userId: PAYER_ID,
      },
    );
    await screen.findByRole("link", { name: suppliersCopy.balanceSection.registerPayment });
    expect(
      screen.queryByRole("link", { name: suppliersCopy.balanceSection.useAdvance }),
    ).toBeNull();
  });

  it("shows advance payments link on supplier statement only when unapplied > 0", async () => {
    openFinance(
      `${supplierStatementPath}?supplier=${supplier.id}&currency=DOP`,
      payablesBackend({ membership: reader }),
      { membership: reader },
    );
    const summary = await region(suppliersCopy.statement.summary);
    const advLink = within(summary).getByRole("link", {
      name: suppliersCopy.statement.seeAdvancePayments,
    });
    expect(advLink.getAttribute("href")).toContain("status=posted");
    expect(advLink.getAttribute("href")).toContain(`supplier=${supplier.id}`);
    expect(advLink.getAttribute("href")).toContain("currency=DOP");

    cleanup();
    const emptyMap = new Map([
      [
        `${supplier.id}:DOP`,
        {
          summary: {
            invoiced: "100.00",
            voided: "0.00",
            paid: "100.00",
            balance: "0.00",
            payable: "0.00",
            unapplied: "0.00",
          },
          movements: [],
        },
      ],
    ]);
    openFinance(
      `${supplierStatementPath}?supplier=${supplier.id}&currency=DOP`,
      payablesBackend({ membership: reader, statements: emptyMap }),
      { membership: reader },
    );
    const summaryZero = await region(suppliersCopy.statement.summary);
    expect(
      within(summaryZero).queryByRole("link", {
        name: suppliersCopy.statement.seeAdvancePayments,
      }),
    ).toBeNull();
  });

  it("requests release with mandatory reason, blocks duplicate while pending, handles rejection clearly, and lets another person review balances and approve", async () => {
    const backend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      userId: PAYER_ID,
    });
    openFinance(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });

    const apps = await region(appCopy.title.invoice);
    await userEvent.click(
      await within(apps).findByRole("button", { name: "Pedir la retirada: BCO/2026/0509" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await press(dialog, appCopy.releaseSubmit);
    expect(await within(dialog).findByText(appCopy.releaseReason)).toBeTruthy();

    await userEvent.type(
      within(dialog).getByLabelText(es.finance.reason.label),
      "Se aplicó por error",
    );
    await press(dialog, appCopy.releaseSubmit);
    await screen.findByText(appCopy.releaseRequested);

    // While pending, shows pending and cannot request again
    const pendingRow = await within(apps).findByRole("row", { name: /BCO\/2026\/0509/ });
    expect(textOf(pendingRow)).toContain(appCopy.releasePending);
    expect(within(pendingRow).queryByRole("button", { name: /Pedir la retirada/ })).toBeNull();

    // Requester in Aprobaciones cannot decide their own request
    cleanup();
    openFinance("/app/finanzas/aprobaciones", backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    const ownAppRow = await row(/Retirar DOP 500\.00/);
    expect(textOf(ownAppRow)).toContain(approvalsCopy.ownRequest);
    expect(
      within(ownAppRow).queryByRole("button", { name: approvalsCopy.reviewRelease }),
    ).toBeNull();

    // Approver reviews payment, invoice, amount, reason, and before/after balances before rejecting
    cleanup();
    const managerBackend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      applications: backend.supplierApplications,
      userId: MANAGER_ID,
    });
    managerBackend.state.approvals = structuredClone(backend.state.approvals);
    const [pendingApproval] = managerBackend.state.approvals;
    managerBackend.handle = ((orig) => (method, url, body) => {
      if (url.pathname.endsWith(`approvals/${pendingApproval.id}/supplier-applications`)) {
        const app = managerBackend.supplierApplications[0];
        return {
          status: 200,
          body: {
            data: [
              {
                id: app.id,
                invoice_id: app.invoice_id,
                invoice_number: app.invoice_number,
                invoice_date: app.invoice_date,
                payment_id: app.payment_id,
                payment_date: app.payment_date,
                payment_amount: dopAdvancePayment.amount,
                amount: app.amount,
                application_date: app.application_date,
                entry_id: app.entry_id,
              },
            ],
          },
        };
      }
      return orig(method, url, body);
    })(managerBackend.handle);

    openFinance("/app/finanzas/aprobaciones", managerBackend, {
      membership: treasurer,
      userId: MANAGER_ID,
    });
    await press(await row(/Retirar DOP 500\.00/), approvalsCopy.reviewRelease);
    const reviewDialog = await screen.findByRole("alertdialog");
    await within(reviewDialog).findByText("Qué pasará con cada saldo");
    expect(textOf(reviewDialog)).toContain("BCO/2026/0509");
    expect(textOf(reviewDialog)).toContain("TR-301");
    expect(textOf(reviewDialog)).toContain("RD$ 500.00");
    expect(textOf(reviewDialog)).toContain("Se aplicó por error");
    expect(textOf(reviewDialog)).toContain("Ahora RD$ 700.00Si se aprueba RD$ 1,200.00");
    expect(textOf(reviewDialog)).toContain("Ahora RD$ 1,000.00Si se aprueba RD$ 1,500.00");

    // Reject first: application stays applied and clear rejection notice is shown
    await press(reviewDialog, approvalsCopy.actions.rejected);
    await screen.findByText(/Se rechazó: Retirar DOP 500\.00/);

    // Ask release again as PAYER_ID, then manager approves and balances restore
    cleanup();
    const payerBackend2 = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      applications: managerBackend.supplierApplications,
      userId: PAYER_ID,
    });
    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, payerBackend2, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    const rejectedAppRow = await row(/TR-301/);
    expect(textOf(rejectedAppRow)).toContain(appCopy.applied);
    expect(textOf(rejectedAppRow)).toContain(appCopy.releaseRejected);

    await userEvent.click(
      within(rejectedAppRow).getByRole("button", { name: "Pedir la retirada: TR-301" }),
    );
    const retryDialog = await screen.findByRole("alertdialog");
    await userEvent.type(
      within(retryDialog).getByLabelText(es.finance.reason.label),
      "Confirmado con proveedor",
    );
    await press(retryDialog, appCopy.releaseSubmit);
    await screen.findByText(appCopy.releaseRequested);

    cleanup();
    const managerBackend2 = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      applications: payerBackend2.supplierApplications,
      userId: MANAGER_ID,
    });
    managerBackend2.state.approvals = structuredClone(payerBackend2.state.approvals);
    const [secondApproval] = managerBackend2.state.approvals;
    managerBackend2.handle = ((orig) => (method, url, body) => {
      if (url.pathname.endsWith(`approvals/${secondApproval.id}/supplier-applications`)) {
        const app = managerBackend2.supplierApplications[0];
        return {
          status: 200,
          body: {
            data: [
              {
                id: app.id,
                invoice_id: app.invoice_id,
                invoice_number: app.invoice_number,
                invoice_date: app.invoice_date,
                payment_id: app.payment_id,
                payment_date: app.payment_date,
                payment_amount: dopAdvancePayment.amount,
                amount: app.amount,
                application_date: app.application_date,
                entry_id: app.entry_id,
              },
            ],
          },
        };
      }
      return orig(method, url, body);
    })(managerBackend2.handle);

    openFinance("/app/finanzas/aprobaciones", managerBackend2, {
      membership: treasurer,
      userId: MANAGER_ID,
    });
    await press(
      await row(/Retirar DOP 500\.00.*Confirmado con proveedor/),
      approvalsCopy.reviewRelease,
    );
    const approveDialog = await screen.findByRole("alertdialog");
    await within(approveDialog).findByText("Qué pasará con cada saldo");
    await press(approveDialog, approvalsCopy.actions.approved);
    await screen.findByText(/Se aprobó: Retirar DOP 500\.00/);

    cleanup();
    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, managerBackend2, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    const releasedRow = await row(/TR-301/);
    expect(textOf(releasedRow)).toContain(appCopy.released);
    expect(textOf(releasedRow)).toContain(appCopy.releaseCauses.supplier_application_release);
    expect(textOf(document.body)).toContain("RD$ 1,200.00");
  }, 20_000);

  it("shows loading and 'No disponible' instead of original-allocation math on posted payment when applications are pending or fail", async () => {
    const backend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
    });
    const baseApp = backend.supplierApplications[0];
    backend.supplierApplications.unshift({
      ...baseApp,
      id: "74dddddd-0000-4000-8000-000000000099",
      origin: "advance",
      invoice_id: openInvoice2.invoice_id,
      invoice_number: openInvoice2.number,
      invoice_date: openInvoice2.invoice_date,
      amount: "300.00",
      entry_id: "44444444-0000-4000-8000-000000000599",
      entry_number: "DIA/2026/0599",
    });

    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
    });
    const baseFetch = globalThis.fetch;
    let releaseApps!: () => void;
    const appsGate = new Promise<void>((resolve) => {
      releaseApps = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.includes("/finance/supplier-applications")) {
          await appsGate;
        }
        return baseFetch(input, init);
      }),
    );

    const summary = await region(suppliersCopy.payments.summary);
    expect(textOf(summary)).toContain(`${suppliersCopy.payments.appliedTotal}${appCopy.loading}`);
    expect(textOf(summary)).toContain(`${suppliersCopy.payments.advanceLeft}${appCopy.loading}`);
    expect(textOf(summary)).not.toContain("RD$ 500.00");
    expect(textOf(summary)).not.toContain("RD$ 700.00");

    releaseApps();
    await waitFor(() => {
      expect(textOf(summary)).toContain(`${suppliersCopy.payments.appliedTotal}RD$ 800.00`);
      expect(textOf(summary)).toContain(`${suppliersCopy.payments.advanceLeft}RD$ 400.00`);
    });

    cleanup();
    openFinance(`${paymentsPath}/${dopAdvancePayment.id}`, backend, {
      membership: treasurer,
      userId: PAYER_ID,
      failReads: (path) => path.endsWith("/supplier-applications"),
    });
    const errorSummary = await region(suppliersCopy.payments.summary);
    await waitFor(() => {
      expect(textOf(errorSummary)).toContain(
        `${suppliersCopy.payments.appliedTotal}${suppliersCopy.payments.unavailable}`,
      );
      expect(textOf(errorSummary)).toContain(
        `${suppliersCopy.payments.advanceLeft}${suppliersCopy.payments.unavailable}`,
      );
    });
    expect(textOf(errorSummary)).not.toContain("RD$ 500.00");
    expect(textOf(errorSummary)).not.toContain("RD$ 700.00");
  });

  it("shows 'No disponible' and disables approval while allowing rejection when invoice balance is missing in release review", async () => {
    const ownBackend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      userId: PAYER_ID,
    });
    const app = ownBackend.supplierApplications[0];
    const approvalId = "73cccccc-0000-4000-8000-000000000077";
    const managerBackend = supplierPaymentBackend({
      payments: [dopAdvancePayment],
      balances: [openInvoice1, openInvoice2],
      applications: [
        {
          ...app,
          release_kind: "supplier_application_release",
          release: {
            status: "pending",
            approval_id: approvalId,
            approval_revision: 1,
            reason: "Factura sin saldo legible",
            requested_by_user_id: PAYER_ID,
            requested_by_name: "Pablo Pagador",
            requested_at: FINANCE_NOW,
            decided_by_user_id: null,
            decided_by_name: null,
            decided_at: null,
            entry_id: null,
            number: null,
            entry_date: null,
          },
        },
      ],
      userId: MANAGER_ID,
    });
    managerBackend.state.approvals.unshift({
      id: approvalId,
      kind: "supplier_application_release",
      subject_id: app.id,
      subject_revision: 1,
      subject: `Retirar DOP 500.00 del pago ${dopAdvancePayment.entry_number} · TR-301 · Traslados del Este`,
      reason: "Factura sin saldo legible",
      status: "pending",
      requested_by_user_id: PAYER_ID,
      requested_by_name: "Pablo Pagador",
      requested_at: FINANCE_NOW,
      decided_by_user_id: null,
      decided_by_name: null,
      decided_at: null,
      revision: 1,
    });
    const orig = managerBackend.handle;
    managerBackend.handle = (method, url, body) => {
      if (url.pathname.endsWith(`approvals/${approvalId}/supplier-applications`)) {
        return {
          status: 200,
          body: {
            data: [
              {
                id: app.id,
                invoice_id: app.invoice_id,
                invoice_number: app.invoice_number,
                invoice_date: app.invoice_date,
                payment_id: app.payment_id,
                payment_date: app.payment_date,
                payment_amount: dopAdvancePayment.amount,
                amount: app.amount,
                application_date: app.application_date,
                entry_id: app.entry_id,
              },
            ],
          },
        };
      }
      if (
        method === "GET" &&
        url.pathname.endsWith("finance/supplier-invoice-balances") &&
        url.searchParams.get("invoice_id") === app.invoice_id
      ) {
        return { status: 200, body: { data: [], page: 1, has_more: false } };
      }
      return orig(method, url, body);
    };

    openFinance("/app/finanzas/aprobaciones", managerBackend, {
      membership: treasurer,
      userId: MANAGER_ID,
    });
    await press(await row(/Retirar DOP 500\.00/), approvalsCopy.reviewRelease);
    const reviewDialog = await screen.findByRole("alertdialog");
    await within(reviewDialog).findByText(approvalsCopy.releaseDialog.invoiceBalanceMissing);
    expect(textOf(reviewDialog)).toContain(
      "Revisar: Retirar DOP 500.00 del pago BCO/2026/0509 · TR-301 · Traslados del Este",
    );
    expect(textOf(reviewDialog)).not.toContain("Revisar retirada:");
    expect(textOf(reviewDialog)).toContain(
      "Saldo pendiente de la facturaAhora No disponibleSi se aprueba No disponible",
    );

    const approveBtn = within(reviewDialog).getByRole("button", {
      name: approvalsCopy.actions.approved,
    }) as HTMLButtonElement;
    const rejectBtn = within(reviewDialog).getByRole("button", {
      name: approvalsCopy.actions.rejected,
    }) as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);
    expect(rejectBtn.disabled).toBe(false);

    await userEvent.click(rejectBtn);
    await screen.findByText(/Se rechazó: Retirar DOP 500\.00/);
  });

  it("enforces finance.view read-only and blocks non-finance roles, and handles error/empty states", async () => {
    const backend = supplierPaymentBackend({ membership: reader, userId: PAYER_ID });
    openFinance(`${paymentsPath}/${postedPaymentId}`, backend, {
      membership: reader,
      userId: PAYER_ID,
    });
    await region(appCopy.title.payment);
    expect(screen.queryByRole("region", { name: appCopy.candidates.title })).toBeNull();
    expect(screen.queryByRole("button", { name: /Pedir la retirada/ })).toBeNull();

    cleanup();
    openFinance(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`, backend, {
      membership: reader,
      userId: PAYER_ID,
    });
    await region(appCopy.title.invoice);
    expect(
      screen.queryByRole("link", { name: suppliersCopy.balanceSection.useAdvance }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Pedir la retirada/ })).toBeNull();

    cleanup();
    openFinance(`${paymentsPath}/${postedPaymentId}`, backend, {
      membership: reader,
      failReads: (path) => path.endsWith("/supplier-applications"),
    });
    expect(await screen.findByText("Servicio no disponible.")).toBeTruthy();

    for (const profile of ["reservations", "sales", "operations"] as const) {
      cleanup();
      const forbidden = financeMembership({ profile, capabilities: [`${profile}.view`] });
      const forbiddenBackend = supplierPaymentBackend({ membership: forbidden });
      openFinance(`${paymentsPath}/${postedPaymentId}`, forbiddenBackend, {
        membership: forbidden,
      });
      await screen.findByRole("heading", { name: es.routes.forbidden.heading, level: 1 });
      expect(forbiddenBackend.observed).toEqual([]);
    }
  });
});
