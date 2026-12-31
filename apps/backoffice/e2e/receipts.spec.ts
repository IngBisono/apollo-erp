import { expect, test } from "@playwright/test";
import {
  askedReversal,
  createFinanceBackend,
  dollarReceipt,
  exchangeRate,
  FINANCE_NOW,
  financeMembership,
  MANAGER_ID,
  SOL,
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
const membership = financeMembership();
const finance = { membershipId: membership.id, now: FINANCE_NOW };
const LIST = "/app/finanzas/cobros";

test("receipts: list, register by keyboard with a missing rate, and see it", async ({ page }) => {
  const backend = createFinanceBackend();
  const errors = await start(page, backend, LIST, finance);
  await expect(page.getByRole("link", { name: "BCU/2026/0001" })).toBeVisible();
  await inspect(page, "cobros", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "cobros-oscuro", false, WIDTHS);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

  await page.getByRole("button", { name: "Registrar cobro" }).press("Enter");
  const form = page.getByRole("region", { name: "Registrar un cobro" });
  await expect(form.getByRole("heading", { name: "Registrar un cobro" })).toBeFocused();
  await form.getByRole("button", { name: "Registrar cobro" }).press("Enter");
  await expect(form.getByLabel("Agencia", { exact: true })).toBeFocused();
  await inspect(page, "cobro-falta-cliente", false, WIDTHS);
  await form.getByLabel("Agencia", { exact: true }).selectOption(SOL.agency_id);
  await form.getByLabel("Sucursal").selectOption("puj-01");
  await form.getByLabel("Medio").selectOption("transfer");
  await form.getByLabel("Moneda").selectOption("USD");
  await form.getByLabel("Importe").fill("2500");
  await form.getByLabel("Referencia").fill("TRF-2026-777");
  await expect(form.getByText("Falta la tasa del dólar aprobada para ese día.")).toBeVisible();
  await expect(form.getByText(/^Entrarán .* en: Banco en dólares/)).toBeVisible();
  await inspect(page, "cobro-falta-tasa", false, WIDTHS);

  backend.state.rates.push(exchangeRate({ status: "approved", revision: 2 }));
  await form.getByRole("button", { name: "Volver a comprobar" }).press("Enter");
  await expect(form.getByText("Falta la tasa del dólar aprobada para ese día.")).toHaveCount(0);
  await form.getByRole("button", { name: "Registrar cobro" }).press("Enter");
  await expect(page.getByText(/^Se registró el cobro BCU/)).toBeFocused();
  await inspect(page, "cobro-registrado", false, WIDTHS);
  await page.getByRole("link", { name: "Ver el cobro" }).press("Enter");
  await expect(page.getByRole("heading", { name: /^Cobro BCU/ })).toBeFocused();
  await inspect(page, "cobro-detalle", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("receipts: a direct sale by its code, and a lost answer that is checked", async ({ page }) => {
  const backend = createFinanceBackend();
  await start(page, backend, LIST, finance);
  await page.getByRole("button", { name: "Registrar cobro" }).click();
  const form = page.getByRole("region", { name: "Registrar un cobro" });
  await form.getByLabel("Quién paga").selectOption("holder");
  await form.getByLabel("Código de la reserva").fill("R-000999");
  await form.getByLabel("Código de la reserva").press("Enter");
  await expect(form.getByText(/^No encontramos una venta directa/)).toBeVisible();
  await inspect(page, "cobro-reserva-no-encontrada", false, WIDTHS);
  await form.getByLabel("Código de la reserva").fill("r-000103");
  await form.getByRole("button", { name: "Buscar reserva" }).press("Enter");
  await expect(form.getByText(/^Reserva R-000103, a nombre de/)).toBeVisible();
  await form.getByLabel("Sucursal").selectOption("bav-02");
  await form.getByLabel("Medio").selectOption("cash");
  await form.getByLabel("Moneda").selectOption("DOP");
  await form.getByLabel("Importe").fill("9000");
  backend.beforeNextWrite(() => "lose-reply");
  await form.getByRole("button", { name: "Registrar cobro" }).press("Enter");
  const check = form.getByRole("button", { name: "Comprobar si se registró" });
  await expect(check).toBeVisible();
  await inspect(page, "cobro-respuesta-perdida", false, WIDTHS);
  await check.press("Enter");
  await expect(page.getByText(/^Se registró el cobro CJD/)).toBeFocused();
  expect(backend.writes).toHaveLength(1);
  expect(page.url()).not.toContain("Clara");
});

test("receipts: leaving a started form asks first", async ({ page }) => {
  await start(page, createFinanceBackend(), LIST, finance);
  await page.getByRole("button", { name: "Registrar cobro" }).click();
  await page.getByLabel("Importe").fill("9000");
  await page.getByRole("link", { name: "Facturas", exact: true }).click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await inspect(page, "cobro-salir", true, WIDTHS);
});

test("receipts: ask for a reversal and wait for another person", async ({ page }) => {
  const backend = createFinanceBackend({
    receipts: [{ ...dollarReceipt, unapplied_amount: "3000.00" }],
  });
  const errors = await start(page, backend, `${LIST}/${dollarReceipt.id}`, finance);
  const ask = page.getByRole("button", { name: "Pedir la reversión" });
  await ask.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByLabel("Motivo")).toBeFocused();
  await inspect(page, "cobro-pedir-reversion", true, WIDTHS);
  await page.keyboard.press("Escape");
  await expect(ask).toBeFocused();
  await ask.press("Enter");
  await dialog.getByLabel("Motivo").fill("Se registró dos veces");
  await dialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/^Se pidió la reversión/)).toBeFocused();
  await inspect(page, "cobro-reversion-pedida", false, WIDTHS);
  await page.getByRole("link", { name: "Ver las solicitudes pendientes" }).press("Enter");
  await expect(
    page.getByRole("row", { name: /Reversar el cobro BCU/ }).getByText(/^La pediste tú/),
  ).toBeVisible();
  await inspect(page, "aprobaciones-reversion-propia", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("receipts: another person approves the reversal", async ({ page }) => {
  const backend = createFinanceBackend({
    receipts: [{ ...dollarReceipt, unapplied_amount: "3000.00", reversal: askedReversal() }],
    userId: MANAGER_ID,
  });
  const errors = await start(page, backend, "/app/finanzas/aprobaciones", finance);
  const request = page.getByRole("row", { name: /Reversar el cobro BCU/ });
  await request.getByRole("button", { name: "Aprobar" }).press("Enter");
  await inspect(page, "aprobaciones-reversion-aprobar", true, WIDTHS);
  await page.getByRole("alertdialog").getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByText(/^Se aprobó: Reversar el cobro/)).toBeVisible();
  await page.goto(`${LIST}/${dollarReceipt.id}`);
  await expect(page.getByText(/^Este cobro se reversó/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Descargar recibo" })).toBeVisible();
  await inspect(page, "cobro-reversado", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("receipt download: file, loading, error and reversed", async ({ page }) => {
  const backend = createFinanceBackend();
  const errors = await start(page, backend, `${LIST}/${dollarReceipt.id}`, finance);
  const button = page.getByRole("button", { name: "Descargar recibo" });
  await expect(button).toBeVisible();
  const saved = page.waitForEvent("download");
  await button.press("Enter");
  expect((await saved).suggestedFilename()).toBe("recibo-BCU-2026-0001.pdf");
  await inspect(page, "cobro-pdf", false, WIDTHS);
  expect(errors).toEqual([]);

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/finance/receipts/*/pdf", async (route) => {
    await held;
    await route.fallback();
  });
  backend.beforeNextWrite(() => "lose-reply");
  await button.click();
  await expect(page.getByRole("button", { name: "Preparando recibo…" })).toBeDisabled();
  await inspect(page, "cobro-pdf-preparando", false, WIDTHS);
  release();
  await expect(page.getByRole("alert")).toBeVisible();
  await inspect(page, "cobro-pdf-error", false, WIDTHS);
  await expect(button).toBeEnabled();
});
