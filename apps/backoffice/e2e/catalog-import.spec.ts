import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

type MembershipFixture = {
  id: string;
  profile: string;
  label: string;
  package_version: number;
  revision: number;
  additional_package: null;
  capabilities: string[];
  scope: { operator_id: string; branch_id: string | null; assigned_user_id: null };
};

const adminMembership: MembershipFixture = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 5,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const readerMembership: MembershipFixture = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

async function installMockImportBackend(page: Page) {
  let activeMembership: MembershipFixture = adminMembership;
  let zoneListRequests = 0;
  const zones = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      code: "PUJ-NORTE",
      name: "Bávaro Norte",
      active: true,
      revision: 1,
    },
  ];

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "Content-Type": "application/json; charset=utf-8" };

    if (url.pathname === "/api/apollo/v1/session" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { authenticated: true, csrf_token: "synthetic-csrf-1" } }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            user_id: 7,
            operator_id: "alcega-rd",
            memberships: [adminMembership, readerMembership],
          },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requestedId = request.headers()["x-apollo-membership"];
      activeMembership = requestedId === readerMembership.id ? readerMembership : adminMembership;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: activeMembership }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/zones" && request.method() === "GET") {
      zoneListRequests += 1;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: zones, page: 1, has_more: false }),
      });
      return;
    }

    const singleZoneMatch = url.pathname.match(/^\/api\/apollo\/v1\/catalog\/zones\/([^/]+)$/);
    if (singleZoneMatch && request.method() === "GET") {
      const found = zones.find((zone) => zone.id === singleZoneMatch[1]);
      if (found) {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: found }) });
        return;
      }
      await route.fulfill({
        status: 404,
        headers,
        body: JSON.stringify({ error: { code: "not_found", message: "No encontrado" } }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/zones" && request.method() === "POST") {
      const body = request.postDataJSON() as {
        operation_id: string;
        code: string;
        name: string;
        active: boolean;
      };
      const existing = zones.find(
        (z) =>
          z.code.toUpperCase() === body.code.trim().toUpperCase() ||
          z.name.toLowerCase() === body.name.trim().toLowerCase(),
      );
      if (existing) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({
            error: {
              code: "catalog_duplicate",
              message: "Ya existe una zona con ese código o nombre.",
              existing_id: existing.id,
            },
          }),
        });
        return;
      }

      const created = {
        id: body.operation_id,
        code: body.code.trim().toUpperCase(),
        name: body.name.trim(),
        active: body.active,
        revision: 1,
      };
      zones.push(created);
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
      return;
    }

    await route.fulfill({
      status: 200,
      headers,
      body: JSON.stringify({ data: [], page: 1, has_more: false }),
    });
  });

  return {
    getZoneListRequests: () => zoneListRequests,
  };
}

test("catalog Excel import: paste valid + error + server duplicate row, accessibility (axe), 320px and read-only guard", async ({
  page,
}, testInfo) => {
  const mockState = await installMockImportBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByText("Bávaro Norte")).toBeVisible();

  await page.getByRole("button", { name: "Importar" }).click();
  const textarea = page.getByLabel("Pegar celdas de Excel o contenido CSV");
  await textarea.fill(
    "Código\tNombre\nPUJ-ESTE\tCosta del Este\n\tZona Sin Código\nPUJ-NORTE\tBávaro Norte",
  );

  await expect(page.getByText("Total: 3")).toBeVisible();
  await expect(page.getByText("Listas: 2")).toBeVisible();
  await expect(page.getByText("Con error: 1")).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("catalog-import-preview-1440.png"),
    fullPage: true,
  });

  const beforeImportListCalls = mockState.getZoneListRequests();
  await page.getByRole("button", { name: "Importar válidas (2)" }).click();
  await expect(page.getByText("Creadas: 1")).toBeVisible();
  await expect(page.getByText("Ya existían: 1")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copiar filas pendientes" })).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Costa del Este" })).toBeVisible();
  expect(mockState.getZoneListRequests() - beforeImportListCalls).toBe(1);

  const axe1440 = await new AxeBuilder({ page }).analyze();
  expect(axe1440.violations).toEqual([]);

  // Check 320px responsive import preview & summary with zero horizontal overflow
  await page.setViewportSize({ width: 320, height: 640 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  const axe320 = await new AxeBuilder({ page }).analyze();
  expect(axe320.violations).toEqual([]);

  await page.screenshot({
    path: testInfo.outputPath("catalog-import-summary-320.png"),
    fullPage: true,
  });

  // Read-only profile hides Importar button
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("banner").getByLabel("Perfil").selectOption(readerMembership.id);
  await expect(page.getByRole("button", { name: "Importar" })).toHaveCount(0);
  expect(page.url()).not.toContain("Costa");
});
