import { expect, test } from "@playwright/test";
import { createFinanceBackend, FINANCE_NOW, financeMembership } from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
// Only the administrator profile can hold both capabilities.
const membership = financeMembership({
  profile: "administrator",
  capabilities: ["finance.view", "reservations.view"],
});
const finance = { membershipId: membership.id, now: FINANCE_NOW };

test("invoices: from the list to the detail and its entry", async ({ page }) => {
  const errors = await start(
    page,
    createFinanceBackend({ membership }),
    "/app/finanzas/facturas",
    finance,
  );
  const list = page.getByRole("region", { name: "Facturas emitidas" });
  await expect(list.getByRole("link", { name: "VEN/2026/0000" })).toBeVisible();
  await inspect(page, "facturas", false, WIDTHS);
  await list.getByRole("link", { name: "VEN/2026/0001" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Factura VEN/2026/0001" })).toBeVisible();
  await expect(page.getByText("Documento interno sin valor fiscal.")).toBeVisible();
  await inspect(page, "factura-detalle", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "factura-detalle-oscuro", false, WIDTHS);
  await page
    .getByRole("region", { name: "Resumen de la factura" })
    .getByRole("link", { name: "VEN/2026/0001" })
    .click();
  await expect(page.getByRole("heading", { name: "Asiento VEN/2026/0001" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("changes after invoicing", async ({ page }) => {
  await start(page, createFinanceBackend({ membership }), "/app/finanzas/facturas", finance);
  await page.getByRole("link", { name: "Cambios tras facturar" }).click();
  await expect(page.getByRole("heading", { name: "Cambios tras facturar" })).toBeFocused();
  await expect(page.getByText("12,500.00 USD (cambió)")).toBeVisible();
  await inspect(page, "cambios-tras-facturar", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "cambios-tras-facturar-oscuro", false, WIDTHS);
});
