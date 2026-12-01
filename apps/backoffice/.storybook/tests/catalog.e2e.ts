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
          story === "apollo-spinner--default"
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
}) => {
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
