import { join } from "node:path";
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
  scope: { operator_id: string; branch_id: string | null; assigned_user_id: number | null };
};

const fullOpsMembership: MembershipFixture = {
  id: "90000000-0000-4000-8000-000000000001",
  profile: "operations",
  label: "Operaciones Punta Cana",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["operations.view", "operations.dispatch", "operations.transition"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const reservationsOnlyMembership: MembershipFixture = {
  id: "90000000-0000-4000-8000-000000000002",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view", "reservations.write"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const SERVICE_1_ID = "aaaa1111-1111-4111-8111-111111111111";
const MISSION_1_ID = "bbbb1111-1111-4111-8111-111111111111";
const SERVICE_2_ID = "aaaa2222-2222-4222-8222-222222222222";
const MISSION_2_ID = "bbbb2222-2222-4222-8222-222222222222";
const SUPPLIER_1_ID = "eeee1111-1111-4111-8111-111111111111";

type MockOpService = {
  id: string;
  mission_id: string;
  revision: number;
  reservation_id: string;
  type: "transfer";
  route_id: string;
  branch_id: string | null;
  code: string;
  kind?: "arrival";
  closed?: boolean;
  closed_cause?: "route_removed" | "reservation_suspended" | "reservation_cancelled" | null;
  holder_name: string;
  adults: number;
  children: number;
  infants: number;
  language: string | null;
  phone: string | null;
  flight: string | null;
  mode: "private" | "shared";
  origin_name: string | null;
  destination_name: string | null;
  scheduled_at: string;
  business_date: string;
  public_notes: string | null;
  internal_notes: string | null;
  planning_status: "unassigned" | "assigned";
  execution_status: "pending" | "in_progress" | "completed";
  route_changed: boolean;
  assignment:
    | null
    | { kind: "own"; driver_name: string; vehicle_label: string }
    | {
        kind: "supplier";
        supplier_id: string;
        supplier_name: string | null;
        driver_name: string | null;
        vehicle_label: string | null;
      };
  stops: {
    id: string;
    position: number;
    stop_type: "pickup" | "dropoff";
    place_name: string | null;
  }[];
  attention: ("unassigned" | "route_changed" | "next_60" | "next_120" | "overdue")[];
  as_of: string;
};

function withdrawnService(
  index: number,
  closed_cause: NonNullable<MockOpService["closed_cause"]>,
): MockOpService {
  return {
    id: `aaaa333${index}-3333-4333-8333-333333333333`,
    mission_id: `bbbb333${index}-3333-4333-8333-333333333333`,
    revision: 3,
    reservation_id: `cccc333${index}-3333-4333-8333-333333333333`,
    type: "transfer",
    route_id: `dddd333${index}-3333-4333-8333-333333333333`,
    branch_id: "puj-01",
    code: `R-030${index}`,
    kind: "arrival",
    closed: true,
    closed_cause,
    holder_name: `Titular retirado ${index}`,
    adults: 2,
    children: 0,
    infants: 0,
    language: "es",
    phone: null,
    flight: null,
    mode: "private",
    origin_name: "Aeropuerto Punta Cana",
    destination_name: "Hotel Sol Bávaro",
    scheduled_at: `2026-12-20T1${index}:00:00Z`,
    business_date: "2026-12-20",
    public_notes: null,
    internal_notes: null,
    planning_status: "assigned",
    execution_status: "pending",
    route_changed: false,
    assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: `Van 0${index}` },
    stops: [
      {
        id: `ffff333${index}-3333-4333-8333-333333333331`,
        position: 1,
        stop_type: "pickup",
        place_name: "Aeropuerto Punta Cana",
      },
      {
        id: `ffff333${index}-3333-4333-8333-333333333332`,
        position: 2,
        stop_type: "dropoff",
        place_name: "Hotel Sol Bávaro",
      },
    ],
    attention: [],
    as_of: "2026-12-21T03:55:00Z",
  };
}

async function installMockOperationsBackend(
  page: Page,
  initialServices?: MockOpService[],
  options?: { failFirstAssignConflict?: boolean },
) {
  let activeMembership = fullOpsMembership;
  let opsRequestsByReservations = 0;
  let csrf = "ops-csrf-1";
  let failNextAssignConflict = options?.failFirstAssignConflict ?? false;

  const services: MockOpService[] = initialServices ?? [
    {
      id: SERVICE_1_ID,
      mission_id: MISSION_1_ID,
      revision: 1,
      reservation_id: "cccc1111-1111-4111-8111-111111111111",
      type: "transfer",
      route_id: "dddd1111-1111-4111-8111-111111111111",
      branch_id: "puj-01",
      code: "R-0101",
      holder_name: "Mateo Santana",
      adults: 2,
      children: 1,
      infants: 0,
      language: "es",
      phone: "+1 809 555 0101",
      flight: "AA 1042",
      mode: "private",
      origin_name: "Aeropuerto Punta Cana",
      destination_name: "Hotel Sol Bávaro",
      scheduled_at: "2026-12-21T03:45:00Z", // 23:45 RD (2026-12-20)
      business_date: "2026-12-20",
      public_notes: "Cartel en puerta 3",
      internal_notes: "Silla infantil confirmada",
      planning_status: "unassigned",
      execution_status: "pending",
      route_changed: false,
      assignment: null,
      stops: [
        {
          id: "ffff1111-1111-4111-8111-111111111111",
          position: 1,
          stop_type: "pickup",
          place_name: "Aeropuerto Punta Cana",
        },
        {
          id: "ffff2222-2222-4222-8222-222222222222",
          position: 2,
          stop_type: "dropoff",
          place_name: "Hotel Sol Bávaro",
        },
      ],
      attention: ["unassigned", "next_60"],
      as_of: "2026-12-21T03:55:00Z", // 23:55 RD
    },
    {
      id: SERVICE_2_ID,
      mission_id: MISSION_2_ID,
      revision: 2,
      reservation_id: "cccc2222-2222-4222-8222-222222222222",
      type: "transfer",
      route_id: "dddd2222-2222-4222-8222-222222222222",
      branch_id: "puj-01",
      code: "R-0102",
      holder_name: "Lucía Domínguez",
      adults: 1,
      children: 0,
      infants: 0,
      language: "en",
      phone: "+1 809 555 0202",
      flight: "DL 812",
      mode: "shared",
      origin_name: "Aeropuerto Punta Cana",
      destination_name: "Resort Playa Macao",
      scheduled_at: "2026-12-20T18:30:00Z", // 14:30 RD
      business_date: "2026-12-20",
      public_notes: null,
      internal_notes: null,
      planning_status: "assigned",
      execution_status: "pending",
      route_changed: true,
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      stops: [
        {
          id: "ffff3333-3333-4333-8333-333333333331",
          position: 1,
          stop_type: "pickup",
          place_name: "Aeropuerto Punta Cana",
        },
        {
          id: "ffff3333-3333-4333-8333-333333333332",
          position: 2,
          stop_type: "dropoff",
          place_name: "Resort Playa Macao",
        },
      ],
      attention: ["route_changed", "next_120", "overdue"],
      as_of: "2026-12-21T03:55:00Z",
    },
  ];

  const eventsByService = new Map<string, unknown[]>([
    [
      SERVICE_1_ID,
      [
        {
          operation_id: "op-evt-init-1",
          mission_id: MISSION_1_ID,
          event_type: "mission_created",
          actor_user_id: 7,
          actor_name: "Despacho RD",
          reason: null,
          before: null,
          after: {
            planning_status: "unassigned",
            execution_status: "pending",
            route_changed: false,
            assignment: null,
            revision: 1,
          },
          occurred_at: "2026-12-20T15:00:00Z",
        },
      ],
    ],
    [
      SERVICE_2_ID,
      [
        {
          operation_id: "op-evt-rc-2",
          mission_id: MISSION_2_ID,
          event_type: "route_changed",
          actor_user_id: 8,
          actor_name: "Clara Gómez",
          reason: "Reserva modificó horario y pasajeros",
          changed_fields: ["scheduled_at", "passengers"],
          before: {
            planning_status: "assigned",
            execution_status: "pending",
            route_changed: false,
            assignment: {
              kind: "own",
              driver_name: "Luis Soto",
              vehicle_label: "Van 04",
              supplier_name: null,
            },
            revision: 1,
          },
          after: {
            planning_status: "assigned",
            execution_status: "pending",
            route_changed: true,
            assignment: {
              kind: "own",
              driver_name: "Luis Soto",
              vehicle_label: "Van 04",
              supplier_name: null,
            },
            revision: 2,
          },
          occurred_at: "2026-12-20T17:15:00Z",
        },
      ],
    ],
  ]);

  const suppliers = [{ id: SUPPLIER_1_ID, name: "Transporte Este" }];
  const memberships = [fullOpsMembership, reservationsOnlyMembership];

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "Content-Type": "application/json; charset=utf-8" };

    if (url.pathname === "/api/apollo/v1/session" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { authenticated: true, csrf_token: csrf } }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { user_id: 7, operator_id: "alcega-rd", memberships } }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requestedId = request.headers()["x-apollo-membership"];
      const match = memberships.find((m) => m.id === requestedId) ?? fullOpsMembership;
      activeMembership = match;
      csrf = `ops-csrf-${match.profile}`;
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: match }) });
      return;
    }

    if (url.pathname.startsWith("/api/apollo/v1/operations")) {
      if (activeMembership.id === reservationsOnlyMembership.id) {
        opsRequestsByReservations += 1;
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ error: { code: "access_denied", message: "Sin acceso." } }),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/operations/services" && request.method() === "GET") {
        const planning = url.searchParams.get("planning_status");
        const execution = url.searchParams.get("execution_status");
        const type = url.searchParams.get("type");
        const mode = url.searchParams.get("mode");
        const closed = url.searchParams.get("closed") === "true";
        const filtered = services.filter((s) => {
          if (Boolean(s.closed) !== closed) return false;
          if (type && s.type !== type) return false;
          if (planning && s.planning_status !== planning) return false;
          if (execution && s.execution_status !== execution) return false;
          if (mode && s.mode !== mode) return false;
          return true;
        });
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: filtered,
            page: 1,
            has_more: false,
            as_of: "2026-12-21T03:55:00Z",
          }),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/operations/suppliers" && request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: suppliers }),
        });
        return;
      }

      const detailMatch = /^\/api\/apollo\/v1\/operations\/services\/([^/]+)$/.exec(url.pathname);
      if (detailMatch && request.method() === "GET") {
        const svc = services.find((s) => s.id === detailMatch[1]);
        await route.fulfill({
          status: svc ? 200 : 404,
          headers,
          body: JSON.stringify(
            svc ? { data: svc } : { error: { code: "not_found", message: "No encontrado" } },
          ),
        });
        return;
      }

      const eventsMatch = /^\/api\/apollo\/v1\/operations\/services\/([^/]+)\/events$/.exec(
        url.pathname,
      );
      if (eventsMatch && request.method() === "GET") {
        const list = eventsByService.get(eventsMatch[1]) ?? [];
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: list, page: 1, has_more: false }),
        });
        return;
      }

      const assignMatch = /^\/api\/apollo\/v1\/operations\/missions\/([^/]+)\/assignment$/.exec(
        url.pathname,
      );
      if (assignMatch && request.method() === "POST") {
        const svc = services.find((s) => s.mission_id === assignMatch[1]);
        if (!svc) {
          await route.fulfill({
            status: 404,
            headers,
            body: JSON.stringify({ error: { code: "not_found", message: "No encontrado" } }),
          });
          return;
        }
        const body = request.postDataJSON() as {
          operation_id: string;
          expected_revision: number;
          assignment:
            | null
            | { kind: "own"; driver_name: string; vehicle_label: string }
            | {
                kind: "supplier";
                supplier_id: string;
                driver_name?: string | null;
                vehicle_label?: string | null;
              };
          reason?: string | null;
        };
        if (failNextAssignConflict) {
          failNextAssignConflict = false;
          svc.revision += 1;
          svc.scheduled_at = "2026-12-21T04:15:00Z";
          svc.adults = 3;
          svc.flight = "AA 2099";
          svc.planning_status = "assigned";
          svc.assignment = {
            kind: "supplier",
            supplier_id: SUPPLIER_1_ID,
            supplier_name: "Transporte Este",
            driver_name: "Ana Díaz",
            vehicle_label: null,
          };
          await route.fulfill({
            status: 409,
            headers,
            body: JSON.stringify({
              error: { code: "conflict", message: "Otro usuario actualizó el servicio." },
            }),
          });
          return;
        }
        svc.revision += 1;
        svc.route_changed = false;
        if (body.assignment === null) {
          svc.planning_status = "unassigned";
          svc.assignment = null;
          svc.attention = ["unassigned"];
        } else if (body.assignment.kind === "own") {
          svc.planning_status = "assigned";
          svc.assignment = {
            kind: "own",
            driver_name: body.assignment.driver_name,
            vehicle_label: body.assignment.vehicle_label,
          };
          svc.attention = ["next_60"];
        } else {
          svc.planning_status = "assigned";
          svc.assignment = {
            kind: "supplier",
            supplier_id: body.assignment.supplier_id,
            supplier_name: "Transporte Este",
            driver_name: body.assignment.driver_name ?? null,
            vehicle_label: body.assignment.vehicle_label ?? null,
          };
          svc.attention = [];
        }
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: svc }) });
        return;
      }

      const reviewMatch = /^\/api\/apollo\/v1\/operations\/missions\/([^/]+)\/route-review$/.exec(
        url.pathname,
      );
      if (reviewMatch && request.method() === "POST") {
        const svc = services.find((s) => s.mission_id === reviewMatch[1]);
        if (svc) {
          svc.revision += 1;
          svc.route_changed = false;
          svc.attention = [];
          await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: svc }) });
          return;
        }
      }

      const transMatch = /^\/api\/apollo\/v1\/operations\/missions\/([^/]+)\/transitions$/.exec(
        url.pathname,
      );
      if (transMatch && request.method() === "POST") {
        const svc = services.find((s) => s.mission_id === transMatch[1]);
        if (svc) {
          const body = request.postDataJSON() as {
            target_status: "pending" | "in_progress" | "completed";
          };
          svc.revision += 1;
          svc.execution_status = body.target_status;
          svc.attention = [];
          await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: svc }) });
          return;
        }
      }
    }

    await route.fulfill({
      status: 404,
      headers,
      body: JSON.stringify({ error: { code: "not_found", message: "No encontrado" } }),
    });
  });

  return {
    getOpsRequestsByReservations: () => opsRequestsByReservations,
  };
}

test("operations board & detail: assign, route review, transitions, corrections, axe WCAG AA, 320px dark/light and role isolation", async ({
  page,
  baseURL,
}, testInfo) => {
  const errors: string[] = [];
  const external: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).origin !== new URL(baseURL ?? "http://127.0.0.1:4173").origin) {
      external.push(req.url());
    }
  });
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const backend = await installMockOperationsBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/operaciones?date=2026-12-20");
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operación de traslados" })).toBeVisible();
  await expect(page.getByText("Mateo Santana")).toBeVisible();
  await expect(page.getByText("23:45")).toBeVisible();
  await expect(page.getByText("Actualizado a las 23:55")).toBeVisible();
  await expect(page.getByText("Con notas")).toBeVisible();
  // Notes content must only be in Detail, not list
  await expect(page.getByText("Silla infantil confirmada")).toHaveCount(0);
  // Hides next_120 when overdue is present on R-0102, and keeps repeated signals out of list columns
  await expect(page.getByText("Atrasado")).toBeVisible();
  await expect(page.getByText("En 120 min")).toHaveCount(0);
  await expect(page.locator("tbody tr").first().getByText("Sin asignar")).toHaveCount(1);
  await expect(page.locator("tbody tr").first().getByText("—")).toBeVisible();
  await expect(page.locator("tbody tr").nth(1).getByText("Cambió la reservación")).toHaveCount(1);
  // Row density: list only exposes Detalle + 1 immediate action per row (R-0101 -> Asignar, R-0102 -> Revisar cambio)
  await expect(page.getByRole("button", { name: "Cambiar asignación" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Iniciar" })).toHaveCount(0);

  await page.screenshot({
    path: testInfo.outputPath("operations-list-1440.png"),
    fullPage: true,
  });

  // Open Assign dialog on R-0101 -> verify full service summary & capture assign screenshot
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Aeropuerto Punta Cana → Hotel Sol Bávaro")).toBeVisible();
  await expect(dialog.getByText("20 dic de 2026 · 23:45")).toBeVisible();
  await expect(dialog.getByText("3 pax (2 ad, 1 ni)")).toBeVisible();
  await expect(dialog.getByText("Privado")).toBeVisible();
  await expect(dialog.getByText("AA 1042")).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("operations-assign-dialog-1440.png"),
    fullPage: true,
  });

  // Assign own fleet to R-0101 cleanly
  await dialog.getByLabel(/Chofer/).fill("Carlos Vega");
  await dialog.getByLabel(/Vehículo/).fill("Bus 12");
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Flota propia · Carlos Vega · Bus 12")).toBeVisible();

  // Review route change on R-0102 then inspect detail & events history
  const reviewButtons = page.getByRole("button", { name: "Revisar cambio" });
  await reviewButtons.first().click();
  await page.getByRole("button", { name: "Mantener asignación" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  // Navigate to Detail of R-0102 -> verifies language display, ordered stops, changed_fields summary, complete & reopen
  const detailLinks = page.getByRole("link", { name: "Detalle" });
  await detailLinks.nth(1).click();
  await expect(page.getByRole("heading", { name: "Operación R-0102" })).toBeVisible();
  await expect(page.getByText("inglés")).toBeVisible();
  await expect(page.getByText("Cambió la hora y los pasajeros")).toBeVisible();
  await expect(page.getByText("Parada 1 · Recogida")).toBeVisible();
  await expect(page.getByText("Parada 2 · Entrega")).toBeVisible();
  // No reservation link because fullOpsMembership has no reservations.view
  await expect(page.getByRole("link", { name: "Ver reservación" })).toHaveCount(0);

  // Start -> Complete -> Reopen with required reason
  await page.getByRole("button", { name: "Iniciar" }).click();
  await expect(page.getByRole("button", { name: "Completar" })).toBeVisible();
  await page.getByRole("button", { name: "Completar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Completar" }).click();
  await expect(page.getByRole("button", { name: "Reabrir" })).toBeVisible();
  await page.getByRole("button", { name: "Reabrir" }).click();
  const reopenDialog = page.getByRole("alertdialog");
  await reopenDialog.getByLabel(/Motivo/).fill("Regresa unidad por equipaje");
  await reopenDialog.getByRole("button", { name: "Reabrir" }).click();
  await expect(reopenDialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Completar" })).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("operations-detail-1440.png"),
    fullPage: true,
  });

  // Axe WCAG AA on Detail (light)
  const axeDetail = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axeDetail.violations).toEqual([]);

  // Back to daily board, test 320px dark theme + overflow + axe WCAG AA
  await page.getByRole("link", { name: "Volver al tablero" }).click();
  await expect(page.getByRole("heading", { name: "Operación de traslados" })).toBeVisible();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const axe320Dark = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe320Dark.violations).toEqual([]);

  await page.screenshot({
    path: testInfo.outputPath("operations-list-320-dark.png"),
    fullPage: true,
  });

  // Switch profile to Reservations (no operations.view) -> denied with zero operations requests
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel("Perfil").selectOption(reservationsOnlyMembership.id);
  await expect(page.getByRole("heading", { name: "Sin permiso para esta sección" })).toBeVisible();
  expect(backend.getOpsRequestsByReservations()).toBe(0);

  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test("operations assign 409 conflict comparison shows server changes, preserves draft and passes axe WCAG AA", async ({
  page,
}, testInfo) => {
  const unexpectedErrors: string[] = [];
  page.on("pageerror", (err) => unexpectedErrors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("status of 409")) {
      unexpectedErrors.push(msg.text());
    }
  });

  await installMockOperationsBackend(page, undefined, { failFirstAssignConflict: true });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/operaciones?date=2026-12-20");
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operación de traslados" })).toBeVisible();

  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel(/Chofer/).fill("Carlos Vega");
  await dialog.getByLabel(/Vehículo/).fill("Bus 12");
  await dialog.getByRole("button", { name: "Guardar" }).click();

  await expect(dialog.getByText("Otra persona cambió este servicio")).toBeVisible();
  await expect(dialog.getByRole("columnheader", { name: "Lo que veías al abrir" })).toBeVisible();
  await expect(dialog.getByRole("columnheader", { name: "Tu borrador actual" })).toHaveCount(0);
  await expect(dialog.getByRole("rowheader", { name: "Fecha y hora (RD)" })).toBeVisible();
  await expect(dialog.getByRole("rowheader", { name: "Pasajeros" })).toBeVisible();
  await expect(dialog.getByRole("rowheader", { name: "Vuelo" })).toBeVisible();
  await expect(dialog.getByRole("rowheader", { name: "Planificación" })).toBeVisible();
  await expect(dialog.getByRole("rowheader", { name: "Asignación" })).toBeVisible();
  await expect(dialog.getByRole("rowheader", { name: "Ruta" })).toHaveCount(0);
  await expect(dialog.getByRole("rowheader", { name: "Modalidad" })).toHaveCount(0);
  await expect(dialog.getByRole("rowheader", { name: "Ejecución" })).toHaveCount(0);
  await expect(dialog.getByRole("rowheader", { name: "Cambió la reservación" })).toHaveCount(0);
  await expect(dialog.getByText("21 dic de 2026 · 00:15")).toBeVisible();
  await expect(dialog.getByText("4 pax (3 ad, 1 ni)")).toBeVisible();
  await expect(dialog.getByText("AA 2099")).toBeVisible();
  await expect(dialog.getByText("Transporte Este · Ana Díaz")).toBeVisible();
  await expect(dialog.getByLabel(/Chofer/)).toHaveValue("Carlos Vega");
  await expect(dialog.getByLabel(/Vehículo/)).toHaveValue("Bus 12");

  const axeConflict = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axeConflict.violations).toEqual([]);

  await page.screenshot({
    path: testInfo.outputPath("operations-conflict-dialog-1440.png"),
    fullPage: true,
  });

  await dialog
    .getByRole("button", { name: "Adoptar revisión actual y conservar lo escrito" })
    .click();
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("Flota propia · Carlos Vega · Bus 12")).toBeVisible();
  expect(unexpectedErrors).toEqual([]);
});

test("withdrawn services stay off the board and show cause and last assignment on demand", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const active = { ...withdrawnService(4, "route_removed"), closed: false, closed_cause: null };
  await installMockOperationsBackend(page, [
    { ...active, holder_name: "Titular activo", code: "R-0400" },
    withdrawnService(1, "route_removed"),
    withdrawnService(2, "reservation_suspended"),
    withdrawnService(3, "reservation_cancelled"),
  ]);
  const snapshot = async (name: string) => {
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      const axe = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(axe.violations).toEqual([]);
      if (process.env.APOLLO_F25B_SHOTS) {
        await page.screenshot({
          path: join(process.env.APOLLO_F25B_SHOTS, `${name}-${width}.png`),
          fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  };

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/operaciones?date=2026-12-20");
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByText("Titular activo")).toBeVisible();
  await expect(page.getByText(/Titular retirado/)).toHaveCount(0);

  await page.getByRole("button", { name: "Ver retirados" }).click();
  await expect(page).toHaveURL(/closed=true/);
  await expect(page.getByText("Titular activo")).toHaveCount(0);
  await expect(page.getByRole("row", { name: /R-0301.*Van 01.*Ruta retirada/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /R-0302.*Van 02.*Reserva suspendida/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /R-0303.*Van 03.*Reserva cancelada/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Asignar|Iniciar|Cambiar/ })).toHaveCount(0);
  await snapshot("operaciones-retirados");

  await page
    .getByRole("row", { name: /R-0302/ })
    .getByRole("link", { name: /Detalle/ })
    .click();
  await expect(page.getByText("Servicio retirado · Reserva suspendida")).toBeVisible();
  await expect(page.getByText("Asignación que tenía")).toBeVisible();
  await expect(page.getByRole("button", { name: /Asignar|Iniciar|Quitar|Cambiar/ })).toHaveCount(0);
  await snapshot("operaciones-retirado-detalle");
  expect(errors).toEqual([]);
});

for (const tz of ["Asia/Tokyo", "America/Los_Angeles"] as const) {
  test(`Santo Domingo midnight crossing stays 23:45 in ${tz} browser timezone`, async ({
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({ timezoneId: tz, baseURL });
    const page = await context.newPage();
    try {
      await installMockOperationsBackend(page);
      await page.goto("/app/operaciones?date=2026-12-20");
      await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
      await expect(page.getByText("23:45")).toBeVisible();
      await expect(page.getByText("Actualizado a las 23:55")).toBeVisible();
    } finally {
      await context.close();
    }
  });
}
