import { expect, test } from "@playwright/test";
import type { FinanceExpense } from "../src/api/finance-api";
import {
  createFinanceBackend,
  FINANCE_NOW,
  financeMembership,
  MANAGER_ID,
  TREASURER_ID,
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
const membership = financeMembership();
const finance = { membershipId: membership.id, now: FINANCE_NOW };
const EXPENSES = "/app/finanzas/gastos";

const existingNoReceipt: FinanceExpense = {
  id: "66666666-0000-4000-8000-000000000010",
  number: "CJD/2026/0080",
  status: "registered",
  revision: 1,
  entry_id: "44444444-0000-4000-8000-000000000080",
  branch_id: "puj-01",
  method: "cash",
  currency: "DOP",
  rate: null,
  amount: "450.00",
  expense_date: "2026-12-25",
  category: "vehicle_wash",
  description: "Lavado urgente antes de recogida",
  recipient: "Juan Lavador",
  reservation_id: "00000000-0000-4000-8000-000000000103",
  reservation_code: "R-000103",
  merchant: null,
  receipt_number: null,
  no_receipt_reason: "Lavadero de ruta no entrega factura",
  without_receipt: true,
  registered_by_user_id: TREASURER_ID,
  registered_by_name: "Teresa Sintética",
  registered_at: "2026-12-25T11:30:00+00:00",
  void: null,
};

test("expenses: register quick cash expense, view without-receipt marker, request void and approve in Approvals", async ({
  page,
}) => {
  const backend = createFinanceBackend({ expenses: [existingNoReceipt] });
  const errors = await start(page, backend, EXPENSES, finance);

  await expect(page.getByRole("row", { name: /CJD\/2026\/0080/ })).toContainText("Sin comprobante");
  await inspect(page, "gastos-lista", false, WIDTHS);

  await page.getByRole("button", { name: "Registrar gasto" }).press("Enter");
  const editor = page.getByRole("region", { name: "Registrar un gasto" });
  await editor.getByLabel("Sucursal").selectOption("puj-01");
  await expect(editor.getByLabel("Medio de pago")).toHaveValue("cash");
  await expect(editor.getByLabel("Moneda")).toHaveValue("DOP");
  await editor.getByLabel("Categoría").selectOption("fuel");
  await editor.getByLabel("Importe").fill("1250.00");
  await editor.getByLabel("Quién recibió el dinero").fill("Pedro Chofer");
  await editor.getByLabel("Comercio").fill("Estación Este");
  await editor.getByLabel("Número de comprobante").fill("FAC-881");
  await inspect(page, "gasto-nuevo", false, WIDTHS);

  await editor.getByRole("button", { name: "Registrar gasto" }).press("Enter");
  await expect(page.getByText(/^Se registró el gasto/)).toBeFocused();
  await inspect(page, "gasto-registrado", false, WIDTHS);

  await page.getByRole("link", { name: "Ver el gasto" }).press("Enter");
  await expect(page.getByRole("region", { name: "Resumen del gasto" })).toContainText(
    "Estación Este · FAC-881",
  );
  await inspect(page, "gasto-detalle", false, WIDTHS);

  await page.getByRole("button", { name: "Pedir la anulación" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Motivo").fill("Monto errado en el recibo");
  await inspect(page, "gasto-anulacion", true, WIDTHS);
  await dialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/^Se pidió la anulación/)).toBeFocused();

  // Switch to second person in Approvals to review expense data and decide.
  const pendingExpenses = backend.treasury.expenses;
  await page.unrouteAll();
  const approverErrors = await start(
    page,
    createFinanceBackend({ userId: MANAGER_ID, expenses: pendingExpenses }),
    "/app/finanzas/aprobaciones",
    finance,
  );
  await page.getByRole("button", { name: "Revisar y decidir" }).press("Enter");
  const reviewDialog = page.getByRole("alertdialog");
  await expect(reviewDialog).toContainText("Pedro Chofer");
  await expect(reviewDialog).toContainText("Estación Este · FAC-881");
  await expect(reviewDialog).toContainText("Monto errado en el recibo");
  await inspect(page, "aprobaciones-gasto", true, WIDTHS);

  await reviewDialog.getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByText(/^Se aprobó: Anular el gasto/)).toBeVisible();
  expect([...errors, ...approverErrors]).toEqual([]);
});
