import { Buffer } from "node:buffer";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { voucherDetails } from "../tests/voucher-fixture";
import {
  createVoucherSettingsServer,
  NEW_LOGO,
  reservationsOnlyMembership,
  SAVED_LOGO,
  voucherSettingsMembership,
} from "../tests/voucher-settings-fixture";

const PATH = "/app/ajustes/voucher";

async function start(
  page: Page,
  membership: Parameters<typeof createVoucherSettingsServer>[0] = voucherSettingsMembership,
) {
  const server = createVoucherSettingsServer(membership);
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    // The browser itself reports the conflict that a test provokes.
    if (message.type() === "error" && !message.text().includes("409"))
      failures.push(message.text());
  });
  await page.route("**/api/apollo/v1/**", (route) => {
    const request = route.request();
    const answer = server.respond(
      request.method(),
      new URL(request.url()).pathname,
      request.postDataJSON(),
    );
    return route.fulfill(answer);
  });
  return { server, failures };
}

/** Accessible and without horizontal overflow at each size, with an optional picture. */
async function inspect(page: Page, name: string) {
  for (const width of [1440, 360]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      `${name} ${width}`,
    ).toBeLessThanOrEqual(width);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(violations, `${name} ${width}`).toEqual([]);
    if (process.env.APOLLO_SHOTS)
      await page.screenshot({
        path: `${process.env.APOLLO_SHOTS}/${name}-${width}.png`,
        fullPage: true,
      });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("edits the voucher settings with a preview, a logo and a history", async ({ page }) => {
  const { server, failures } = await start(page);
  await page.goto(PATH);
  await expect(page.getByText(/^Todavía no hay ajustes guardados/)).toBeVisible();
  await inspect(page, "sin-ajustes");

  await page.getByLabel("Nombre comercial").fill("Agencia Renovada");
  await page.getByLabel("Indicaciones de traslado").fill("Primera\nLlame al {phone}");
  await page.getByLabel("Elegir logo").setInputFiles({
    name: "logo.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(SAVED_LOGO, "base64"),
  });
  const preview = page.getByRole("article", { name: "R-EJEMPLO" });
  await expect(preview).toContainText("Agencia Renovada");
  await expect(preview).toContainText("Llame al 809-555-0100");
  await expect(preview.locator("img")).toHaveJSProperty("naturalWidth", 180);
  await inspect(page, "formulario");

  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText(/^Ajustes guardados \(revisión 1\)/)).toBeVisible();
  expect(server.saves[0].logo).toEqual({ action: "replace", content: SAVED_LOGO });
  expect(server.saves[0].instructions.transfer).toEqual(["Primera", "Llame al {phone}"]);

  await page.getByLabel("Cambiar logo").setInputFiles({
    name: "otro.png",
    mimeType: "image/png",
    buffer: Buffer.from(NEW_LOGO, "base64"),
  });
  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText(/^Ajustes guardados \(revisión 2\)/)).toBeVisible();
  await page.getByRole("button", { name: "Historial" }).click();
  await expect(page.getByText("Se cambió el logo")).toBeVisible();
  await inspect(page, "historial");

  await page.emulateMedia({ colorScheme: "dark" });
  await page.getByRole("radio", { name: "Excursión" }).check();
  await inspect(page, "oscuro");
  expect(new URL(page.url()).search).toBe("");
  expect(failures).toEqual([]);
});

test("removes the logo with the keyboard and only after confirming it", async ({ page }) => {
  const { server, failures } = await start(page);
  server.saveElsewhere({ logo: { action: "replace", content: SAVED_LOGO } });
  await page.goto(PATH);
  const remove = page.getByRole("button", { name: "Quitar logo" });
  await page.getByLabel("Dirección").focus();
  await page.keyboard.press("Tab");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "¿Quitar el logo?" });
  await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeFocused();
  await inspect(page, "quitar-logo");
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Elegir logo")).toBeFocused();

  // Leaving now would lose the change.
  await page.getByRole("link", { name: "Inicio", exact: true }).click();
  await expect(page.getByRole("alertdialog", { name: "Cambios sin guardar" })).toBeVisible();
  await page.getByRole("button", { name: "Seguir editando" }).click();
  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByText(/^Ajustes guardados \(revisión 2\)/)).toBeVisible();
  expect(server.saves.map((save) => save.logo)).toEqual([{ action: "remove" }]);
  expect(failures).toEqual([]);
});

test("shows errors by field and compares a conflict without losing the draft", async ({ page }) => {
  const { server, failures } = await start(page);
  await page.goto(PATH);
  await page.getByLabel("RNC").fill("");
  await page.getByLabel("Indicaciones de excursión").fill("Uno\nLlame a {nombre}");
  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByLabel("RNC")).toBeFocused();
  await expect(page.getByText(/^La indicación 2 tiene llaves/)).toBeVisible();
  await inspect(page, "errores");
  expect(server.saves).toEqual([]);

  await page.getByLabel("RNC").fill("111-11111-1");
  await page.getByLabel("Indicaciones de excursión").fill("Uno");
  server.saveElsewhere({
    company: { ...voucherDetails.company, trade_name: "Agencia de Otra Persona" },
  });
  await page.getByRole("button", { name: "Guardar ajustes" }).click();
  await expect(page.getByRole("row", { name: /Nombre comercial.*Otra Persona/ })).toBeVisible();
  await expect(page.getByLabel("RNC")).toHaveValue("111-11111-1");
  await inspect(page, "conflicto");
  await page.getByRole("button", { name: /^Descartar lo escrito/ }).click();
  await expect(page.getByLabel("Nombre comercial")).toHaveValue("Agencia de Otra Persona");
  expect(failures).toEqual([]);
});

test("a profile without the permission neither sees nor requests the settings", async ({
  page,
}) => {
  const { server, failures } = await start(page, reservationsOnlyMembership);
  await page.goto(PATH);
  await expect(page.getByRole("heading", { name: "Sin permiso para esta sección" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ajustes" })).toHaveCount(0);
  await inspect(page, "sin-permiso");
  expect(server.requests).toEqual([]);
  expect(failures).toEqual([]);
});
