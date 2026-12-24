import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { NOW, opsMembership, type UnplannedBackend } from "./unplanned-fixture";

export async function start(page: Page, backend: UnplannedBackend, path: string) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.clock.install({ time: new Date(NOW) });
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
      request.method() === "POST" ? request.postDataJSON() : null,
    );
    await route.fulfill({
      status: reply.status,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reply.body),
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  const profile = page.getByLabel("Perfil disponible");
  if (await profile.isVisible()) await profile.selectOption(opsMembership.id);
  return errors;
}

export async function inspect(page: Page, name: string, modal = false) {
  for (const width of [1440, 1280, 390]) {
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
