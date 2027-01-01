import { expect, test } from "@playwright/test";
import {
  agencyInvoice,
  applicationOf,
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
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
const membership = financeMembership();
const finance = { membershipId: membership.id, now: FINANCE_NOW };
const RECEIPT = `/app/finanzas/cobros/${dollarReceipt.id}`;
const INVOICE = `/app/finanzas/facturas/${agencyInvoice.id}`;
const AGING = "/app/finanzas/por-cobrar";
const partlyPaid = () => ({
  receipts: [{ ...dollarReceipt, unapplied_amount: "10000.00" }, pesoReceipt],
  applications: [applicationOf(dollarReceipt, agencyInvoice, "5000.00")],
});

test("receivables: apply a part from the receipt by keyboard", async ({ page }) => {
  const backend = createFinanceBackend();
  const errors = await start(page, backend, RECEIPT, finance);
  const apply = page.getByRole("button", { name: "Aplicar: VEN/2026/0001" });
  await expect(apply).toBeVisible();
  await inspect(page, "aplicar-desde-cobro", false, WIDTHS);
  await apply.press("Enter");
  const dialog = page.getByRole("alertdialog");
  const amount = dialog.getByLabel("Importe que se aplica");
  await expect(amount).toBeFocused();
  await expect(amount).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(apply).toBeFocused();
  await apply.press("Enter");
  await amount.fill("99999");
  await amount.press("Enter");
  await expect(dialog.getByText(/^No puede ser más de/)).toBeVisible();
  await expect(amount).toBeFocused();
  await inspect(page, "aplicar-de-mas", true, WIDTHS);
  await amount.fill("5000.25");
  await expect(dialog.getByText("14,999.75")).toBeVisible();
  await inspect(page, "aplicar-una-parte", true, WIDTHS);
  await amount.press("Enter");
  await expect(page.getByText(/^Se aplicaron 5,000.25/)).toBeFocused();
  await inspect(page, "aplicado", false, WIDTHS);
  expect(backend.writes).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("receivables: apply from the invoice in a closed month", async ({ page }) => {
  const backend = createFinanceBackend({ periods: [{ ...december, status: "closed" }] });
  await start(page, backend, INVOICE, finance);
  await page.getByRole("button", { name: "Aplicar: BCU/2026/0001" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: /^Usar / }).press("Enter");
  await dialog.getByRole("button", { name: "Aplicar", exact: true }).press("Enter");
  await expect(dialog.getByText(/el mes contable .* no está abierto/)).toBeVisible();
  await expect(dialog.getByLabel("Importe que se aplica")).toHaveValue("15000.00");
  await inspect(page, "aplicar-mes-cerrado", true, WIDTHS);
});

test("receivables: undoing is asked with a reason and approved by another person", async ({
  page,
}) => {
  const backend = createFinanceBackend(partlyPaid());
  const errors = await start(page, backend, RECEIPT, finance);
  await page.getByRole("button", { name: /^Deshacer la aplicación/ }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByLabel("Motivo")).toBeFocused();
  await dialog.getByLabel("Motivo").fill("Era para otra factura");
  await inspect(page, "deshacer-aplicacion", true, WIDTHS);
  await dialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/^Se pidió deshacer la aplicación/)).toBeFocused();
  await inspect(page, "deshacer-pedido", false, WIDTHS);
  await page.getByRole("link", { name: /^Se pidió deshacerla/ }).press("Enter");
  await expect(
    page.getByRole("row", { name: /^Retirar USD/ }).getByText(/^La pediste tú/),
  ).toBeVisible();
  await inspect(page, "aprobaciones-deshacer-propia", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("receivables: another person approves undoing it", async ({ page }) => {
  const own = createFinanceBackend(partlyPaid());
  const [application] = own.state.applications;
  const approval = {
    ...own.state.approvals[0],
    kind: "application_release" as const,
    status: "pending" as const,
    subject_id: application.id,
    subject_revision: application.revision,
    subject: `Retirar USD 5000.00 del cobro ${application.receipt_number} aplicado a la factura ${application.invoice_number} · ${SOL.agency_name}`,
    reason: "Era para otra factura",
  };
  const backend = createFinanceBackend({
    ...partlyPaid(),
    applications: [{ ...application, pending_release_approval_id: approval.id }],
    approvals: [approval],
    userId: MANAGER_ID,
  });
  const errors = await start(page, backend, "/app/finanzas/aprobaciones", finance);
  await page
    .getByRole("row", { name: /^Retirar USD/ })
    .getByRole("button", { name: "Aprobar" })
    .press("Enter");
  await inspect(page, "aprobaciones-deshacer", true, WIDTHS);
  await page.getByRole("alertdialog").getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByText(/^Se aprobó: Retirar USD/)).toBeVisible();
  await page.goto(RECEIPT);
  await expect(page.getByText(/^Se retiraron 5,000.00/)).toBeVisible();
  await inspect(page, "aplicacion-deshecha", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("receivables: an invoice whose credit note freed money", async ({ page }) => {
  const note = creditRequest(agencyInvoice, [agencyInvoice.lines[0].service_id], {
    status: "issued",
    number: "NCR/2026/0001",
    note_date: "2026-12-25",
  });
  const backend = createFinanceBackend({
    notes: [note],
    applications: [
      applicationOf(dollarReceipt, agencyInvoice, "15000.00", {
        revision: 2,
        applied_amount: "8000.00",
        releases: [releaseOf("credit_note", "7000.00", note.approval_id)],
      }),
    ],
  });
  const errors = await start(page, backend, INVOICE, finance);
  await expect(page.getByText(/^Una nota de crédito liberó 7,000.00/)).toBeVisible();
  await inspect(page, "factura-dinero-liberado", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("receivables: who owes what, overdue balances, payment terms and customer statement", async ({
  page,
}) => {
  const older = {
    ...agencyInvoice,
    id: `${agencyInvoice.id.slice(0, -1)}9`,
    number: "VEN/2026/0090",
    invoice_date: "2026-11-10",
    due_date: "2026-11-10",
  };
  const upcoming = {
    ...agencyInvoice,
    id: `${agencyInvoice.id.slice(0, -1)}8`,
    number: "VEN/2026/0091",
    invoice_date: "2026-12-25",
    due_date: "2027-01-10",
  };
  const backend = createFinanceBackend({
    invoices: [agencyInvoice, older, upcoming, directInvoice],
  });
  const errors = await start(page, backend, AGING, finance);
  const customer = page.getByRole("link", { name: SOL.agency_name });
  await expect(customer).toBeVisible();
  const agingTable = page.getByRole("region", { name: "Saldos por cliente" });
  await expect(agingTable.getByRole("columnheader", { name: "Por vencer" })).toBeVisible();
  await expect(agingTable.getByRole("columnheader", { name: "1 a 30 días" })).toBeVisible();
  const balancesTable = page.getByRole("region", { name: "Saldos por factura" });
  await expect(balancesTable.getByRole("link", { name: "VEN/2026/0001" })).toBeVisible();
  await expect(balancesTable.getByRole("link", { name: "VEN/2026/0091" })).toBeVisible();
  await balancesTable.getByLabel("Vencimiento").selectOption("true");
  await expect(balancesTable.getByRole("link", { name: "VEN/2026/0091" })).toHaveCount(0);
  await inspect(page, "por-cobrar", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "por-cobrar-oscuro", false, WIDTHS);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

  await page.getByRole("link", { name: "Plazos de pago" }).press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Plazos de pago" })).toBeVisible();
  await page.getByLabel("Plazo general (días)").fill("30");
  await page.getByLabel("Agencia", { exact: true }).selectOption(SOL.agency_id);
  await page.getByLabel("Plazo de la agencia (días)").fill("15");
  await page.getByRole("button", { name: "Agregar a la lista" }).press("Enter");
  await page.getByRole("button", { name: "Guardar plazos de pago" }).press("Enter");
  await expect(page.getByText("Se guardaron los plazos de pago.")).toBeVisible();
  await expect(page.getByText("Plazo general: 30 días")).toBeVisible();
  await expect(page.getByText(`${SOL.agency_name}: agregado con 15 días`)).toBeVisible();
  await inspect(page, "plazos-de-pago", false, WIDTHS);
  await page.getByRole("link", { name: "Volver a «Por cobrar»" }).press("Enter");

  await page.getByRole("link", { name: SOL.agency_name }).press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    `Estado de cuenta de ${SOL.agency_name}`,
  );
  await expect(page.getByText("Vencido al 25 dic 2026")).toBeVisible();
  await expect(page.getByRole("link", { name: "Cobro BCU/2026/0001" })).toBeVisible();
  await inspect(page, "estado-de-cuenta", false, WIDTHS);
  expect(page.url()).not.toContain("Sol");
  await page.getByRole("button", { name: "Pesos" }).press("Enter");
  await expect(page.getByText("No hay movimientos en esta moneda")).toBeVisible();
  expect(errors).toEqual([]);
});

test("receivables: a person of one branch understands what is missing", async ({ page }) => {
  const branch = financeMembership({
    scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
  });
  const backend = createFinanceBackend({
    membership: branch,
    applications: [
      applicationOf(dollarReceipt, agencyInvoice, "5000.00", {
        receipt_id: null,
        receipt_number: null,
      }),
    ],
  });
  await start(page, backend, INVOICE, finance);
  await expect(page.getByText("Cobro de otra sucursal")).toBeVisible();
  await inspect(page, "factura-otra-sucursal", false, WIDTHS);
  await page.goto(AGING);
  await expect(page.getByText(/^Ves solo las facturas de tu sucursal/)).toBeVisible();
  await inspect(page, "por-cobrar-sucursal", false, WIDTHS);
});
