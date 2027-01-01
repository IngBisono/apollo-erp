import { expect, test } from "@playwright/test";
import { FINANCE_NOW, MANAGER_ID } from "./finance-fixture";
import { inspect, start } from "./operations-harness";
import { accountant, payables, supplierBackend } from "./supplier-invoice-fixture";

const options = { membershipId: accountant.id, now: FINANCE_NOW };
const widths = [1440, 360];

test("payable services and a disputed invoice are accessible by keyboard and at both widths", async ({
  page,
}) => {
  const backend = supplierBackend();
  const errors = await start(page, backend, payables, options);
  const choose = page.getByRole("checkbox", { name: /Elegir RES-1 / });
  await expect(choose).toBeVisible();
  await expect(page.getByText("Traslado urgente por cambio de vuelo")).toBeVisible();
  await inspect(page, "proveedores-servicios", false, widths);
  await choose.focus();
  await page.keyboard.press("Space");
  const review = page.getByRole("button", { name: "Revisar factura" });
  await review.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Registrar factura/ })).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.type("TR-09");
  await expect(page.getByLabel("Número de factura")).toHaveValue("TR-09");
  await page.getByRole("textbox", { name: /Cobro del proveedor/ }).fill("1439.50");
  await expect(page.getByText(/10.63 de menos/)).toBeVisible();
  await page.getByLabel("Motivo").fill("No se utilizó la parada extra");
  await page.getByLabel("Ejecución").selectOption("no_show");
  await page.getByRole("checkbox", { name: /Elegir RES-5 / }).check();
  await expect(page.getByText(/Hasta que otra persona/)).toBeVisible();
  await inspect(page, "proveedores-no-show", false, widths);
  expect(errors).toEqual([]);
});

test("a second person reviews the complete invoice and sees later changes", async ({ page }) => {
  const errors = await start(
    page,
    supplierBackend({ userId: MANAGER_ID }),
    "/app/finanzas/aprobaciones",
    options,
  );
  await page.getByRole("link", { name: /Revisar factura/ }).click();
  await expect(page.getByText(/48.87 de más/)).toBeVisible();
  await expect(page.getByText("El proveedor cobró una hora de espera.")).toBeVisible();
  await inspect(page, "proveedores-aprobacion", false, widths);
  await page.getByRole("button", { name: "Rechazar" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("TR-218");
  await inspect(page, "proveedores-confirmacion", true, widths);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Cambios tras registrar" }).click();
  await expect(page.getByText(/Cambió la ejecución/)).toBeVisible();
  await inspect(page, "proveedores-cambios", false, widths);
  expect(errors).toEqual([]);
});
