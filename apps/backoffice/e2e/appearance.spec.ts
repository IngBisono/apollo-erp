import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

for (const theme of ["light", "dark"]) {
  for (const width of [320, 768, 1024, 1440]) {
    test(`${theme} appearance remains accessible at ${width}px`, async ({ page }, info) => {
      const errors: string[] = [];
      const external: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      page.on("request", (request) => {
        if (new URL(request.url()).origin !== new URL(info.project.use.baseURL as string).origin)
          external.push(request.url());
      });
      await page.setViewportSize({ width, height: 1000 });
      await page.goto("/");
      const selector = page.getByRole("combobox", { name: "Tema de la interfaz" });
      await selector.focus();
      await expect(selector).toBeFocused();
      await page.keyboard.press("Home");
      await page.keyboard.press(theme === "dark" ? "End" : "ArrowDown");
      await page.keyboard.press("Tab");
      await expect(selector).toHaveValue(theme);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await page.reload();
      await expect(selector).toHaveValue(theme);
      await expect(page.getByText("Zona Este · ejemplo", { exact: true })).toBeVisible();
      await page.getByRole("button", { name: "Nueva zona" }).click();
      await expect(page.getByRole("heading", { name: "Nueva zona" })).toBeFocused();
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
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
      await page.screenshot({
        path: info.outputPath(`appearance-${theme}-${width}.png`),
        fullPage: true,
      });
    });
  }
}

test("system appearance responds to the browser color preference", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

for (const preference of ["system", "dark", "light"]) {
  test(`${preference} appearance applies before the application bundle executes`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: preference === "dark" ? "light" : "dark" });
    await page.addInitScript(
      (value) => localStorage.setItem("apollo.appearance", value),
      preference,
    );
    let release = () => {};
    const paused = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/assets/*.js", async (route) => {
      await paused;
      await route.continue();
    });
    const navigation = page.goto("/", { waitUntil: "domcontentloaded" });
    try {
      const expected = preference === "light" ? "light" : "dark";
      await expect(page.locator("html")).toHaveAttribute("data-theme", expected);
      await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor))
        .toBe(expected === "dark" ? "rgb(21, 23, 22)" : "rgb(245, 245, 243)");
      await expect(page.locator("#root")).toBeEmpty();
    } finally {
      release();
      await navigation;
    }
    await expect(page.getByRole("combobox", { name: "Tema de la interfaz" })).toHaveValue(
      preference,
    );
  });
}
