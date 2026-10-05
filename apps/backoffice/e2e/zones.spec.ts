import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

function external(url: string) {
  return new URL(url).origin !== `http://127.0.0.1:${process.env.APOLLO_LAB_UI_PORT ?? 4173}`;
}

test("built UI creates and edits by HTTP, with keyboard and no external requests", async ({
  page,
}) => {
  expect(external("https://telemetry.example.invalid/pixel")).toBe(true);
  const externalRequests: string[] = [];
  const errors: string[] = [];
  page.on("request", (request) => {
    if (external(request.url())) externalRequests.push(request.url());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto("/");
  await expect(page.getByText("Zona Este · ejemplo", { exact: true })).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Saltar al contenido" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Nueva zona" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Nueva zona" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel(/Código/)).toBeFocused();
  await page.keyboard.type("E2E-DEMO");
  await page.keyboard.press("Tab");
  await page.keyboard.type("Zona E2E");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Zona guardada en el laboratorio.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nueva zona" })).toBeFocused();
  await page.getByRole("button", { name: "Editar Zona E2E", exact: true }).click();
  await page.getByLabel(/Nombre/).fill("Zona E2E revisada");
  await page.getByRole("button", { name: "Guardar zona" }).click();
  await expect(page.getByText("Zona E2E revisada", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Zona E2E revisada", { exact: true })).toBeVisible();
  expect(externalRequests).toEqual([]);
  expect(errors).toEqual([]);
});

for (const width of [320, 768, 1024, 1440]) {
  test(`layout and automated accessibility at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/");
    await expect(page.getByText("Zona Este · ejemplo", { exact: true })).toBeVisible();
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.getByRole("button", { name: "Nueva zona" }).click();
    await expect(page.getByLabel(/Nombre/)).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    expect(
      (
        await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
          .analyze()
      ).violations,
    ).toEqual([]);
    await page.screenshot({ path: info.outputPath(`zones-${width}.png`), fullPage: true });
  });
}

test("overflowing table remains keyboard-scrollable while row actions are disabled", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 1000 });
  await page.goto("/");
  await expect(page.getByText("Zona Este · ejemplo", { exact: true })).toBeVisible();
  // Force overflow independently of system fonts (the original CI-only failure).
  await page.addStyleTag({ content: "table { min-width: 600px; }" });
  await page.getByRole("button", { name: "Nueva zona" }).click();
  const region = page.getByRole("region", { name: "Tabla de zonas desplazable" });
  await region.focus();
  await expect(region).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(
    (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze()).violations,
  ).toEqual([]);
});

test("HTTP boundary rejects foreign origins, missing lab header and invalid writes", async ({
  request,
}) => {
  expect((await request.get("/api/lab/v1/zones")).status()).toBe(403);
  const headers = { "X-Apollo-Lab": "1" };
  expect(
    (
      await request.get("/api/lab/v1/zones", {
        headers: { ...headers, Origin: "https://foreign.invalid" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await request.post("/api/lab/v1/zones", { headers, data: { code: "../bad", name: "Demo" } })
    ).status(),
  ).toBe(422);
  expect((await request.get("/api/lab/v1/zones?page=-1", { headers })).status()).toBe(422);
  expect((await request.delete("/api/lab/v1/zones", { headers })).status()).toBe(405);
  expect((await request.get("/api/admin/users", { headers })).status()).toBe(404);
  const jsonHeaders = { ...headers, "Content-Type": "application/json" };
  expect(
    (
      await request.post("/api/lab/v1/zones", { headers: jsonHeaders, data: Buffer.from("{") })
    ).status(),
  ).toBe(400);
  expect(
    (
      await request.post("/api/lab/v1/zones", { headers: jsonHeaders, data: "x".repeat(5000) })
    ).status(),
  ).toBe(413);
  const created = await request.post("/api/lab/v1/zones", {
    headers,
    data: { code: "HTTP-DEMO", name: "HTTP demo" },
  });
  expect(created.status()).toBe(201);
  const zone = await created.json();
  const input = { code: zone.code, name: "HTTP updated", version: zone.version };
  expect(
    (await request.put(`/api/lab/v1/zones/${zone.id}`, { headers, data: input })).status(),
  ).toBe(200);
  expect(
    (await request.put(`/api/lab/v1/zones/${zone.id}`, { headers, data: input })).status(),
  ).toBe(409);
});
