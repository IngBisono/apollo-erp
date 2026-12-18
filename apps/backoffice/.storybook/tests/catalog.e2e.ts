import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const stories = [
  "apollo-spinner--default",
  "apollo-spinner--decorative",
  "apollo-button--default",
  "apollo-button--primary",
  "apollo-button--pending",
  "apollo-button--disabled",
  "apollo-field--default",
  "apollo-field--invalid",
  "apollo-field--disabled",
  "apollo-state--loading",
  "apollo-state--empty",
  "apollo-state--failure",
  "apollo-state--retry",
  "apollo-table--loaded",
  "apollo-table--loading",
  "apollo-table--empty",
  "apollo-table--error-state",
  "apollo-filters--interactive",
  "apollo-filters--with-active-filters",
  "apollo-conflict--default",
  "apollo-form--server-validation",
  "apollo-form--conflict-409-preserves-input",
  "apollo-form--uncertain-outcome-guard",
  "apollo-confirm-dialog--interactive",
  "apollo-confirm-dialog--open-dialog",
  "apollo-reservationvoucher--client-voucher",
  "apollo-operation-attention--all-flags",
];

test("Storybook's built manager opens the real catalog without external requests", async ({
  page,
}) => {
  const external: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).origin !== "http://127.0.0.1:6006") external.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/?path=/story/apollo-button--default");
  const canvas = page.frameLocator("#storybook-preview-iframe");
  await expect(canvas.getByRole("button", { name: "Guardar cambios" })).toBeVisible();
  await expect(canvas.locator("html")).toHaveAttribute("lang", "es");
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

for (const theme of ["light", "dark"]) {
  for (const width of [320, 768, 1024, 1440]) {
    test(`${theme} component stories are accessible at ${width}px`, async ({ page }, info) => {
      const errors: string[] = [],
        external: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      page.on("request", (request) => {
        if (new URL(request.url()).origin !== "http://127.0.0.1:6006") external.push(request.url());
      });
      await page.setViewportSize({ width, height: 800 });
      for (const story of stories) {
        await page.goto(`/iframe.html?id=${story}&viewMode=story&globals=theme:${theme}`);
        await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
        if (story === "apollo-spinner--default") {
          await expect(page.getByRole("status", { name: "Cargando" })).toBeVisible();
        } else {
          await expect(page.locator("#storybook-root")).not.toBeEmpty();
        }
        expect(
          (
            await new AxeBuilder({ page })
              .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
              .analyze()
          ).violations,
        ).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        if (
          story === "apollo-field--invalid" ||
          story === "apollo-state--failure" ||
          story === "apollo-spinner--default" ||
          story === "apollo-table--loaded" ||
          story === "apollo-filters--with-active-filters" ||
          story === "apollo-conflict--default" ||
          story === "apollo-form--server-validation" ||
          story === "apollo-form--conflict-409-preserves-input" ||
          story === "apollo-form--uncertain-outcome-guard" ||
          story === "apollo-confirm-dialog--open-dialog" ||
          story === "apollo-reservationvoucher--client-voucher"
        ) {
          await page.screenshot({
            path: info.outputPath(`${story}-${theme}-${width}.png`),
            fullPage: true,
          });
        }
      }
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
    });
  }
}

test("keyboard operates controls; pending actions and invalid fields retain their semantics", async ({
  page,
}, info) => {
  await page.goto("/iframe.html?id=apollo-state--retry&viewMode=story");
  const retry = page.getByRole("button", { name: "Reintentar" });
  await retry.focus();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Reintento solicitado");
  await page.goto("/iframe.html?id=apollo-button--pending&viewMode=story");
  await expect(page.getByRole("button", { name: "Guardando…" })).toBeDisabled();
  await page.goto("/iframe.html?id=apollo-field--invalid&viewMode=story");
  const input = page.getByRole("textbox", { name: "Código" });
  await input.focus();
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription(/Usa letras, números o guiones/);

  await page.goto("/iframe.html?id=apollo-confirm-dialog--interactive&viewMode=story");
  const trigger = page.getByRole("button", { name: "Anular asignación" });
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("alertdialog", { name: "Anular asignación pendiente" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(trigger).toBeFocused();

  await page.goto("/iframe.html?id=apollo-form--server-validation&viewMode=story");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByLabel("Código")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("El código debe usar entre 2 y 12 letras o números.")).toBeVisible();

  await page.goto("/iframe.html?id=apollo-form--conflict-409-preserves-input&viewMode=story");
  await page.getByLabel("Nombre").fill("Traslado Editado");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("alert")).toContainText("El registro cambió mientras lo editabas");
  await expect(page.getByLabel("Nombre")).toHaveValue("Traslado Editado");

  await page.goto("/iframe.html?id=apollo-form--uncertain-outcome-guard&viewMode=story");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("alert")).toContainText("Resultado incierto en el envío anterior");
  await page.getByLabel("Nombre").fill("Traslado Editado Tras Incierto");
  await page.getByRole("button", { name: "Guardar cambios" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Editaste los datos después de un envío con resultado incierto",
  );
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.screenshot({
    path: info.outputPath("uncertain-outcome-notice-1440.png"),
    fullPage: true,
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await page.screenshot({
    path: info.outputPath("uncertain-outcome-notice-320.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Reintentar envío original" }).click();
  await expect(page.getByRole("status")).toContainText("Guardado correcto");
});

test("loading indicators respect reduced motion and decorative use is not announced twice", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Start every animation paused so the test inspects the real animation before it can finish.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "*, *::before, *::after { animation-play-state: paused !important; }";
      document.head.append(style);
    });
  });
  await page.goto("/iframe.html?id=apollo-spinner--default&viewMode=story");
  const spinner = page.getByRole("status", { name: "Cargando" });
  await expect(spinner).toBeVisible();
  await expect(spinner).toHaveCSS("animation-name", "apollo-spin");
  const timing = await spinner.evaluate((element) => {
    const animation = element
      .getAnimations()
      .find((item) => (item as CSSAnimation).animationName === "apollo-spin");
    return animation?.effect?.getComputedTiming() ?? null;
  });
  // A missing or renamed @keyframes rule leaves no CSSAnimation even though computed CSS still names it.
  expect(timing).not.toBeNull();
  expect(Number.isFinite(timing?.iterations)).toBe(true);
  expect(timing?.iterations).toBeGreaterThan(0);
  expect(timing?.endTime).toBeLessThanOrEqual(5000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(spinner).toHaveCSS("animation-name", "none");
  await page.goto("/iframe.html?id=apollo-state--loading&viewMode=story");
  await expect(page.getByRole("status")).toHaveCount(1);
  await expect(page.locator('[data-slot="spinner"]')).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator('[data-slot="spinner"]')).toHaveCSS("animation-name", "none");
});
