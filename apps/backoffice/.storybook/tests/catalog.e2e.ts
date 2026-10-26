import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const stories = [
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
  await expect(
    page.frameLocator("#storybook-preview-iframe").getByRole("button", { name: "Guardar cambios" }),
  ).toBeVisible();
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
        await expect(page.locator("#storybook-root")).not.toBeEmpty();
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
        if (story === "apollo-field--invalid" || story === "apollo-state--failure") {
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
