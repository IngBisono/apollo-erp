import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import {
  airport,
  boatRate,
  excursion,
  retiredSupplierRate,
  seatRate,
  supplierIds,
  suppliers,
  vanRate,
  zone,
} from "../tests/supplier-rates-fixture";

const profiles = {
  operations: ["operations.view", "operations.dispatch", "operations.costs"],
  finance: ["finance.view", "finance.payable"],
  reservations: ["reservations.view", "reservations.write"],
};

type Rate = Record<string, unknown> & { id: string; revision: number; active: boolean };

const untagged = ({ kind: _kind, ...rate }: Record<string, unknown>) => rate as Rate;

async function installBackend(page: Page, profile: keyof typeof profiles) {
  const membership = {
    id: "22345678-1234-1234-1234-123456789abc",
    profile,
    label: "Perfil de prueba",
    package_version: 1,
    revision: 5,
    additional_package: null,
    capabilities: profiles[profile],
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
  };
  const store: Record<string, Rate[]> = {
    "supplier-transfers": [vanRate, seatRate, retiredSupplierRate].map(untagged),
    "supplier-excursions": [boatRate].map(untagged),
  };
  const calls: string[] = [];
  const writes: Record<string, unknown>[] = [];
  let failNextCreate = false;

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/apollo/v1", "");
    calls.push(`${request.method()} ${path}`);
    const reply = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(body),
      });
    const list = (data: unknown[]) => reply({ data, page: 1, has_more: false });

    if (path === "/session") {
      return reply({ data: { authenticated: true, csrf_token: "synthetic-csrf-1" } });
    }
    if (path === "/identity") {
      return reply({ data: { user_id: 7, operator_id: "alcega-rd", memberships: [membership] } });
    }
    if (path === "/identity/context") return reply({ data: membership });
    if (path === "/parties/suppliers") return list(suppliers);
    if (path === "/catalog/places") {
      return list(url.searchParams.get("type") === "airport" ? [airport] : []);
    }
    if (path === "/catalog/zones") return list([zone]);
    if (path === "/excursions") return list([excursion]);

    const [, resource = "", id, history] =
      path.match(/^\/rates\/(supplier-[a-z]+)(?:\/([^/]+))?(\/history)?$/) ?? [];
    const rates = store[resource];
    if (!rates) return list([]);
    const found = rates.find((rate) => rate.id === id);
    if (history) {
      return list([
        {
          operation_id: "55555555-5555-4555-8555-555555555551",
          entity_id: id,
          actor_user_id: 7,
          actor_name: "Persona de Prueba",
          before: null,
          after: found,
          occurred_at: "2026-12-17T10:00:00Z",
        },
      ]);
    }
    if (request.method() === "GET") {
      if (id) return reply({ data: found });
      const supplier = url.searchParams.get("supplier_id");
      return list(rates.filter((rate) => !supplier || rate.supplier_id === supplier));
    }
    const { operation_id, expected_revision, ...terms } = request.postDataJSON();
    writes.push(terms);
    if (found) {
      if (found.revision !== expected_revision) {
        return reply({ error: { code: "conflict", message: "Changed" } }, 409);
      }
      Object.assign(found, terms, { revision: found.revision + 1 });
      return reply({ data: found });
    }
    if (failNextCreate) {
      failNextCreate = false;
      return reply({ error: { code: "unavailable", message: "Try later" } }, 503);
    }
    const scope = ["supplier_id", "origin_id", "zone_id", "mode", "vehicle", "excursion_id"];
    const overlap = rates.find(
      (rate) =>
        rate.active && !rate.ends_on && scope.every((field) => rate[field] === terms[field]),
    );
    if (overlap) {
      return reply(
        { error: { code: "rate_overlap", message: "Overlap", existing_id: overlap.id } },
        409,
      );
    }
    const created = { ...terms, id: operation_id, revision: 1 };
    rates.push(created);
    return reply({ data: created });
  });

  return {
    calls,
    writes,
    changeElsewhere: (patch: Record<string, unknown>) => {
      const rate = store["supplier-transfers"]?.[0];
      if (rate) Object.assign(rate, patch, { revision: rate.revision + 1 });
    },
    failNextCreate: () => {
      failNextCreate = true;
    },
  };
}

const shots = process.env.APOLLO_SHOTS;

/** Accessible and without horizontal overflow at both sizes, with a picture of each. */
async function inspect(page: Page, name: string, fallback: (file: string) => string) {
  for (const width of [1440, 360]) {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    const file = `tarifas-${name}-${width}.png`;
    await page.screenshot({ path: shots ? `${shots}/${file}` : fallback(file), fullPage: true });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

const list = "/app/catalogo?tab=tarifas-proveedor";

test("operations agrees what a supplier charges, with missing, free and overlapping amounts", async ({
  page,
}, testInfo) => {
  const shot = (file: string) => testInfo.outputPath(file);
  const backend = await installBackend(page, "operations");
  await page.goto(list);
  const table = page.getByRole("table");
  await expect(table.getByText("30.00 USD por vehículo")).toBeVisible();
  await expect(table.getByText("Niño: No acordado")).toBeVisible();
  await expect(table.getByText("Infante: 0.00 DOP (no cobra)")).toBeVisible();
  await expect(table.getByText("Buses Retirados (No disponible)")).toBeVisible();
  await inspect(page, "lista-traslados", shot);

  await page.getByRole("button", { name: "Nueva tarifa de proveedor" }).press("Enter");
  const form = page.getByRole("region", { name: "Nueva tarifa de proveedor para un traslado" });
  await expect(form.getByRole("heading")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(form.getByLabel("Proveedor")).toBeFocused();
  await expect(form.getByLabel("Proveedor").getByRole("option")).toHaveText([
    "Selecciona un proveedor",
    "Transporte Ficticio",
  ]);
  await form.getByLabel("Proveedor").selectOption(supplierIds.transport);
  await form.getByLabel(/^Origen/).selectOption(airport.id);
  await form.getByLabel("Zona operativa").last().selectOption(zone.id);
  await form.getByLabel("Vehículo", { exact: true }).fill("Van");
  await form.getByLabel("Máximo de pasajeros").fill("6");
  await form.getByLabel("Cómo cobra").selectOption("person");
  await form.getByLabel("Cobra por adulto").fill("14");
  await expect(form.getByText(/^No hay importe acordado para niños ni infantes/)).toBeVisible();
  await form.getByLabel("Cobra por niño").fill("0");
  await expect(form.getByText(/^No hay importe acordado para infantes/)).toBeVisible();
  await inspect(page, "formulario", shot);

  // The overlap says with which rate and keeps the draft.
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(
    form.getByText(/^Transporte Ficticio · Aeropuerto de Punta Cana → BAV · Bávaro · Van/),
  ).toBeVisible();
  await expect(form.getByRole("button", { name: "Abrir tarifa existente" })).toBeVisible();
  await inspect(page, "solape", shot);
  await form.getByLabel("Vehículo", { exact: true }).fill("Sedán");
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Tarifa de proveedor guardada.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Nueva tarifa de proveedor" })).toBeFocused();
  expect(backend.writes.at(-1)).toMatchObject({
    amount: "14.00",
    child_amount: "0.00",
    infant_amount: null,
  });
});

test("a correction made by another person is compared before saving", async ({
  page,
}, testInfo) => {
  const backend = await installBackend(page, "operations");
  await page.goto(list);
  await page.getByRole("button", { name: "Editar" }).first().click();
  const form = page.getByRole("region", { name: /^Corregir lo que cobra Transporte Ficticio/ });
  await form.getByLabel("Cobra por vehículo").fill("33");
  backend.changeElsewhere({ amount: "31.00" });
  await form.getByRole("button", { name: "Guardar" }).click();
  const comparison = form.getByRole("table");
  await expect(comparison.getByText("31.00 USD por vehículo")).toBeVisible();
  await expect(comparison.getByText("33.00 USD por vehículo")).toBeVisible();
  await expect(form.getByLabel("Cobra por vehículo")).toHaveValue("33");
  await inspect(page, "conflicto", (file) => testInfo.outputPath(file));
});

test("a new validity survives a failure between its two steps", async ({ page }, testInfo) => {
  const shot = (file: string) => testInfo.outputPath(file);
  const backend = await installBackend(page, "operations");
  await page.goto(`${list}&service=excursion`);
  await expect(page.getByText("55.00 USD por adulto")).toBeVisible();
  await inspect(page, "lista-excursiones", shot);
  await page.getByRole("button", { name: "Nueva vigencia" }).click();
  const panel = page.getByRole("region", { name: /^Nueva vigencia/ });
  await panel.getByLabel("Cobra por adulto (USD)").fill("60");
  await panel.getByLabel("Cobra por infante").fill("0");
  await panel.getByLabel("Primer día del importe nuevo").fill("2027-02-01");
  await inspect(page, "nueva-vigencia", shot);
  backend.failNextCreate();
  await panel.getByRole("button", { name: "Guardar nueva vigencia" }).click();
  await expect(panel.getByText(/^La tarifa anterior ya quedó cerrada/)).toBeVisible();
  await inspect(page, "nueva-vigencia-a-medias", shot);
  await panel.getByRole("button", { name: "Volver a crear la tarifa nueva" }).click();
  await expect(page.getByText(/^Nueva vigencia guardada/)).toBeVisible();
  expect(backend.writes).toHaveLength(3);
  expect(backend.writes[2]).toEqual(backend.writes[1]);
  await page.getByRole("button", { name: "Historial" }).first().click();
  await expect(page.getByText("Cobra por niño: 25.00 USD")).toBeVisible();
  await inspect(page, "historial", shot);
});

test("finance only reads; reservations neither sees nor asks for these amounts", async ({
  page,
}) => {
  const finance = await installBackend(page, "finance");
  await page.goto(list);
  await expect(page.getByText("30.00 USD por vehículo")).toBeVisible();
  await expect(page.getByRole("button", { name: /Nueva|Editar|Desactivar/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Historial" })).toHaveCount(3);
  expect(finance.calls.filter((call) => !call.startsWith("GET"))).toEqual([]);

  await page.unroute("**/api/apollo/v1/**");
  const reservations = await installBackend(page, "reservations");
  await page.goto(list);
  await expect(page.getByText("No tienes permiso para ver este apartado")).toBeVisible();
  await expect(page.getByRole("link", { name: "Tarifas de proveedor" })).toHaveCount(0);
  expect(reservations.calls.filter((call) => call.includes("supplier"))).toEqual([]);
  await expect(page.locator("body")).not.toContainText("30.00");
});
