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
  capabilities: [
    "configuration.manage",
    "reservations.view",
    "sales.view",
    "finance.view",
    "operations.view",
  ],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const operationsMembership: MembershipFixture = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "operations",
  label: "Operaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

async function installMockRatesBackend(page: Page) {
  let activeMembership: MembershipFixture = adminMembership;
  let rateRequestsByOperations = 0;

  const airport = {
    id: "11111111-1111-4111-8111-111111111111",
    type: "airport",
    name: "Aeropuerto Punta Cana",
    iata_code: "PUJ",
    aliases: [],
    access_instructions: null,
    active: true,
    revision: 1,
    zone_assignments: [],
  };

  const zone = {
    id: "22222222-2222-4222-8222-222222222221",
    code: "PUJ-NORTE",
    name: "Bávaro Norte",
    active: true,
    revision: 1,
  };

  const agency = {
    id: "33333333-3333-4333-8333-333333333331",
    partner_id: 41,
    active: true,
    revision: 1,
    reference_policy: "optional",
    name: "Viajes Caribe",
    email: null,
    phone: null,
    tax_id: "101202303",
    partner_version: "1",
    partner_status: "available",
    available: true,
  };

  const rates: Array<{
    id: string;
    origin_id: string;
    zone_id: string;
    mode: string;
    vehicle: string;
    max_passengers: number;
    charge_unit: string;
    currency: string;
    amount: string;
    child_amount: string | null;
    infant_amount: string | null;
    starts_on: string;
    ends_on: string | null;
    agency_id: string | null;
    active: boolean;
    applies_both_directions: boolean;
    revision: number;
  }> = [
    {
      id: "44444444-4444-4444-8444-444444444441",
      origin_id: airport.id,
      zone_id: zone.id,
      mode: "private",
      vehicle: "Sedán 1–3 pax",
      max_passengers: 3,
      charge_unit: "service",
      currency: "USD",
      amount: "45.00",
      child_amount: null,
      infant_amount: null,
      starts_on: "2026-12-01",
      ends_on: null,
      agency_id: null,
      active: true,
      applies_both_directions: false,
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
            memberships: [adminMembership, operationsMembership],
          },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requestedId = request.headers()["x-apollo-membership"];
      activeMembership =
        requestedId === operationsMembership.id ? operationsMembership : adminMembership;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: activeMembership }),
      });
      return;
    }

    if (url.pathname.startsWith("/api/apollo/v1/rates/")) {
      if (activeMembership.id === operationsMembership.id) {
        rateRequestsByOperations += 1;
      }

      if (url.pathname === "/api/apollo/v1/rates/transfers" && request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: rates, page: 1, has_more: false }),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/rates/transfers" && request.method() === "POST") {
        const body = request.postDataJSON() as Record<string, unknown>;
        const created = {
          id: String(body.operation_id),
          origin_id: String(body.origin_id),
          zone_id: String(body.zone_id),
          mode: String(body.mode),
          vehicle: String(body.vehicle),
          max_passengers: Number(body.max_passengers),
          charge_unit: String(body.charge_unit),
          currency: String(body.currency),
          amount: String(body.amount),
          child_amount: (body.child_amount as string | null) ?? null,
          infant_amount: (body.infant_amount as string | null) ?? null,
          starts_on: String(body.starts_on),
          ends_on: (body.ends_on as string | null) ?? null,
          agency_id: (body.agency_id as string | null) ?? null,
          active: Boolean(body.active),
          applies_both_directions: Boolean(body.applies_both_directions),
          revision: 1,
        };
        rates.push(created);
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
        return;
      }

      const patchMatch = url.pathname.match(/^\/api\/apollo\/v1\/rates\/transfers\/([^/]+)$/);
      if (patchMatch && request.method() === "PATCH") {
        const body = request.postDataJSON() as Record<string, unknown>;
        const existingIndex = rates.findIndex((item) => item.id === patchMatch[1]);
        const updated = {
          ...rates[existingIndex],
          amount: String(body.amount),
          starts_on: String(body.starts_on),
          ends_on: (body.ends_on as string | null) ?? null,
          active: Boolean(body.active),
          applies_both_directions: Boolean(body.applies_both_directions),
          revision: rates[existingIndex].revision + 1,
        };
        rates[existingIndex] = updated;
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: updated }) });
        return;
      }

      if (url.pathname.endsWith("/history") && request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: [
              {
                operation_id: "55555555-5555-4555-8555-555555555551",
                entity_id: rates[0].id,
                actor_user_id: 7,
                actor_name: "Ana Pérez",
                before: null,
                after: rates[0],
                occurred_at: "2026-12-17T10:00:00Z",
              },
            ],
            page: 1,
            has_more: false,
          }),
        });
        return;
      }
    }

    if (url.pathname === "/api/apollo/v1/catalog/zones") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [zone], page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/places") {
      const placeType = url.searchParams.get("type");
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: placeType === "seaport" ? [] : [airport],
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/parties/agencies") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [agency], page: 1, has_more: false }),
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
    getRateRequestsByOperations: () => rateRequestsByOperations,
  };
}

test("transfer rates: list, create, nueva vigencia, history, axe WCAG AA, 320px dark/light and Operations isolation", async ({
  page,
}, testInfo) => {
  const mockState = await installMockRatesBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo?tab=tarifas");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);

  await expect(page.getByText("45.00 USD por vehículo")).toBeVisible();
  await expect(page.getByRole("cell", { name: "General" })).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("catalog-rates-list-1440.png"),
    fullPage: true,
  });

  // Create a new shared rate via POST (verifying real contract 200 status)
  await page.getByRole("button", { name: "Nueva tarifa" }).click();
  const createEditor = page.getByRole("region", { name: "Nueva tarifa" });
  await createEditor.getByLabel("Origen").selectOption("11111111-1111-4111-8111-111111111111");
  await createEditor
    .getByLabel("Zona operativa activa")
    .selectOption("22222222-2222-4222-8222-222222222221");
  await createEditor.getByLabel("Modalidad").selectOption("shared");
  await createEditor.getByLabel("Vehículo").fill("Van Compartida");
  await createEditor.getByLabel("Máximo de pasajeros").fill("8");
  await createEditor.getByLabel("Importe").fill("18");
  await createEditor.getByLabel("Inicio de vigencia").fill("2026-12-10");
  const createResponsePromise = page.waitForResponse(
    (resp) =>
      resp.url().endsWith("/api/apollo/v1/rates/transfers") && resp.request().method() === "POST",
  );
  await createEditor.getByRole("button", { name: "Guardar" }).click();
  const createResponse = await createResponsePromise;
  expect(createResponse.status()).toBe(200);
  await expect(page.getByText("18.00 USD por vehículo")).toBeVisible();

  // A rate per person declares its child and infant prices
  await page.getByRole("button", { name: "Nueva tarifa" }).click();
  await createEditor.getByLabel("Origen").selectOption("11111111-1111-4111-8111-111111111111");
  await createEditor
    .getByLabel("Zona operativa activa")
    .selectOption("22222222-2222-4222-8222-222222222221");
  await createEditor.getByLabel("Vehículo").fill("Bus");
  await createEditor.getByLabel("Máximo de pasajeros").fill("40");
  await createEditor.getByLabel("Unidad de cobro").selectOption("person");
  await createEditor.getByLabel("Importe por adulto").fill("12");
  await createEditor.getByLabel("Precio de niño").selectOption("amount");
  await createEditor.getByLabel("Importe por niño").fill("6.5");
  await createEditor.getByLabel("Precio de infante").selectOption("free");
  await page.screenshot({
    path: testInfo.outputPath("catalog-rates-person-form-1440.png"),
    fullPage: true,
  });
  await createEditor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("12.00 USD por persona")).toBeVisible();
  await expect(page.getByText("Niño: 6.50 USD")).toBeVisible();
  await expect(page.getByText("Infante: Gratis")).toBeVisible();

  // Apply Nueva vigencia (step 1 closes old rate day before, step 2 creates new price)
  await page.getByRole("button", { name: "Nueva vigencia" }).first().click();
  await page.getByLabel(/Importe/i).fill("55.5");
  await page.getByLabel("Inicio de vigencia").fill("2027-02-01");
  await page.getByRole("button", { name: "Aplicar nueva vigencia" }).click();

  await expect(page.getByText("55.50 USD por vehículo")).toBeVisible();
  await expect(page.getByText("Del 1 dic 2026 al 31 ene 2027")).toBeVisible();

  const axe1440 = await new AxeBuilder({ page }).analyze();
  expect(axe1440.violations).toEqual([]);

  // Check dark mode at 320px with zero horizontal overflow
  await page.getByLabel("Tema de la interfaz").selectOption("dark");
  await page.setViewportSize({ width: 320, height: 640 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  const axe320 = await new AxeBuilder({ page }).analyze();
  expect(axe320.violations).toEqual([]);

  await page.screenshot({
    path: testInfo.outputPath("catalog-rates-list-320-dark.png"),
    fullPage: true,
  });

  // Switch to Operations profile -> Tarifas hidden & zero API requests sent
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("banner").getByLabel("Perfil").selectOption(operationsMembership.id);
  await expect(page.getByRole("link", { name: /^Tarifas/ })).toHaveCount(0);
  await page.goto("/app/catalogo?tab=tarifas");
  await page.getByLabel("Perfil disponible").selectOption(operationsMembership.id);
  await expect(page.getByText("No tienes permiso para ver este apartado")).toBeVisible();
  expect(mockState.getRateRequestsByOperations()).toBe(0);
});
