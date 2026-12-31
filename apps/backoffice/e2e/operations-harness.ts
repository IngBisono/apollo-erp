import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { NOW, opsMembership } from "./unplanned-fixture";

type Backend = {
  handle(method: string, url: URL, body: unknown): { status: number; body: unknown };
};

export async function start(
  page: Page,
  backend: Backend,
  path: string,
  { membershipId = opsMembership.id, now = NOW } = {},
) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.install({ time: new Date(now) });
  // As wide as the fallback font of the CI, so that an overflow shows up here first.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = "* { font-family: Verdana, sans-serif !important; }";
      document.head.append(style);
    });
  });
  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const reply = backend.handle(
      request.method(),
      new URL(request.url()),
      request.method() === "GET" ? null : request.postDataJSON(),
    );
    await route.fulfill({
      status: reply.status,
      headers: {
        "Content-Type":
          typeof reply.body === "string"
            ? reply.body.startsWith("\uFEFF")
              ? "text/csv; charset=UTF-8"
              : "application/pdf"
            : "application/json",
      },
      body: typeof reply.body === "string" ? reply.body : JSON.stringify(reply.body),
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const profile = page.getByLabel("Perfil disponible");
  if (await profile.isVisible()) await profile.selectOption(membershipId);
  return errors;
}

export async function inspect(
  page: Page,
  name: string,
  modal = false,
  widths: readonly number[] = [1440, 1280, 390],
) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() =>
      [document.documentElement, ...document.querySelectorAll('[role="alertdialog"]')].map(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    );
    expect(Math.max(...overflow), `${name} at ${width}px`).toBeLessThanOrEqual(0);
    if (width !== 1280) {
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations, `${name} at ${width}px`).toEqual([]);
      if (process.env.APOLLO_SHOTS) {
        mkdirSync(process.env.APOLLO_SHOTS, { recursive: true });
        await page.screenshot({
          path: join(process.env.APOLLO_SHOTS, `${name}-${width}.png`),
          fullPage: !modal,
        });
      }
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
