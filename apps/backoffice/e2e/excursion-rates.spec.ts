import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 5,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const morning = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  name: "Mañana",
  departure_time: "08:00",
  active: true,
};
const evening = {
  id: "aaaaaaaa-0000-4000-8000-000000000002",
  name: "Atardecer",
  departure_time: "17:00",
  active: false,
};

function excursion(id: string, name: string, active: boolean, shifts: unknown[]) {
  return {
    id,
    name,
    active,
    shifts,
    description: null,
    duration_minutes: null,
    transport_included: false,
    children_allowed: true,
    infants_allowed: true,
    min_passengers: null,
    max_passengers: null,
    weekdays: [1, 2, 3, 4, 5, 6, 7],
    seasons: [],
    closed_dates: [],
    revision: 1,
  };
}
const saona = excursion("eeeeeeee-0000-4000-8000-000000000001", "Isla Saona en catamarán", true, [
  morning,
  evening,
]);
const buggies = excursion("eeeeeeee-0000-4000-8000-000000000002", "Buggies en Macao", true, [
  { ...morning, id: "aaaaaaaa-0000-4000-8000-000000000003" },
]);
const retired = excursion("eeeeeeee-0000-4000-8000-000000000003", "Ruta retirada", false, [
  { ...morning, id: "aaaaaaaa-0000-4000-8000-000000000004" },
]);

const agency = {
  id: "33333333-3333-4333-8333-333333333331",
  partner_id: 41,
  active: true,
  revision: 1,
  reference_policy: "optional",
  name: "Viajes Caribe",
  email: null,
  phone: null,
  tax_id: null,
  partner_version: "1",
  partner_status: "available",
  available: true,
};

type Rate = Record<string, unknown> & { id: string };

async function installBackend(page: Page) {
  const base = {
    excursion_id: saona.id,
    shift_id: null,
    agency_id: null,
    charge_unit: "person",
    currency: "USD",
    amount: "95.00",
    child_amount: "50.00",
    infant_amount: "0.00",
    max_passengers: null,
    unit_name: null,
    unit_capacity: null,
    starts_on: "2026-12-01",
    ends_on: null,
    active: true,
    revision: 1,
  };
  const rates: Rate[] = [
    { ...base, id: "44444444-4444-4444-8444-444444444441" },
    {
      ...base,
      id: "44444444-4444-4444-8444-444444444442",
      shift_id: evening.id,
      agency_id: agency.id,
      amount: "88.00",
      child_amount: null,
      infant_amount: null,
      ends_on: "2027-05-01",
      active: false,
    },
  ];
  const writes: Record<string, unknown>[] = [];
  const reads: URL[] = [];
  let options: unknown[] = [];

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname.replace("/api/apollo/v1", "");
    const reply = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(body),
      });

    if (path === "/session") {
      return reply({ data: { authenticated: true, csrf_token: "synthetic-csrf-1" } });
    }
    if (path === "/identity") {
      return reply({ data: { user_id: 7, operator_id: "alcega-rd", memberships: [membership] } });
    }
    if (path === "/identity/context") return reply({ data: membership });
    if (path === "/excursions") {
      return reply({ data: [buggies, saona, retired], page: 1, has_more: false });
    }
    if (path === "/parties/agencies") return reply({ data: [agency], page: 1, has_more: false });
    if (path === "/rates/excursions/options") {
      reads.push(url);
      return reply({ data: options });
    }
    if (path === "/rates/excursions" && request.method() === "GET") {
      reads.push(url);
      return reply({ data: rates, page: 1, has_more: false });
    }
    if (path === "/rates/excursions" && request.method() === "POST") {
      const { operation_id, expected_revision: _expected, ...terms } = request.postDataJSON();
      const overlap = rates.find(
        (rate) =>
          rate.active &&
          ["excursion_id", "shift_id", "agency_id", "currency", "charge_unit", "unit_name"].every(
            (field) => rate[field] === terms[field],
          ),
      );
      if (overlap) {
        return reply({ error: { code: "rate_overlap", existing_id: overlap.id } }, 409);
      }
      writes.push(terms);
      const created = { ...terms, id: operation_id, revision: 1 };
      rates.push(created);
      return reply({ data: created });
    }
    const history = path.match(/^\/rates\/excursions\/([^/]+)\/history$/);
    if (history) {
      return reply({
        data: [
          {
            operation_id: "55555555-5555-4555-8555-555555555551",
            entity_id: history[1],
            actor_user_id: 7,
            actor_name: "Ana Pérez",
            before: null,
            after: rates.find((rate) => rate.id === history[1]),
            occurred_at: "2026-12-17T10:00:00Z",
          },
        ],
        page: 1,
        has_more: false,
      });
    }
    const one = path.match(/^\/rates\/excursions\/([^/]+)$/);
    if (one) return reply({ data: rates.find((rate) => rate.id === one[1]) });
    return reply({ data: [], page: 1, has_more: false });
  });

  return {
    writes,
    reads,
    setOptions: (next: unknown[]) => {
      options = next;
    },
  };
}

async function open(page: Page, query = "") {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/catalogo?tab=tarifas-excursion${query}`);
  await expect(page.getByRole("table").getByText("95.00 USD por adulto")).toBeVisible();
}

/** Accessible and without horizontal overflow at both sizes, with a picture of each. */
async function inspect(page: Page, name: string, shot: (file: string) => string) {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: width === 360 ? 740 : 900 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
      .toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: shot(`${name}-${width}.png`), fullPage: true });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("excursion rates: create one per charge unit without leftovers, history and overlap", async ({
  page,
}, testInfo) => {
  const backend = await installBackend(page);
  await open(page);
  const table = page.getByRole("table");
  await expect(table.getByText("Todos los turnos")).toBeVisible();
  await expect(table.getByText("Atardecer · 17:00 (Inactivo)")).toBeVisible();
  await expect(table.getByText("Infante: Gratis")).toBeVisible();
  await expect(table.getByText("Niño: Sin declarar")).toBeVisible();
  await inspect(page, "list", (file) => testInfo.outputPath(file));

  const editor = page.getByRole("region", { name: "Nueva tarifa de excursión" });
  const start = async (product: string) => {
    await page.getByRole("button", { name: "Nueva tarifa" }).click();
    await expect(editor.getByRole("heading", { name: "Nueva tarifa de excursión" })).toBeFocused();
    await editor.getByLabel("Excursión").selectOption(product);
  };
  const save = async () => {
    await editor.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Tarifa registrada correctamente.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Nueva tarifa" })).toBeFocused();
  };

  // Per person, with child and infant prices
  await start(buggies.id);
  await expect(editor.getByRole("option", { name: /Ruta retirada/ })).toHaveCount(0);
  await editor.getByLabel("Turno").selectOption({ label: "Mañana · 08:00" });
  await editor.getByLabel("Importe por adulto").fill("75");
  await editor.getByLabel("Precio de niño").selectOption("amount");
  await editor.getByLabel("Importe por niño").fill("0");
  await editor.getByRole("button", { name: "Guardar" }).click();
  await expect(editor.getByText(/elige «Gratis»/)).toBeVisible();
  await editor.getByLabel("Importe por niño").fill("37.5");
  await expect(editor.getByText(/elige «Gratis»/)).toHaveCount(0);
  await inspect(page, "form-person", (file) => testInfo.outputPath(file));
  await save();

  // Per group: the person prices typed first are not sent
  await start(buggies.id);
  await editor.getByLabel("Importe por adulto").fill("75");
  await editor.getByLabel("Precio de infante").selectOption("free");
  await editor.getByLabel("Unidad de cobro").selectOption("group");
  await expect(editor.getByLabel("Importe por grupo")).toHaveValue("");
  await editor.getByLabel("Importe por grupo").fill("600");
  await editor.getByLabel("Máximo de pasajeros del grupo").fill("12");
  await inspect(page, "form-group", (file) => testInfo.outputPath(file));
  await save();

  // Per unit
  await start(buggies.id);
  await editor.getByLabel("Unidad de cobro").selectOption("unit");
  await editor.getByLabel("Importe por unidad").fill("120");
  await editor.getByLabel("Nombre de la unidad").fill("Buggy doble");
  await editor.getByLabel("Pasajeros por unidad").fill("2");
  await inspect(page, "form-unit", (file) => testInfo.outputPath(file));
  await save();

  const none = {
    child_amount: null,
    infant_amount: null,
    max_passengers: null,
    unit_name: null,
    unit_capacity: null,
  };
  expect(backend.writes).toEqual([
    expect.objectContaining({ ...none, amount: "75.00", child_amount: "37.50" }),
    expect.objectContaining({ ...none, amount: "600.00", max_passengers: 12 }),
    expect.objectContaining({
      ...none,
      amount: "120.00",
      unit_name: "Buggy doble",
      unit_capacity: 2,
    }),
  ]);
  await expect(page.getByText("Buggy doble · 2 pasajeros por unidad")).toBeVisible();

  // An overlap keeps the draft and leads to the existing rate
  await start(saona.id);
  await editor.getByLabel("Importe por adulto").fill("99");
  await editor.getByRole("button", { name: "Guardar" }).click();
  await expect(editor.getByText("Ya existe otra tarifa activa que se solapa")).toBeVisible();
  await expect(editor.getByLabel("Importe por adulto")).toHaveValue("99");
  await inspect(page, "overlap", (file) => testInfo.outputPath(file));
  await editor.getByRole("button", { name: "Abrir tarifa existente" }).click();
  await page.getByRole("button", { name: "Salir y descartar" }).click();
  const existing = page.getByRole("region", { name: /^Editar tarifa: Isla Saona/ });
  await expect(existing.getByLabel("Importe por adulto")).toHaveValue("95.00");
  await existing.getByRole("button", { name: "Cancelar" }).click();

  await page.getByRole("button", { name: "Historial" }).first().click();
  await expect(page.getByText("Precio de niño: 50.00 USD")).toBeVisible();
});

test("excursion rates: filters live in the address", async ({ page }) => {
  const backend = await installBackend(page);
  await open(page, `&excursion_id=${saona.id}&shift_id=${evening.id}&charge_unit=person`);
  expect(Object.fromEntries(backend.reads[0]?.searchParams ?? [])).toEqual({
    excursion_id: saona.id,
    shift_id: evening.id,
    charge_unit: "person",
  });
  const filters = page.locator("form.filter-bar");
  await expect(filters.getByLabel("Turno")).toHaveValue(evening.id);
  await filters.getByLabel("Moneda").selectOption("DOP");
  await expect(page).toHaveURL(/currency=DOP/);
  await filters.getByLabel("Excursión").selectOption(buggies.id);
  await expect(page).not.toHaveURL(/shift_id/);
});

test("excursion rates: the price checker explains totals, pending rules and missing rates", async ({
  page,
}, testInfo) => {
  const backend = await installBackend(page);
  const rate = {
    id: "44444444-4444-4444-8444-444444444441",
    revision: 1,
    shift_id: null,
    charge_unit: "person",
    currency: "USD",
    amount: "95.00",
    child_amount: "50.00",
    infant_amount: "0.00",
    max_passengers: null,
    unit_name: null,
    unit_capacity: null,
  };
  const adults = { concept: "adult", quantity: 2, unit_amount: "95.00", subtotal: "190.00" };
  backend.setOptions([
    {
      ...rate,
      quote: {
        lines: [
          adults,
          { concept: "child", quantity: 1, unit_amount: "50.00", subtotal: "50.00" },
          { concept: "infant", quantity: 1, unit_amount: "0.00", subtotal: "0.00" },
        ],
        total: "240.00",
        total_status: "calculated",
      },
    },
    {
      ...rate,
      id: "44444444-4444-4444-8444-444444444445",
      child_amount: null,
      currency: "EUR",
      quote: {
        lines: [
          adults,
          { concept: "child", quantity: 1, unit_amount: null, subtotal: null },
          { concept: "infant", quantity: 1, unit_amount: "0.00", subtotal: "0.00" },
        ],
        total: null,
        total_status: "rule_pending",
      },
    },
    {
      ...rate,
      id: "44444444-4444-4444-8444-444444444446",
      shift_id: morning.id,
      charge_unit: "unit",
      amount: "1200.00",
      child_amount: null,
      infant_amount: null,
      unit_name: "Lancha",
      unit_capacity: 3,
      quote: {
        lines: [{ concept: "unit", quantity: 2, unit_amount: "1200.00", subtotal: "2400.00" }],
        total: "2400.00",
        total_status: "calculated",
      },
    },
  ]);
  await open(page);
  await page.getByRole("button", { name: "Comprobar precio" }).click();
  const checker = page.getByRole("region", { name: "Comprobador de precio" });
  await expect(checker.getByRole("heading", { name: "Comprobador de precio" })).toBeFocused();
  await checker.getByLabel("Excursión").selectOption(saona.id);
  await checker.getByLabel("Turno").selectOption(morning.id);
  await checker.getByLabel("Fecha del servicio").fill("2026-12-28");
  await checker.getByLabel("Niños").fill("1");
  await checker.getByLabel("Infantes").fill("1");
  await checker.getByRole("button", { name: "Consultar precio" }).click();
  await expect(checker.getByText("Total: 240.00 USD")).toBeVisible();
  await expect(checker.getByText("Total: pendiente de regla")).toBeVisible();
  await expect(checker.getByText("Total: 2400.00 USD")).toBeVisible();
  expect(Object.fromEntries(backend.reads.at(-1)?.searchParams ?? [])).toEqual({
    excursion_id: saona.id,
    shift_id: morning.id,
    date: "2026-12-28",
    adults: "2",
    children: "1",
    infants: "1",
  });
  await inspect(page, "checker", (file) => testInfo.outputPath(file));

  backend.setOptions([]);
  await checker.getByLabel("Adultos").fill("3");
  await expect(checker.getByText("Total: 240.00 USD")).toHaveCount(0);
  await checker.getByRole("button", { name: "Consultar precio" }).click();
  await expect(checker.getByText("No hay una tarifa autorizada para estos datos")).toBeVisible();
  await inspect(page, "checker-empty", (file) => testInfo.outputPath(file));

  await checker.getByRole("button", { name: "Cerrar comprobador" }).click();
  await expect(page.getByRole("button", { name: "Comprobar precio" })).toBeFocused();
});
