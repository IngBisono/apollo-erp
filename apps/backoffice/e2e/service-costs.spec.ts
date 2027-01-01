import { expect, type Page, test } from "@playwright/test";
import type { Membership } from "../src/api/identity-response";
import {
  ambiguousCost,
  CostLedger,
  costEntry,
  noRateCost,
  pendingCost,
  suppliedService,
  supplierRow,
  suvOption,
  unresolvedCost,
  vanOption,
} from "../tests/service-costs-fixture";
import { airport, supplierIds, suppliers, zone } from "../tests/supplier-rates-fixture";
import { inspect, start } from "./operations-harness";
import { opsMembership, TODAY } from "./unplanned-fixture";

const costsMembership: Membership = {
  ...opsMembership,
  capabilities: [...opsMembership.capabilities, "operations.costs"],
};
const reservationsMembership: Membership = {
  ...opsMembership,
  profile: "reservations",
  label: "Reservas",
  capabilities: ["reservations.view", "reservations.write"],
};
const WIDTHS = [1440, 360];
const COST_PATHS = /costs|cost-options|supplier-transfers|supplier-excursions/;

function backend(
  ledger: CostLedger,
  { membership = costsMembership, service = suppliedService(), costsFail = false } = {},
) {
  const calls: string[] = [];
  const rows = [
    supplierRow(),
    supplierRow({
      service_id: "aaaa1111-1111-4111-8111-111111111112",
      code: "R-0102",
      cost: { ...unresolvedCost, status: "ambiguous" },
    }),
    supplierRow({
      service_id: "aaaa1111-1111-4111-8111-111111111113",
      type: "excursion",
      code: "R-0103",
      origin_name: null,
      destination_name: null,
      excursion_name: "Isla Saona",
      shift_name: "Mañana",
      supplier_id: supplierIds.boats,
      supplier_name: "Lanchas de Prueba",
      execution_status: "completed",
      cost: {
        ...unresolvedCost,
        status: "none",
        unrated_reason: "Traslado urgente por cambio de vuelo",
      },
    }),
    supplierRow({
      service_id: "aaaa1111-1111-4111-8111-111111111114",
      code: "R-0104",
      cost: { currency: "DOP", amount: "12500.00" },
    }),
  ];
  const state = { ledger, calls, costsFail, loseAnswer: false, created: [] as unknown[] };
  const list = (data: unknown[]) => ({ status: 200, body: { data, page: 1, has_more: false } });
  const refuse = (status: number, code: string) => ({
    status,
    body: { error: { code, message: "Rechazado" } },
  });
  return {
    ...state,
    state,
    handle(method: string, url: URL, body: unknown) {
      const path = url.pathname.replace("/api/apollo/v1", "");
      calls.push(`${method} ${path}${url.search}`);
      if (path === "/session") {
        return { status: 200, body: { data: { authenticated: true, csrf_token: "csrf-1" } } };
      }
      if (path === "/identity") {
        return {
          status: 200,
          body: { data: { user_id: 7, operator_id: "alcega-rd", memberships: [membership] } },
        };
      }
      if (path === "/identity/context") return { status: 200, body: { data: membership } };
      if (path === "/parties/suppliers") return list(suppliers);
      if (path === "/catalog/places") {
        return list(url.searchParams.get("type") === "airport" ? [airport] : []);
      }
      if (path === "/catalog/zones") return list([zone]);
      if (path === "/rates/supplier-transfers") {
        if (method === "GET") return list(state.created);
        const { operation_id, expected_revision: _, ...terms } = body as Record<string, string>;
        const rate = { ...terms, id: operation_id, revision: 1 };
        state.created.push(rate);
        ledger.rates = [{ ...vanOption, rate_id: operation_id, amount: terms.amount }];
        return { status: 201, body: { data: rate } };
      }
      if (path === "/operations/service-costs") {
        const status = url.searchParams.get("status");
        const supplier = url.searchParams.get("supplier_id");
        return list(
          rows.filter(
            (row) =>
              (!supplier || row.supplier_id === supplier) &&
              (!status ||
                (status === "unresolved"
                  ? row.cost.status !== "agreed"
                  : row.cost.status === status)),
          ),
        );
      }
      if (path === `/operations/services/${service.id}`) {
        return { status: 200, body: { data: service } };
      }
      if (path.endsWith("/cost-options")) return { status: 200, body: { data: ledger.options() } };
      if (path.endsWith("/costs")) {
        if (method === "GET") {
          return state.costsFail ? refuse(503, "unavailable") : list(ledger.entries);
        }
        const answer = ledger.choose(body as Parameters<CostLedger["choose"]>[0]);
        if (state.loseAnswer) {
          state.loseAnswer = false;
          return refuse(503, "unavailable");
        }
        return answer.cost
          ? { status: 200, body: { data: answer.cost } }
          : refuse(answer.status, answer.code ?? "conflict");
      }
      return list([]);
    },
  };
}

const detail = `/app/operaciones/${suppliedService().id}`;
const panelOf = (page: Page) => page.getByRole("region", { name: "Costo del proveedor" });

test("several rates fit: the choice needs no typed amount and survives a lost answer", async ({
  page,
}) => {
  const server = backend(new CostLedger([ambiguousCost], [vanOption, suvOption]));
  const errors = await start(page, server, detail);
  const panel = panelOf(page);
  await expect(panel.getByText(/^2 tarifas de este proveedor sirven/)).toBeVisible();
  await inspect(page, "costo-ambiguo", false, WIDTHS);

  await panel.getByRole("button", { name: "Elegir tarifa" }).press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Elegir la tarifa del proveedor" });
  await dialog.getByRole("radio", { name: /SUV/ }).press("Space");
  await inspect(page, "elegir-tarifa", true, WIDTHS);
  server.state.loseAnswer = true;
  await dialog.getByRole("button", { name: "Guardar costo" }).click();
  await expect(dialog.getByText("Resultado incierto en el envío anterior")).toBeVisible();
  await expect(dialog.getByText(/^Volvimos a consultar el costo/)).toBeVisible();
  await expect(dialog.getByText("Costo actual: RD$ 1,500.00")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Guardar costo" })).toHaveCount(0);
  await inspect(page, "costo-respuesta-perdida", true, WIDTHS);
  await dialog.getByRole("button", { name: "Reintentar envío original" }).press("Enter");
  await expect(panel.getByText("Costo guardado: RD$ 1,500.00.")).toBeVisible();
  await expect(panel.getByRole("button", { name: "Cambiar la tarifa" })).toBeFocused();
  expect(server.ledger.writes[1]).toEqual(server.ledger.writes[0]);
  expect(server.ledger.entries).toHaveLength(2);
  await inspect(page, "costo-elegido", false, WIDTHS);
  // The only failure is the lost answer of this test.
  expect(errors.filter((message) => !message.includes("503"))).toEqual([]);
});

test("changing an amount needs a reason and a conflict is reread", async ({ page }) => {
  const server = backend(new CostLedger([costEntry()], [vanOption, suvOption]));
  await start(page, server, detail);
  await panelOf(page).getByRole("button", { name: "Cambiar la tarifa" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("radio", { name: /SUV/ }).check();
  await dialog.getByRole("button", { name: "Guardar costo" }).click();
  await expect(dialog.getByLabel("Motivo del cambio *")).toBeFocused();
  await dialog.getByLabel("Motivo del cambio *").fill("Viajaron en una SUV");
  server.ledger.entries = [costEntry({ revision: 2, amount: "33.00" }), costEntry()];
  await dialog.getByRole("button", { name: "Guardar costo" }).click();
  await expect(dialog.getByText(/otra persona registró un costo antes/)).toBeVisible();
  await expect(dialog.getByText("Costo actual: 33.00 USD")).toBeVisible();
  await expect(dialog.getByLabel("Motivo del cambio *")).toHaveValue("Viajaron en una SUV");
  await inspect(page, "costo-conflicto", true, WIDTHS);
});

test("without a rate, the user creates it and returns to choose it", async ({ page }) => {
  const server = backend(new CostLedger([noRateCost], []));
  await start(page, server, detail);
  await panelOf(page).getByRole("button", { name: "Elegir tarifa" }).click();
  await expect(page.getByText("Ninguna tarifa encaja con este servicio")).toBeVisible();
  await inspect(page, "sin-tarifa", true, WIDTHS);
  await page.getByRole("alertdialog").getByRole("link", { name: "Crear la tarifa" }).click();
  await expect(page.getByText(/^Vienes de un servicio sin costo claro/)).toBeVisible();
  await page.getByRole("button", { name: "Nueva tarifa de proveedor" }).click();
  const form = page.getByRole("region", { name: "Nueva tarifa de proveedor para un traslado" });
  await expect(form.getByLabel("Proveedor")).toHaveValue(supplierIds.transport);
  await expect(form.getByLabel(/^Origen/)).toHaveValue(airport.id);
  await inspect(page, "crear-desde-servicio", false, WIDTHS);
  await form.getByLabel("Zona operativa").last().selectOption(zone.id);
  await form.getByLabel("Vehículo", { exact: true }).fill("Van");
  await form.getByLabel("Máximo de pasajeros").fill("6");
  await form.getByLabel("Cobra por vehículo").fill("28");
  await form.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Tarifa de proveedor guardada.")).toBeVisible();
  await page.getByRole("link", { name: "Volver al servicio" }).click();
  await panelOf(page).getByRole("button", { name: "Elegir tarifa" }).click();
  await page.getByRole("radio", { name: /28\.00/ }).check();
  await page.getByRole("button", { name: "Guardar costo" }).click();
  await expect(panelOf(page).getByText("Costo guardado: 28.00 USD.")).toBeVisible();
});

test("a missing age amount is not a zero", async ({ page }) => {
  await start(page, backend(new CostLedger([pendingCost], [])), detail);
  await expect(
    panelOf(page).getByText(/no dice cuánto cobra el proveedor por niños/),
  ).toBeVisible();
  await expect(panelOf(page).getByText("No acordado").first()).toBeVisible();
  await expect(panelOf(page).getByText("0.00 USD", { exact: true })).toHaveCount(0);
  await inspect(page, "falta-importe", false, WIDTHS);
});

test("the service still works when its cost cannot be read", async ({ page }) => {
  const server = backend(new CostLedger([costEntry()], []), { costsFail: true });
  await start(page, server, detail);
  await expect(page.getByText("No se pudo cargar el costo del proveedor")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("R-0101");
  await expect(page.getByRole("button", { name: "Cambiar asignación" })).toBeEnabled();
  await inspect(page, "costo-falla", false, WIDTHS);
  server.state.costsFail = false;
  await panelOf(page).getByRole("button", { name: "Reintentar" }).click();
  await expect(panelOf(page).getByText("30.00 USD").first()).toBeVisible();
});

test("the list reaches the unresolved costs and refuses a long period", async ({ page }) => {
  const server = backend(new CostLedger([], []));
  await start(page, server, "/app/operaciones");
  await page.getByRole("link", { name: "Costos" }).click();
  const table = page.getByRole("table");
  await expect(table.getByText("RD$ 12,500.00")).toBeVisible();
  await expect(table.getByText("Traslado urgente por cambio de vuelo")).toBeVisible();
  await inspect(page, "costos", false, WIDTHS);
  await page.getByRole("button", { name: "Ver los que falta resolver" }).click();
  await expect(table.getByRole("row")).toHaveCount(3);
  await expect(page).toHaveURL(/status=unresolved/);
  await inspect(page, "costos-por-resolver", false, WIDTHS);
  const asked = server.calls.length;
  await page.getByLabel("Desde").fill("2026-01-01");
  await expect(page.getByText("El periodo puede tener como máximo 92 días.")).toBeVisible();
  await inspect(page, "costos-periodo", false, WIDTHS);
  expect(server.calls.slice(asked).filter((call) => call.includes("service-costs"))).toEqual([]);
  await page.getByLabel("Desde").fill(TODAY);
  await expect(table.getByRole("row")).toHaveCount(3);
});

test("the address replaces an invalid draft on navigation in either direction", async ({
  page,
}) => {
  const server = backend(new CostLedger([], []));
  const errors = await start(page, server, "/app/operaciones/costos?from=2026-11-01&to=2026-11-30");
  const from = page.getByLabel("Desde");
  const to = page.getByLabel("Hasta");
  const table = page.getByRole("table");
  await expect(from).toHaveValue("2026-11-01");
  await from.fill("2026-01-01");
  await expect(table).toBeHidden();
  await page.getByRole("link", { name: "Costos", exact: true }).click();
  await expect(page).toHaveURL(/from=2026-12-01/);
  await expect(from).toHaveValue("2026-12-01");
  await expect(table).toBeVisible();

  await to.fill("2026-11-01");
  await expect(table).toBeHidden();
  await page.goBack();
  await expect(to).toHaveValue("2026-11-30");
  await expect(table).toBeVisible();
  await from.fill("");
  await expect(table).toBeHidden();
  await page.goForward();
  await expect(from).toHaveValue("2026-12-01");
  await expect(table).toBeVisible();
  expect(errors).toEqual([]);
});

test("without the costs permission nothing is shown or asked for", async ({ page }) => {
  const server = backend(new CostLedger([costEntry()], [vanOption]), { membership: opsMembership });
  await start(page, server, detail);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("R-0101");
  await expect(panelOf(page)).toHaveCount(0);
  await page.goto("/app/operaciones");
  await expect(page.getByRole("link", { name: "Choferes" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Costos" })).toHaveCount(0);
  await page.goto("/app/operaciones/costos");
  await expect(page.getByText("No tienes acceso a los costos")).toBeVisible();
  expect(server.calls.filter((call) => COST_PATHS.test(call))).toEqual([]);
});

test("reservations cannot open the costs in any way", async ({ page }) => {
  const server = backend(new CostLedger([costEntry()], [vanOption]), {
    membership: reservationsMembership,
  });
  await start(page, server, "/app/operaciones/costos");
  await expect(page.getByText("No tienes acceso a los costos")).toBeVisible();
  for (const path of [detail, "/app/catalogo?tab=tarifas-proveedor"]) {
    await page.goto(path);
    await expect(page.getByText(/^No tienes (permiso|acceso)/).first()).toBeVisible();
    await expect(page.getByText("30.00 USD")).toHaveCount(0);
  }
  expect(server.calls.filter((call) => COST_PATHS.test(call))).toEqual([]);
});
