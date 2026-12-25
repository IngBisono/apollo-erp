import { expect, test } from "@playwright/test";
import {
  billable,
  createFinanceBackend,
  exchangeRate,
  FINANCE_NOW,
  financeMembership,
  SOL,
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
const finance = { membershipId: financeMembership().id, now: FINANCE_NOW };
const PATH = "/app/finanzas/por-facturar";
const approved = exchangeRate({ status: "approved", revision: 2, rate: "60.00000000" });

test("a fortnight: from what is pending to the issued invoice", async ({ page }) => {
  const backend = createFinanceBackend({ rates: [], periods: [] });
  const errors = await start(page, backend, PATH, finance);
  const groups = page.getByRole("region", { name: "Por cliente" });
  await expect(groups.getByText("175.40 USD")).toBeVisible();
  await expect(page).toHaveTitle("Por facturar · Apollo Backoffice");
  await inspect(page, "por-facturar", false, WIDTHS);

  await groups
    .getByRole("button", { name: `Preparar factura de ${SOL.agency_name} en Dólares` })
    .press("Enter");
  await expect(page.getByRole("heading", { name: "Vista previa de la factura" })).toBeFocused();
  const obstacles = page.getByRole("region", { name: "Antes de emitirla hay que resolver esto" });
  await expect(obstacles.getByText(/Falta aprobar la tasa/)).toBeVisible();
  await inspect(page, "vista-previa-impedimentos", false, WIDTHS);

  // The person goes to solve it and finds the draft where it was.
  await obstacles.getByRole("link", { name: "Ir a los meses contables" }).click();
  await expect(page.getByRole("heading", { name: "Meses contables" })).toBeFocused();
  backend.state.rates.push(approved);
  backend.state.periods.push({ id: approved.id, month: "2026-12", status: "open", revision: 1 });
  await page.getByRole("link", { name: "Por facturar" }).click();
  await expect(obstacles).toHaveCount(0);

  await page
    .getByRole("region", { name: "Lo que queda fuera" })
    .getByRole("button", { name: /Incluir el no-show/ })
    .click();
  const summary = page.getByRole("region", { name: "Resumen de la factura" });
  await expect(summary.getByText("RD$ 13,524.00")).toBeVisible();
  await inspect(page, "vista-previa-lista", false, WIDTHS);

  backend.beforeNextWrite(() => {
    backend.state.services[0] = { ...backend.state.services[0], amount: "120.10" };
    return undefined;
  });
  const dialog = page.getByRole("alertdialog");
  await summary.getByRole("button", { name: "Emitir factura" }).click();
  await expect(dialog).toContainText("Una vez emitida no se puede cambiar");
  await inspect(page, "emitir-confirmar", true, WIDTHS);
  await dialog.getByRole("button", { name: "Emitir factura" }).click();
  await expect(page.getByText("El total era 225.40 USD y ahora es 245.40 USD.")).toBeVisible();
  await inspect(page, "vista-previa-cambio", false, WIDTHS);

  await summary.getByRole("button", { name: "Emitir factura" }).click();
  await dialog.getByRole("button", { name: "Emitir factura" }).click();
  await expect(page.getByRole("heading", { name: "Factura emitida" })).toBeFocused();
  await inspect(page, "factura-emitida", false, WIDTHS);
  // The browser reports the refused write on its own.
  expect(errors.filter((error) => !error.includes("409"))).toEqual([]);
});

test("500 services: the selection survives the pages", async ({ page }) => {
  const services = Array.from({ length: 500 }, (_, index) =>
    billable(index + 1, { service_date: "2026-12-03", no_show: index % 40 === 5 }),
  );
  await start(page, createFinanceBackend({ services }), PATH, finance);
  const list = page.getByRole("region", { name: "Servicios", exact: true });
  await list.getByRole("checkbox", { name: /R-0002/ }).press("Space");
  await list.getByRole("button", { name: "Página siguiente" }).click();
  // Page 2 holds one no-show, which is never chosen in bulk.
  await list.getByRole("button", { name: "Elegir los de esta página" }).click();
  await list.getByRole("button", { name: "Página siguiente" }).click();
  await expect(list.getByText("R-0051")).toBeVisible();
  const chosen = page.getByRole("region", { name: "Servicios elegidos" });
  await expect(chosen).toContainText("25 servicios elegidos de Agencia Sol Sintética");
  await inspect(page, "por-facturar-500", false, WIDTHS);
});

test("dark, read only and empty", async ({ page }) => {
  const backend = createFinanceBackend({
    membership: financeMembership({ capabilities: ["finance.view"] }),
  });
  await start(page, backend, PATH, finance);
  await expect(page.getByText(/Puedes consultar lo que falta por facturar/)).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await expect(page.getByText("R-0001")).toBeVisible();
  await inspect(page, "por-facturar-lectura-oscuro", false, WIDTHS);
  await page.getByLabel("Quincena", { exact: true }).selectOption("2026-11-16");
  await expect(
    page
      .getByRole("region", { name: "Por cliente" })
      .getByText("No queda nada por facturar en esta quincena"),
  ).toBeVisible();
  await inspect(page, "por-facturar-vacio-oscuro", false, WIDTHS);
});
