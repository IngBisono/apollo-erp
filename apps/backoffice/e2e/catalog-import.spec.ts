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

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ");
}

async function installMockImportBackend(page: Page) {
  let activeMembership: MembershipFixture = adminMembership;
  let zoneListRequests = 0;
  let contactCreatesCount = 0;
  const contactOperationIds = new Map<string, string[]>();
  let row250Failures = 0;

  const zones = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      code: "PUJ-NORTE",
      name: "Bávaro Norte",
      active: true,
      revision: 1,
    },
  ];

  const agencies = [
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      partner_id: 201,
      active: true,
      revision: 1,
      reference_policy: "optional",
      name: "Agencia Bávaro Turística",
      tax_id: "101-202-303",
      email: "bavaro@example.invalid",
      phone: "809-555-0101",
      partner_version: "v1",
      partner_status: "available",
      available: true,
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
      partner_id: 202,
      active: true,
      revision: 1,
      reference_policy: "optional",
      name: "Viajes Sol",
      tax_id: "130-11111-1",
      email: null,
      phone: null,
      partner_version: "v1",
      partner_status: "available",
      available: true,
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3",
      partner_id: 203,
      active: true,
      revision: 1,
      reference_policy: "required",
      name: "Viajes Sol",
      tax_id: "130-22222-2",
      email: null,
      phone: null,
      partner_version: "v1",
      partner_status: "available",
      available: true,
    },
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb4",
      partner_id: 204,
      active: false,
      revision: 2,
      reference_policy: "unused",
      name: "Agencia Inactiva",
      tax_id: "130-99999-9",
      email: null,
      phone: null,
      partner_version: "v1",
      partner_status: "available",
      available: false,
    },
  ];

  const contactsByAgency = new Map<
    string,
    Array<{
      id: string;
      partner_id: number;
      active: boolean;
      revision: number;
      agency_id: string;
      name: string;
      email: string | null;
      phone: string | null;
      partner_version: string;
      partner_status: "available";
      available: boolean;
    }>
  >([
    [
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
      [
        {
          id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
          partner_id: 501,
          active: true,
          revision: 1,
          agency_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1",
          name: "Ana Sofía León",
          email: "ana.leon@example.invalid",
          phone: "809-555-0501",
          partner_version: "v1",
          partner_status: "available",
          available: true,
        },
      ],
    ],
  ]);

  let nextPartnerId = 1000;
  const completedOps = new Map<string, Record<string, unknown>>();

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

    if (url.pathname === "/api/apollo/v1/parties/agencies" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: agencies, page: 1, has_more: false }),
      });
      return;
    }

    const contactsMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/parties\/agencies\/([^/]+)\/contacts$/,
    );
    if (contactsMatch && request.method() === "GET") {
      const agencyId = contactsMatch[1];
      const q = normalizeKey(url.searchParams.get("q") ?? "");
      const pageNum = Number(url.searchParams.get("page") ?? "1");
      const all = contactsByAgency.get(agencyId) ?? [];
      const filtered = q ? all.filter((item) => normalizeKey(item.name).includes(q)) : all;
      const start = (pageNum - 1) * 25;
      const slice = filtered.slice(start, start + 25);
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: slice,
          page: pageNum,
          has_more: start + 25 < filtered.length,
        }),
      });
      return;
    }

    if (contactsMatch && request.method() === "POST") {
      if (!activeMembership.capabilities.includes("configuration.manage")) {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ error: { code: "access_denied", message: "Sin permiso" } }),
        });
        return;
      }

      const agencyId = contactsMatch[1];
      const agency = agencies.find((item) => item.id === agencyId);
      if (!agency?.active || !agency.available) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ error: { code: "conflict", message: "Agencia no disponible" } }),
        });
        return;
      }

      const body = request.postDataJSON() as {
        operation_id: string;
        active: boolean;
        partner: { name: string; email: string | null; phone: string | null };
      };
      const opKey = `${agencyId}::${body.operation_id}`;
      const previous = completedOps.get(opKey);
      if (previous) {
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: previous }) });
        return;
      }

      const contactName = body.partner.name.trim();
      const recordedOps = contactOperationIds.get(contactName) ?? [];
      recordedOps.push(body.operation_id);
      contactOperationIds.set(contactName, recordedOps);

      if (contactName === "Contacto Ñoño 250" && row250Failures < 2) {
        row250Failures += 1;
        await route.fulfill({
          status: 503,
          headers,
          body: JSON.stringify({
            error: { code: "unavailable", message: "Error temporal en servidor" },
          }),
        });
        return;
      }

      const list = contactsByAgency.get(agencyId) ?? [];
      const existing = list.find((item) => normalizeKey(item.name) === normalizeKey(contactName));
      if (existing) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({
            error: {
              code: "party_duplicate",
              message: "Ya existe un contacto con ese nombre en esta agencia.",
              existing_partner_id: existing.partner_id,
            },
          }),
        });
        return;
      }

      nextPartnerId += 1;
      const created = {
        id: body.operation_id,
        partner_id: nextPartnerId,
        active: body.active,
        revision: 1,
        agency_id: agencyId,
        name: contactName,
        email: body.partner.email,
        phone: body.partner.phone,
        partner_version: "v1",
        partner_status: "available" as const,
        available: true,
      };
      list.push(created);
      contactsByAgency.set(agencyId, list);
      contactCreatesCount += 1;
      const profile = {
        id: created.id,
        partner_id: created.partner_id,
        active: created.active,
        revision: created.revision,
      };
      completedOps.set(opKey, profile);
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: profile }) });
      return;
    }

    const singleContactMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/parties\/agencies\/([^/]+)\/contacts\/([^/]+)$/,
    );
    if (singleContactMatch && request.method() === "GET") {
      const list = contactsByAgency.get(singleContactMatch[1]) ?? [];
      const found = list.find((item) => item.id === singleContactMatch[2]);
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

    await route.fulfill({
      status: 200,
      headers,
      body: JSON.stringify({ data: [], page: 1, has_more: false }),
    });
  });

  return {
    getZoneListRequests: () => zoneListRequests,
    getContactCreatesCount: () => contactCreatesCount,
    getContactOperationIds: (name: string) => contactOperationIds.get(name) ?? [],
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

const SHOTS_DIR = "C:/Users/javie/AppData/Local/ApolloOrchestration/shots/F87";

test("agency contacts import: accents, ambiguous/missing agencies, 500 rows with mid-run failure & retry, axe at 1440 and 360", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const unexpectedConsoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    // Chromium logs browser resource messages for intentional 409 duplicate and 503 retry mocks.
    if (
      text.includes("status of 409 (Conflict)") ||
      text.includes("status of 503 (Service Unavailable)")
    ) {
      return;
    }
    unexpectedConsoleErrors.push(text);
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  const mockState = await installMockImportBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo?tab=agencias");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByText("Agencia Bávaro Turística")).toBeVisible();

  await page.getByRole("button", { name: "Importar contactos" }).click();
  await expect(
    page.getByRole("heading", { name: "Importar contactos desde Excel o CSV" }),
  ).toBeVisible();

  const textarea = page.getByLabel("Pegar celdas de Excel o contenido CSV");
  await textarea.fill(
    [
      "Agencia\tRNC de la agencia\tNombre\tCorreo\tTeléfono",
      "agencia bavaro turistica\t\tCarlos Núñez\tcarlos@example.invalid\t809-555-0111",
      "Agencia Bávaro\t\tLuis Pérez\t\t",
      "Viajes Sol\t\tSofía Méndez\t\t",
      "Viajes Sol\t130-22222-2\tSofía Méndez\tsofia@example.invalid\t",
      "Agencia Inactiva\t\tLaura Díaz\t\t",
      "Agencia Inexistente\t\tPedro Gómez\t\t",
      "Agencia Bávaro Turística\t\tAna Sofía León\t\t",
      "Agencia Bávaro Turística\t\tcarlos nunez\t\t",
    ].join("\n"),
  );

  await expect(page.getByText("Total: 8")).toBeVisible();
  await expect(page.getByText("Listas: 3")).toBeVisible();
  await expect(page.getByText("Repetidas en archivo: 1")).toBeVisible();
  await expect(page.getByText("Con error: 4")).toBeVisible();

  await page.screenshot({
    path: `${SHOTS_DIR}/contacts-import-preview-1440.png`,
    fullPage: true,
  });

  const axePreview1440 = await new AxeBuilder({ page }).analyze();
  expect(axePreview1440.violations).toEqual([]);

  await page.getByRole("button", { name: "Importar válidas (3)" }).click();
  await expect(page.getByText("Creadas: 2")).toBeVisible();
  await expect(page.getByText("Ya existían: 1")).toBeVisible();
  expect(mockState.getContactCreatesCount()).toBe(2);

  // Close and verify the created contact appears in the target agency's ContactsPanel (which has no import button)
  await page.getByRole("button", { name: "Cerrar importación" }).click();
  const bavaroRow = page.getByRole("row", { name: /Agencia Bávaro Turística/ });
  await bavaroRow.getByRole("button", { name: "Contactos" }).click();
  await expect(
    page.getByRole("heading", { name: "Contactos de Agencia Bávaro Turística" }),
  ).toBeVisible();
  await expect(page.getByRole("rowheader", { name: "Carlos Núñez" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Importar contactos" })).toHaveCount(0);
  await page.getByRole("button", { name: "Volver a agencias" }).click();

  // 500-row contacts import with mid-run 503 failure at row 250 + idempotent retry
  await page.getByRole("button", { name: "Importar contactos" }).click();
  const batchLines = ["Agencia\tRNC de la agencia\tNombre\tCorreo\tTeléfono"];
  for (let i = 1; i <= 500; i += 1) {
    if (i % 2 === 0) {
      batchLines.push(`Agencia Bávaro Turística\t\tContacto Ñoño ${i}\tc${i}@example.invalid\t`);
    } else {
      batchLines.push(
        `Viajes Sol\t130-11111-1\tContacto Ñoño ${i}\t\t809-555-${String(i).padStart(4, "0")}`,
      );
    }
  }
  await page.getByLabel("Pegar celdas de Excel o contenido CSV").fill(batchLines.join("\n"));
  await expect(page.getByText("Total: 500")).toBeVisible();
  await expect(page.getByText("Listas: 500")).toBeVisible();

  await page.getByRole("button", { name: "Importar válidas (500)" }).click();
  await expect(page.getByText("Creadas: 499")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Sin confirmar: 1")).toBeVisible();

  // Retry only the failed row 250; verify exact same operation_id is sent and total created = 2 + 500
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByText("Creadas: 500")).toBeVisible();
  expect(mockState.getContactCreatesCount()).toBe(502);
  const row250Ops = mockState.getContactOperationIds("Contacto Ñoño 250");
  expect(row250Ops).toHaveLength(3);
  expect(new Set(row250Ops).size).toBe(1);

  await page
    .getByRole("heading", { name: "Importar contactos desde Excel o CSV" })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `${SHOTS_DIR}/contacts-import-500-retry-1440.png`,
    fullPage: false,
  });

  // Check 360px responsive layout & axe accessibility
  await page.setViewportSize({ width: 360, height: 640 });
  await page
    .getByRole("heading", { name: "Importar contactos desde Excel o CSV" })
    .scrollIntoViewIfNeeded();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  const axe360 = await new AxeBuilder({ page }).analyze();
  expect(axe360.violations).toEqual([]);

  await page.screenshot({
    path: `${SHOTS_DIR}/contacts-import-summary-360.png`,
    fullPage: false,
  });

  // Read-only profile hides Importar contactos
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("banner").getByLabel("Perfil").selectOption(readerMembership.id);
  await expect(page.getByRole("button", { name: "Importar contactos" })).toHaveCount(0);

  expect(unexpectedConsoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
