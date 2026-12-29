import { expect, test } from "@playwright/test";
import {
  createFinanceBackend,
  dollarEntry,
  FINANCE_NOW,
  financeMembership,
  MANAGER_ID,
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";
import { closing, deposit, treasuryRequest } from "./treasury-fixture";

const WIDTHS = [1440, 360];
const membership = financeMembership();
const finance = { membershipId: membership.id, now: FINANCE_NOW };
const BOXES = "/app/finanzas/caja";
const PUJ = "Caja en pesos de la sucursal puj-01";
const lacking = {
  ...closing,
  counted_amount: "10400.00",
  difference_amount: "-100.00",
  difference_status: "pending" as const,
  adjustment: treasuryRequest(),
};

test("treasury: the balances and what moved each box", async ({ page }) => {
  const errors = await start(page, createFinanceBackend(), BOXES, finance);
  await expect(page.getByRole("row", { name: new RegExp(PUJ) })).toContainText("10,500.00");
  await inspect(page, "caja-saldos", false, WIDTHS);
  await page.getByRole("link", { name: `Ver movimientos: ${PUJ}` }).press("Enter");
  await expect(
    page.getByText(/su último día cerrado\. Los posteriores no se muestran/),
  ).toBeVisible();
  await expect(page.getByRole("row", { name: /CJD\/2026\/102/ })).toBeVisible();
  await expect(page.getByText("4,200.00")).toHaveCount(0);
  await inspect(page, "caja-movimientos", false, WIDTHS);
  await page.getByRole("link", { name: "Volver a los saldos" }).press("Enter");
  await page.getByRole("link", { name: /Ver movimientos: Caja en pesos .* bav-02/ }).press("Enter");
  await expect(page.getByText(/^Esta caja nunca se ha cerrado/)).toBeVisible();
  await inspect(page, "caja-sin-cerrar", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("treasury: a deposit by keyboard, without enough cash first", async ({ page }) => {
  const backend = createFinanceBackend();
  await start(page, backend, `${BOXES}/depositos`, finance);
  await page.getByRole("button", { name: "Registrar depósito" }).press("Enter");
  const editor = page.getByRole("region", { name: "Registrar un depósito" });
  await editor.getByLabel("De qué caja sale").selectOption({ label: "puj-01 · pesos" });
  await editor.getByLabel("Importe").fill("20000");
  await editor.getByLabel("Referencia").fill("DEP-900");
  await expect(editor.getByText(/^Saldrán .* Entrarán en: Banco en pesos/)).toBeVisible();
  await inspect(page, "deposito-nuevo", false, WIDTHS);
  await editor.getByLabel("Referencia").press("Enter");
  await expect(editor.getByText(/^La caja no tenía tanto efectivo/).first()).toBeVisible();
  await expect(editor.getByLabel("Importe")).toHaveValue("20000");
  await expect(page.getByText(/14,?700/)).toHaveCount(0);
  await inspect(page, "deposito-sin-efectivo", false, WIDTHS);
  await editor.getByLabel("Importe").fill("2500");
  await editor.getByLabel("Día del depósito").fill("2026-12-24");
  await expect(editor.getByText(/^La caja ya se contó y se cerró/)).toBeVisible();
  await inspect(page, "deposito-dia-cerrado", false, WIDTHS);
  await editor.getByLabel("Día del depósito").fill("2026-12-25");
  await editor.getByLabel("Importe").press("Enter");
  await expect(page.getByText(/^Se registró el depósito/)).toBeFocused();
  await inspect(page, "deposito-registrado", false, WIDTHS);
  await page.getByRole("link", { name: "Ver el depósito" }).press("Enter");
  await page.getByRole("button", { name: "Pedir la reversión" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByLabel("Motivo")).toBeFocused();
  await dialog.getByLabel("Motivo").fill("Se registró dos veces");
  await inspect(page, "deposito-reversion", true, WIDTHS);
  await dialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/^Se pidió la reversión/)).toBeFocused();
  await inspect(page, "deposito-reversion-pedida", false, WIDTHS);
});

test("treasury: the count is blind, and its difference is explained afterwards", async ({
  page,
}) => {
  const backend = createFinanceBackend();
  const errors = await start(page, backend, `${BOXES}/cierres`, finance);
  await expect(page.getByRole("row", { name: /24 dic 2026/ })).toContainText("Sin diferencia");
  await page.getByRole("button", { name: "Cerrar una caja" }).press("Enter");
  const editor = page.getByRole("region", { name: "Cerrar una caja" });
  await expect(editor.getByRole("heading", { name: "Cerrar una caja" })).toBeFocused();
  await editor.getByLabel("Caja", { exact: true }).selectOption({ label: "puj-01 · pesos" });
  await editor.getByLabel("Efectivo contado").fill("14650");
  await expect(editor.getByText(/^Este conteo queda guardado aunque no coincida/)).toBeVisible();
  await expect(page.getByText(/14,?700|4,?200|10,?500/)).toHaveCount(0);
  await inspect(page, "cierre-conteo", false, WIDTHS);
  await editor.getByLabel("Efectivo contado").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Cierre de caja del 25 dic 2026",
  );
  await expect(page.getByRole("region", { name: "Resultado del conteo" })).toContainText(
    /Faltan RD\$\s50\.00/,
  );
  await inspect(page, "cierre-por-explicar", false, WIDTHS);
  await page.getByRole("button", { name: "Explicar la diferencia" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByLabel("Motivo").fill("Se devolvió cambio de más");
  await inspect(page, "cierre-explicar", true, WIDTHS);
  await dialog.getByRole("button", { name: "Enviar explicación" }).press("Enter");
  await expect(page.getByText(/^Se envió la explicación/)).toBeFocused();
  await inspect(page, "cierre-esperando", false, WIDTHS);
  await page.getByRole("button", { name: "Pedir la reapertura" }).press("Enter");
  await dialog.getByLabel("Motivo").fill("Faltó contar un sobre");
  await inspect(page, "cierre-reapertura", true, WIDTHS);
  await dialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/^Se pidió la reapertura/)).toBeFocused();
  await inspect(page, "cierre-reapertura-pedida", false, WIDTHS);
  await page.getByRole("link", { name: "Volver a los cierres" }).press("Enter");
  await expect(page.getByRole("row", { name: /25 dic 2026/ })).toContainText("Esperando decisión");
  await inspect(page, "cierres-lista", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("treasury: whoever asked cannot decide, and another person can", async ({ page }) => {
  const asked = {
    closings: [
      { ...lacking, reopening: treasuryRequest({ approval_id: dollarEntry.id, reason: "Faltó" }) },
    ],
    deposits: [{ ...deposit, reversal: treasuryRequest({ approval_id: deposit.id }) }],
  };
  const errors = await start(
    page,
    createFinanceBackend(asked),
    "/app/finanzas/aprobaciones",
    finance,
  );
  await expect(page.getByText(/^La pediste tú/)).toHaveCount(4);
  await inspect(page, "aprobaciones-caja-propias", false, WIDTHS);
  await page.unrouteAll();
  await start(
    page,
    createFinanceBackend({ ...asked, userId: MANAGER_ID }),
    "/app/finanzas/aprobaciones",
    finance,
  );
  await page
    .getByRole("row", { name: /^Faltante de caja/ })
    .getByRole("button", { name: "Aprobar" })
    .press("Enter");
  await inspect(page, "aprobaciones-caja", true, WIDTHS);
  await page.getByRole("alertdialog").getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByText(/^Se aprobó: Faltante de caja/)).toBeVisible();
  await page.goto(`${BOXES}/cierres/${closing.id}`);
  await expect(page.getByText(/^Otra persona aprobó la diferencia/)).toBeVisible();
  await inspect(page, "cierre-diferencia-aprobada", false, WIDTHS);
  expect(errors).toEqual([]);
});
