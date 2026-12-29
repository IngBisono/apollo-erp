import { expect, test } from "@playwright/test";
import { createFinanceBackend, FINANCE_NOW, financeMembership } from "./finance-fixture";
import { inspect, start } from "./operations-harness";
import { closedSheet, openSheet, sheet } from "./reconciliation-fixture";
import { bankMovements, movement } from "./treasury-fixture";

const WIDTHS = [1440, 360];
const finance = { membershipId: financeMembership().id, now: FINANCE_NOW };
const LIST = "/app/finanzas/caja/conciliaciones";
const [first, second, third] = bankMovements;

test("reconciliation: from the statement to its closing, by keyboard", async ({ page }) => {
  const backend = createFinanceBackend({
    movements: bankMovements,
    reconciliations: [closedSheet(5)],
  });
  const errors = await start(page, backend, LIST, finance);
  await page.getByRole("button", { name: "Empezar una conciliación" }).press("Enter");
  const editor = page.getByRole("region", { name: "Empezar una conciliación" });
  await expect(editor.getByRole("heading")).toBeFocused();
  await editor.getByLabel("Banco", { exact: true }).selectOption({ label: "puj-01 · pesos" });
  await expect(editor.getByText(/^El último extracto conciliado .* 30 nov 2026/)).toBeVisible();
  await editor.getByLabel("Último día del extracto").fill("2026-12-24");
  await editor.getByLabel("Saldo final del extracto").fill("1135");
  await inspect(page, "conciliacion-empezar", false, WIDTHS);
  await editor.getByLabel("Saldo final del extracto").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Conciliación hasta el 24 dic 2026",
  );
  await expect(page.getByRole("button", { name: "Cerrar la conciliación" })).toBeDisabled();
  for (const item of [first, second, third]) {
    await page.getByRole("checkbox", { name: new RegExp(item.number) }).press("Space");
  }
  await expect(page.getByText(/^3 elegidos, suman RD\$\s1,150\.00/)).toBeVisible();
  await inspect(page, "conciliacion-elegidos", false, WIDTHS);
  await page.getByRole("button", { name: "Marcar 3 como que aparecen" }).press("Enter");
  await expect(page.getByText("Se marcaron 3 movimientos.")).toBeVisible();
  await expect(page.getByText(/^En el extracto hay RD\$\s15\.00 menos/).first()).toBeVisible();
  await inspect(page, "conciliacion-falta-explicar", false, WIDTHS);

  await page.getByRole("button", { name: "Anotar una partida" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByLabel("Qué pasó en el banco")).toBeFocused();
  await dialog.getByLabel("Importe").fill("15");
  await dialog.getByLabel("Motivo").fill("Comisión del banco");
  await inspect(page, "conciliacion-partida", true, WIDTHS);
  await dialog.getByLabel("Motivo").press("Enter");
  await expect(page.getByText("Se anotó la partida.")).toBeVisible();
  await expect(page.getByText(/^Todo está explicado/).first()).toBeVisible();
  await inspect(page, "conciliacion-lista-para-cerrar", false, WIDTHS);
  await page.getByRole("button", { name: "Cerrar la conciliación" }).press("Enter");
  await inspect(page, "conciliacion-cerrar", true, WIDTHS);
  await dialog.getByRole("button", { name: "Cerrar la conciliación" }).press("Enter");
  await expect(page.getByText("Se cerró la conciliación.")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(0);

  await page.getByRole("button", { name: "Pedir la reapertura" }).press("Enter");
  await dialog.getByLabel("Motivo").fill("Faltaba una comisión");
  await inspect(page, "conciliacion-reapertura", true, WIDTHS);
  await dialog.getByRole("button", { name: "Enviar solicitud" }).press("Enter");
  await expect(page.getByText(/^Se pidió la reapertura/)).toBeVisible();
  await inspect(page, "conciliacion-cerrada", false, WIDTHS);
  await page.getByRole("link", { name: "Volver a las conciliaciones" }).press("Enter");
  await expect(page.getByRole("row", { name: /24 dic 2026/ })).toContainText("Reapertura pedida");
  await inspect(page, "conciliaciones-lista", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("reconciliation: another person changed it, and what has the focus is never covered", async ({
  page,
}) => {
  const bank = { branch_id: "puj-01", type: "bank", currency: "DOP" } as const;
  const many = Array.from({ length: 24 }, (_, index) =>
    movement(40 + index, bank, "2026-12-05", "10.00"),
  );
  const backend = createFinanceBackend({
    movements: [...bankMovements, ...many],
    reconciliations: [openSheet, sheet(2, { branch_id: "bav-02" })],
  });
  await start(page, backend, `${LIST}/${openSheet.id}`, finance);
  await page.getByRole("checkbox", { name: new RegExp(first.number) }).press("Space");
  await page.getByRole("checkbox", { name: new RegExp(third.number) }).press("Space");
  backend.treasury.reconciliations.revise(openSheet.id, { entry_ids: [first.entry_id] });
  await page.getByRole("button", { name: "Marcar 2 como que aparecen" }).press("Enter");
  await expect(page.getByText(/^No se aplicó tu cambio: otra persona/)).toBeVisible();
  await expect(page.getByText(/^1 elegido, suma RD\$\s400\.00/)).toBeVisible();
  await inspect(page, "conciliacion-conflicto", false, WIDTHS);

  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 740 });
    const boxes = page.getByRole("checkbox");
    await boxes.last().focus();
    for (let step = await boxes.count(); step > 1; step -= 1) {
      // Two stops in each row: the box and the link of its entry.
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      const covered = await page.evaluate(() => {
        const panel = document.querySelector(".reconciliation-balance")?.getBoundingClientRect();
        const focused = document.activeElement?.getBoundingClientRect();
        return !panel || !focused || (panel.top <= 1 && focused.top < panel.bottom);
      });
      expect(covered).toBe(false);
    }
  }
});
