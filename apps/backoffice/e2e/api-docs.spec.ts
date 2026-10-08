import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("API documentation supports keyboard navigation without requests to third parties", async ({
  page,
  baseURL,
}) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/api-docs/index.html");
  await expect(
    page.getByRole("heading", { name: "Contrato API de plataforma", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  const login = page.getByRole("link", { name: "POST /api/apollo/v1/session/login", exact: true });
  await login.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#login")).toBeFocused();
  const section = page.getByRole("region", {
    name: "POST /api/apollo/v1/session/login",
    exact: true,
  });
  const summary = section.locator("summary").filter({ hasText: "Cuerpo de solicitud" });
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(section.getByRole("link", { name: "LoginInput", exact: true })).toBeVisible();
  await section.getByRole("link", { name: "LoginInput", exact: true }).click();
  await expect(page.locator("#schemas-LoginInput")).toBeFocused();
  expect(requests.every((url) => new URL(url).origin === new URL(baseURL ?? "").origin)).toBe(true);
  expect(requests.some((url) => /\/api\/apollo\//.test(url))).toBe(false);
  expect(errors).toEqual([]);
});

for (const width of [320, 768, 1024, 1440]) {
  test(`API documentation has no horizontal page overflow or automated AA violations at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/api-docs/index.html");
    await page.locator("#login").scrollIntoViewIfNeeded();
    await page
      .locator("#login")
      .locator("..")
      .locator("summary")
      .filter({ hasText: "Cuerpo de solicitud" })
      .click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({ path: info.outputPath(`api-docs-${width}.png`), fullPage: false });
  });
}

test("API technical prose reflows with wider fallback fonts at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.goto("/api-docs/index.html");
  await page.evaluate(() => {
    document.documentElement.style.fontFamily = "monospace";
  });
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).fontFamily)).toBe(
    "monospace",
  );
  await page.locator("#inviteUser").scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator("#inviteUser").locator("..").locator("p[lang=en]")).toBeVisible();
});
