import { expect, test } from "@playwright/test";
import type { FinanceSupplierPaymentDetail } from "../src/api/finance-api";
import { FINANCE_NOW, MANAGER_ID } from "./finance-fixture";
import { inspect, start } from "./operations-harness";
import {
  openInvoice1,
  openInvoice2,
  ownInvoice,
  PAYER_ID,
  paymentsPath,
  postedPayment,
  supplierPaymentBackend,
  treasurer,
} from "./supplier-payment-fixture";

const WIDTHS = [1440, 360];

const dopPayment: FinanceSupplierPaymentDetail = {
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

test("supplier advances: apply by keyboard, inspect light/dark, request release, and review in approvals at 1440 and 360", async ({
  page,
}) => {
  const backend = supplierPaymentBackend({
    payments: [dopPayment],
    balances: [openInvoice1, ownInvoice, openInvoice2],
    userId: PAYER_ID,
  });
  const errors = await start(page, backend, `${paymentsPath}/${dopPayment.id}`, {
    membershipId: treasurer.id,
    now: FINANCE_NOW,
  });

  await expect(page.getByRole("region", { name: "Aplicaciones de este pago" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Aplicar a TR-303" })).toBeEnabled();
  await inspect(page, "anticipo-pago-detalle", false, WIDTHS);

  // Dark theme check
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "anticipo-pago-oscuro", false, WIDTHS);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

  // Apply by keyboard
  const applyButton = page.getByRole("button", { name: "Aplicar a TR-301" });
  await applyButton.focus();
  await page.keyboard.press("Enter");

  const dialog = page.getByRole("alertdialog");
  const amountInput = dialog.getByLabel("Importe que se aplica");
  await expect(amountInput).toBeFocused();
  await expect(amountInput).toHaveValue("700.00");
  await expect(dialog.getByText(/Se contabiliza al momento/)).toBeVisible();
  await inspect(page, "anticipo-aplicar-dialogo", true, WIDTHS);

  await amountInput.fill("300");
  await expect(dialog.getByText("RD$ 400.00")).toBeVisible();
  await amountInput.press("Enter");
  await expect(page.getByText(/Se aplicaron RD\$\s300\.00/)).toBeFocused();
  await inspect(page, "anticipo-aplicado", false, WIDTHS);

  // Open invoice detail: shows advance access + applied payments
  await page.goto(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`);
  await expect(page.getByRole("link", { name: "Usar un anticipo" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pagos aplicados" })).toBeVisible();
  await inspect(page, "anticipo-factura-detalle", false, WIDTHS);

  // Request release with keyboard
  const releaseButtons = page.getByRole("button", { name: /Pedir la retirada/ });
  await releaseButtons.first().focus();
  await page.keyboard.press("Enter");
  const releaseDialog = page.getByRole("alertdialog");
  await expect(releaseDialog.getByLabel("Motivo")).toBeFocused();
  await releaseDialog.getByLabel("Motivo").fill("Reasignar a otra factura");
  await inspect(page, "anticipo-pedir-retirada", true, WIDTHS);
  await releaseDialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/Se pidió la retirada de la aplicación/)).toBeFocused();
  await expect(page.getByText("Pendiente de retirada")).toBeVisible();
  await inspect(page, "anticipo-retirada-pendiente", false, WIDTHS);

  expect(errors).toEqual([]);
});

test("supplier advances: second person reviews balances in approvals and approves at 1440 and 360", async ({
  page,
}) => {
  const ownBackend = supplierPaymentBackend({
    payments: [dopPayment],
    balances: [openInvoice1, openInvoice2],
    userId: PAYER_ID,
  });
  const app = ownBackend.supplierApplications[0];
  const approvalId = "73cccccc-0000-4000-8000-000000000088";
  const managerBackend = supplierPaymentBackend({
    payments: [dopPayment],
    balances: [openInvoice1, openInvoice2],
    applications: [
      {
        ...app,
        release_kind: "supplier_application_release",
        release: {
          status: "pending",
          approval_id: approvalId,
          approval_revision: 1,
          reason: "Reasignar a otra factura",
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
    subject: `Retirar DOP 500.00 del pago ${dopPayment.entry_number} · TR-301 · Traslados del Este`,
    reason: "Reasignar a otra factura",
    status: "pending",
    requested_by_user_id: PAYER_ID,
    requested_by_name: "Pablo Pagador",
    requested_at: FINANCE_NOW,
    decided_by_user_id: null,
    decided_by_name: null,
    decided_at: null,
    revision: 1,
  });
  const origHandle = managerBackend.handle;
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
              payment_amount: dopPayment.amount,
              amount: app.amount,
              application_date: app.application_date,
              entry_id: app.entry_id,
            },
          ],
        },
      };
    }
    return origHandle(method, url, body);
  };

  const errors = await start(page, managerBackend, "/app/finanzas/aprobaciones", {
    membershipId: treasurer.id,
    now: FINANCE_NOW,
  });

  await page.getByRole("button", { name: "Revisar y decidir" }).press("Enter");
  const reviewDialog = page.getByRole("alertdialog");
  await expect(reviewDialog.getByText("Qué pasará con cada saldo")).toBeVisible();
  await expect(reviewDialog.getByText("RD$ 1,200.00")).toBeVisible();
  await expect(reviewDialog.getByText("RD$ 1,500.00")).toBeVisible();
  await inspect(page, "anticipo-aprobacion-revisar", true, WIDTHS);

  await reviewDialog.getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByText(/Se aprobó: Retirar DOP 500\.00/)).toBeFocused();
  await inspect(page, "anticipo-aprobacion-hecha", false, WIDTHS);

  expect(errors).toEqual([]);
});
