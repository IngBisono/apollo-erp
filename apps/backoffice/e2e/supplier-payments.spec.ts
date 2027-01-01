import { expect, test } from "@playwright/test";
import { FINANCE_NOW, MANAGER_ID } from "./finance-fixture";
import { inspect, start } from "./operations-harness";
import {
  openInvoice1,
  openInvoice2,
  PAYER_ID,
  paymentsPath,
  postedPaymentId,
  supplierPaymentBackend,
  treasurer,
} from "./supplier-payment-fixture";

const widths = [1440, 360];

test("supplier payments list and registration form are keyboard-accessible and pass axe at 1440 and 360", async ({
  page,
}) => {
  const backend = supplierPaymentBackend({ userId: PAYER_ID });
  const errors = await start(page, backend, paymentsPath, {
    membershipId: treasurer.id,
    now: FINANCE_NOW,
  });

  await expect(page.getByRole("heading", { name: "Pagos a proveedores", level: 1 })).toBeVisible();
  await inspect(page, "pagos-lista", false, widths);

  const registerButton = page.getByRole("button", { name: "Registrar pago" });
  await registerButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Registrar pago a proveedor" })).toBeFocused();

  const form = page.getByRole("region", { name: "Registrar pago a proveedor" });
  await form.getByLabel(/Proveedor/).selectOption("15a8c410-0000-4000-8000-000000000001");
  await form.getByLabel(/Medio de pago/).selectOption("transfer");
  await form.getByLabel(/Sucursal/).selectOption("puj-01");
  await form.getByLabel(/Moneda/).selectOption("DOP");
  await form.getByLabel(/Importe del pago/).fill("1200");
  await form.getByLabel(/Referencia/).fill("TRF-E2E");

  const chooseFirst = form.getByRole("checkbox", { name: /Elegir TR-301/ });
  await expect(chooseFirst).toBeVisible();
  await expect(form.getByRole("checkbox", { name: /Elegir TR-303/ })).toBeEnabled();
  await expect(form.getByText(/quizá este pago ya está registrado/)).toBeVisible();
  await chooseFirst.focus();
  await page.keyboard.press("Space");
  await expect(
    form.getByText(/Nada se contabiliza ni reduce saldos hasta que otra persona/),
  ).toBeVisible();
  await inspect(page, "pagos-registrar", false, widths);

  expect(errors).toEqual([]);
});

test("approvals, reversal affected applications, cash closing warning, and invoice balance pass axe at 1440 and 360", async ({
  page,
}) => {
  const backend = supplierPaymentBackend({
    userId: MANAGER_ID,
    pendingCash: true,
    withReversalPayment: true,
    withVoidInvoice: true,
  });
  const errors = await start(page, backend, "/app/finanzas/aprobaciones", {
    membershipId: treasurer.id,
    now: FINANCE_NOW,
  });

  await page.getByRole("link", { name: /Revisar reverso/ }).click();
  await expect(page.getByText(/Al aprobar este reverso se retirarán/)).toBeVisible();
  await inspect(page, "pagos-reverso-aprobacion", false, widths);

  await page.goto(`/app/finanzas/proveedores/pagos/${postedPaymentId}`);
  await expect(page.getByRole("link", { name: "DIA/2026/0402" })).toBeVisible();
  await inspect(page, "pagos-detalle", false, widths);

  await page.goto(`/app/finanzas/proveedores/facturas/${openInvoice2.invoice_id}`);
  await expect(page.getByRole("heading", { name: "Estado de pago" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Registrar pago" })).toBeVisible();
  await inspect(page, "pagos-factura-saldo", false, widths);

  await page.goto(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`);
  await expect(page.getByText(/Al aprobar esta anulación se retirarán/)).toBeVisible();
  await inspect(page, "pagos-factura-anulacion", false, widths);

  await page.goto("/app/finanzas/caja/cierres");
  await page.getByRole("button", { name: "Cerrar una caja" }).click();
  await page.getByLabel("Caja", { exact: true }).selectOption("puj-01|DOP");
  await expect(
    page.getByText(/Hay pagos a proveedores en efectivo pendientes de aprobación/),
  ).toBeVisible();
  await inspect(page, "pagos-cierre-aviso", false, widths);

  expect(errors).toEqual([]);
});
