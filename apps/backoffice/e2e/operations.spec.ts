import { mkdirSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { dayPage } from "./day-page";
import { inspect } from "./operations-harness";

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

const opsViewOnlyMembership: MembershipFixture = {
  id: "90000000-0000-4000-8000-000000000003",
  profile: "operations",
  label: "Operaciones Solo Lectura",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const SERVICE_1_ID = "aaaa1111-1111-4111-8111-111111111111";
const MISSION_1_ID = "bbbb1111-1111-4111-8111-111111111111";
const SERVICE_2_ID = "aaaa2222-2222-4222-8222-222222222222";
const MISSION_2_ID = "bbbb2222-2222-4222-8222-222222222222";
const SUPPLIER_1_ID = "eeee1111-1111-4111-8111-111111111111";
const DRIVER_CARLOS_ID = "11111111-1111-4111-8111-111111111101";
const VEHICLE_BUS12_ID = "22222222-2222-4222-8222-222222222201";

type MockDriverRecord = {
  id: string;
  name: string;
  phone: string | null;
  languages: string[];
  license_expires_on: string | null;
  active: boolean;
  unavailability: { starts_at: string; ends_at: string; reason: string }[];
  revision: number;
};

type MockVehicleRecord = {
  id: string;
  name: string;
  plate: string | null;
  vehicle_type: string;
  passenger_capacity: number;
  luggage_capacity: number | null;
  active: boolean;
  unavailability: { starts_at: string; ends_at: string; reason: string }[];
  revision: number;
};

type MockOpCommon = {
  id: string;
  mission_id: string;
  origin: "reservation";
  revision: number;
  reservation_id: string;
  branch_id: string | null;
  code: string;
  closed?: boolean;
  closed_cause?: "route_removed" | "reservation_suspended" | "reservation_cancelled" | null;
  holder_name: string;
  adults: number;
  children: number;
  infants: number;
  language: string | null;
  phone: string | null;
  scheduled_at: string;
  business_date: string;
  public_notes: string | null;
  internal_notes: string | null;
  planning_status: "unassigned" | "assigned";
  execution_status: "pending" | "in_progress" | "completed" | "no_show";
  no_show?: null | {
    arrived_at: string;
    wait_ended_at: string;
    wait_minutes: number;
    contact_attempts: {
      channel: "phone" | "whatsapp" | "email" | "agency" | "in_person";
      attempted_at: string;
      result: "no_answer" | "unreachable" | "left_message" | "contacted";
    }[];
    reason: string;
    recorded_at: string;
  };
  route_changed: boolean;
  attention: (
    | "unassigned"
    | "route_changed"
    | "resource_conflict"
    | "next_60"
    | "next_120"
    | "overdue"
  )[];
  as_of: string;
};

type MockTransferService = MockOpCommon & {
  type: "transfer";
  unplanned: null;
  route_id: string;
  kind?: "arrival" | "departure" | "inter_hotel" | "point_to_point";
  lead_name?: string;
  flight: string | null;
  mode: "private" | "shared";
  origin_name: string | null;
  destination_name: string | null;
  assignment:
    | null
    | {
        kind: "own";
        driver_id?: string;
        vehicle_id?: string;
        driver_name: string;
        vehicle_label: string;
      }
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
};

type MockExcursionService = MockOpCommon & {
  type: "excursion";
  excursion_id: string;
  excursion_name: string;
  shift_id: string;
  shift_name: string;
  shift_time: string;
  pickup: {
    lodging_id: string | null;
    lodging_name: string | null;
    time: string | null;
    location: string | null;
    instructions: string | null;
    pending: boolean;
  };
  details: string | null;
  assignment: null | {
    kind: "supplier";
    supplier_id: string;
    supplier_name: string | null;
    driver_name: null;
    vehicle_label: null;
  };
};

type MockOpService = MockTransferService | MockExcursionService;

function withdrawnService(
  index: number,
  closed_cause: NonNullable<MockOpService["closed_cause"]>,
): MockTransferService {
  return {
    id: `aaaa333${index}-3333-4333-8333-333333333333`,
    mission_id: `bbbb333${index}-3333-4333-8333-333333333333`,
    revision: 3,
    reservation_id: `cccc333${index}-3333-4333-8333-333333333333`,
    type: "transfer",
    origin: "reservation",
    unplanned: null,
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
  options?: {
    failFirstAssignConflict?: boolean;
    excursionSuppliersByExcursionId?: Record<string, { id: string; name: string }[]>;
    initialEventsByService?: [string, unknown[]][];
    initialDrivers?: MockDriverRecord[];
    initialDriverHistory?: [string, unknown[]][];
    initialVehicles?: MockVehicleRecord[];
    customResourcesByMission?: Record<
      string,
      {
        overlap_minutes: number;
        drivers: {
          id: string;
          name: string;
          languages: string[];
          eligibility: "eligible" | "reason_required" | "blocked";
          reasons: string[];
          warnings: string[];
        }[];
        vehicles: {
          id: string;
          name: string;
          plate: string | null;
          vehicle_type: string;
          passenger_capacity: number;
          luggage_capacity: number | null;
          eligibility: "eligible" | "reason_required" | "blocked";
          reasons: string[];
          warnings: string[];
        }[];
      }
    >;
  },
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
      origin: "reservation",
      unplanned: null,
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
      origin: "reservation",
      unplanned: null,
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
      // Registered fleet: a typed assignment cannot be kept after a route change.
      assignment: {
        kind: "own",
        driver_id: DRIVER_CARLOS_ID,
        vehicle_id: VEHICLE_BUS12_ID,
        driver_name: "Luis Soto",
        vehicle_label: "Van 04",
      },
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

  const eventsByService = new Map<string, unknown[]>(
    options?.initialEventsByService ?? [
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
            changed_fields: [],
            before: null,
            after: {
              planning_status: "unassigned",
              execution_status: "pending",
              route_changed: false,
              closed: false,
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
              closed: false,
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
              closed: false,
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
    ],
  );

  const suppliers = [{ id: SUPPLIER_1_ID, name: "Transporte Este" }];
  const drivers: MockDriverRecord[] = options?.initialDrivers
    ? [...options.initialDrivers]
    : [
        {
          id: DRIVER_CARLOS_ID,
          name: "Carlos Vega",
          phone: "809-555-0190",
          languages: ["es", "en"],
          license_expires_on: "2028-06-01",
          active: true,
          unavailability: [],
          revision: 1,
        },
      ];
  const vehicles: MockVehicleRecord[] = options?.initialVehicles
    ? [...options.initialVehicles]
    : [
        {
          id: VEHICLE_BUS12_ID,
          name: "Bus 12",
          plate: "I123456",
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: 10,
          active: true,
          unavailability: [],
          revision: 1,
        },
      ];
  const driverHistory = new Map<string, unknown[]>(options?.initialDriverHistory ?? []);
  const vehicleHistory = new Map<string, unknown[]>();
  const memberships = [fullOpsMembership, opsViewOnlyMembership, reservationsOnlyMembership];
  const canDispatch = () => activeMembership.capabilities.includes("operations.dispatch");
  const redactDriver = (driver: MockDriverRecord) => {
    if (canDispatch()) return driver;
    const { phone: _phone, unavailability, ...rest } = driver;
    return {
      ...rest,
      unavailability: unavailability.map(({ starts_at, ends_at }) => ({ starts_at, ends_at })),
    };
  };
  const redactDriverChange = (rawChange: unknown) => {
    if (canDispatch()) return rawChange;
    const change = rawChange as {
      operation_id: string;
      entity_id: string;
      actor_user_id: number | null;
      actor_name: string | null;
      before: MockDriverRecord | null;
      after: MockDriverRecord;
      occurred_at: string;
    };
    const restricted: ("phone" | "unavailability_reason")[] = [];
    if (change.before && (change.before.phone ?? null) !== (change.after.phone ?? null)) {
      restricted.push("phone");
    }
    if (change.before) {
      const stripReason = (list: MockDriverRecord["unavailability"]) =>
        list.map(({ starts_at, ends_at }) => `${starts_at}|${ends_at}`).join(";");
      const fullReason = (list: MockDriverRecord["unavailability"]) =>
        list.map(({ starts_at, ends_at, reason }) => `${starts_at}|${ends_at}|${reason}`).join(";");
      if (
        stripReason(change.before.unavailability) === stripReason(change.after.unavailability) &&
        fullReason(change.before.unavailability) !== fullReason(change.after.unavailability)
      ) {
        restricted.push("unavailability_reason");
      }
    }
    return {
      ...change,
      before: change.before ? redactDriver(change.before) : null,
      after: redactDriver(change.after),
      ...(restricted.length > 0 ? { restricted_changes: restricted } : {}),
    };
  };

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
          if (mode && (s.type !== "transfer" || s.mode !== mode)) return false;
          return true;
        });
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify(
            dayPage(
              services.filter((s) => Boolean(s.closed) === closed),
              filtered,
              url.searchParams,
              "2026-12-21T03:55:00Z",
            ),
          ),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/operations/suppliers" && request.method() === "GET") {
        const serviceKind = url.searchParams.get("service");
        const excursionId = url.searchParams.get("excursion_id");
        const list =
          serviceKind === "excursion" && excursionId
            ? (options?.excursionSuppliersByExcursionId?.[excursionId] ?? suppliers)
            : suppliers;
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: list }),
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

      if (url.pathname === "/api/apollo/v1/operations/drivers" && request.method() === "GET") {
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const activeParam = url.searchParams.get("active");
        const filtered = drivers.filter((d) => {
          if (q && !d.name.toLowerCase().includes(q)) return false;
          if (activeParam === "true" && !d.active) return false;
          if (activeParam === "false" && d.active) return false;
          return true;
        });
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: filtered.map(redactDriver), page: 1, has_more: false }),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/operations/drivers" && request.method() === "POST") {
        const body = request.postDataJSON() as MockDriverRecord & { operation_id: string };
        const created: MockDriverRecord = {
          id: body.operation_id,
          name: body.name,
          phone: body.phone,
          languages: body.languages,
          license_expires_on: body.license_expires_on,
          active: body.active,
          unavailability: body.unavailability,
          revision: 1,
        };
        drivers.push(created);
        driverHistory.set(created.id, [
          {
            operation_id: body.operation_id,
            entity_id: created.id,
            actor_user_id: 7,
            actor_name: "Despacho RD",
            before: null,
            after: created,
            occurred_at: "2026-12-20T14:00:00Z",
          },
        ]);
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
        return;
      }

      const driverHistoryMatch = /^\/api\/apollo\/v1\/operations\/drivers\/([^/]+)\/history$/.exec(
        url.pathname,
      );
      if (driverHistoryMatch && request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: (driverHistory.get(driverHistoryMatch[1]) ?? []).map(redactDriverChange),
            page: 1,
            has_more: false,
          }),
        });
        return;
      }

      const driverMatch = /^\/api\/apollo\/v1\/operations\/drivers\/([^/]+)$/.exec(url.pathname);
      if (driverMatch && request.method() === "GET") {
        const found = drivers.find((d) => d.id === driverMatch[1]);
        await route.fulfill({
          status: found ? 200 : 404,
          headers,
          body: JSON.stringify(
            found ? { data: redactDriver(found) } : { error: { code: "not_found" } },
          ),
        });
        return;
      }
      if (driverMatch && request.method() === "PATCH") {
        const idx = drivers.findIndex((d) => d.id === driverMatch[1]);
        if (idx >= 0) {
          const body = request.postDataJSON() as MockDriverRecord & {
            operation_id: string;
            expected_revision: number;
          };
          const prev = { ...drivers[idx] };
          const updated: MockDriverRecord = {
            ...prev,
            name: body.name,
            phone: body.phone,
            languages: body.languages,
            license_expires_on: body.license_expires_on,
            active: body.active,
            unavailability: body.unavailability,
            revision: prev.revision + 1,
          };
          drivers[idx] = updated;
          driverHistory.set(updated.id, [
            {
              operation_id: body.operation_id,
              entity_id: updated.id,
              actor_user_id: 7,
              actor_name: "Despacho RD",
              before: prev,
              after: updated,
              occurred_at: "2026-12-20T14:10:00Z",
            },
            ...(driverHistory.get(updated.id) ?? []),
          ]);
          await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: updated }) });
          return;
        }
      }

      if (url.pathname === "/api/apollo/v1/operations/vehicles" && request.method() === "GET") {
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const activeParam = url.searchParams.get("active");
        const filtered = vehicles.filter((v) => {
          if (
            q &&
            !v.name.toLowerCase().includes(q) &&
            !(v.plate ?? "").toLowerCase().includes(q)
          ) {
            return false;
          }
          if (activeParam === "true" && !v.active) return false;
          if (activeParam === "false" && v.active) return false;
          return true;
        });
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/operations/vehicles" && request.method() === "POST") {
        const body = request.postDataJSON() as MockVehicleRecord & { operation_id: string };
        const created: MockVehicleRecord = {
          id: body.operation_id,
          name: body.name,
          plate: body.plate,
          vehicle_type: body.vehicle_type,
          passenger_capacity: body.passenger_capacity,
          luggage_capacity: body.luggage_capacity,
          active: body.active,
          unavailability: body.unavailability,
          revision: 1,
        };
        vehicles.push(created);
        vehicleHistory.set(created.id, [
          {
            operation_id: body.operation_id,
            entity_id: created.id,
            actor_user_id: 7,
            actor_name: "Despacho RD",
            before: null,
            after: created,
            occurred_at: "2026-12-20T14:00:00Z",
          },
        ]);
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
        return;
      }

      const vehicleHistoryMatch =
        /^\/api\/apollo\/v1\/operations\/vehicles\/([^/]+)\/history$/.exec(url.pathname);
      if (vehicleHistoryMatch && request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: vehicleHistory.get(vehicleHistoryMatch[1]) ?? [],
            page: 1,
            has_more: false,
          }),
        });
        return;
      }

      const vehicleMatch = /^\/api\/apollo\/v1\/operations\/vehicles\/([^/]+)$/.exec(url.pathname);
      if (vehicleMatch && request.method() === "GET") {
        const found = vehicles.find((v) => v.id === vehicleMatch[1]);
        await route.fulfill({
          status: found ? 200 : 404,
          headers,
          body: JSON.stringify(found ? { data: found } : { error: { code: "not_found" } }),
        });
        return;
      }
      if (vehicleMatch && request.method() === "PATCH") {
        const idx = vehicles.findIndex((v) => v.id === vehicleMatch[1]);
        if (idx >= 0) {
          const body = request.postDataJSON() as MockVehicleRecord & {
            operation_id: string;
            expected_revision: number;
          };
          const prev = { ...vehicles[idx] };
          const updated: MockVehicleRecord = {
            ...prev,
            name: body.name,
            plate: body.plate,
            vehicle_type: body.vehicle_type,
            passenger_capacity: body.passenger_capacity,
            luggage_capacity: body.luggage_capacity,
            active: body.active,
            unavailability: body.unavailability,
            revision: prev.revision + 1,
          };
          vehicles[idx] = updated;
          vehicleHistory.set(updated.id, [
            {
              operation_id: body.operation_id,
              entity_id: updated.id,
              actor_user_id: 7,
              actor_name: "Despacho RD",
              before: prev,
              after: updated,
              occurred_at: "2026-12-20T14:10:00Z",
            },
            ...(vehicleHistory.get(updated.id) ?? []),
          ]);
          await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: updated }) });
          return;
        }
      }

      const resourcesMatch = /^\/api\/apollo\/v1\/operations\/missions\/([^/]+)\/resources$/.exec(
        url.pathname,
      );
      if (resourcesMatch && request.method() === "GET") {
        const svc = services.find((s) => s.mission_id === resourcesMatch[1]);
        const passengers = svc ? svc.adults + svc.children + svc.infants : 2;
        const custom = options?.customResourcesByMission?.[resourcesMatch[1]];
        if (custom) {
          await route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({
              data: {
                mission_id: resourcesMatch[1],
                revision: svc?.revision ?? 1,
                scheduled_at: svc?.scheduled_at ?? "2026-12-20T14:00:00-04:00",
                passengers,
                ...custom,
              },
            }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: {
              mission_id: resourcesMatch[1],
              revision: svc?.revision ?? 1,
              scheduled_at: svc?.scheduled_at ?? "2026-12-20T14:00:00-04:00",
              passengers,
              overlap_minutes: 60,
              drivers: drivers.map((d) => ({
                id: d.id,
                name: d.name,
                languages: d.languages,
                eligibility: d.active ? "eligible" : "blocked",
                reasons: d.active ? [] : ["resource_inactive"],
                warnings: d.license_expires_on ? [] : ["license_missing"],
              })),
              vehicles: vehicles.map((v) => {
                const blockedReasons: string[] = [];
                if (!v.active) blockedReasons.push("resource_inactive");
                if (passengers > v.passenger_capacity) blockedReasons.push("capacity_exceeded");
                return {
                  id: v.id,
                  name: v.name,
                  plate: v.plate,
                  vehicle_type: v.vehicle_type,
                  passenger_capacity: v.passenger_capacity,
                  luggage_capacity: v.luggage_capacity,
                  eligibility: blockedReasons.length > 0 ? "blocked" : "eligible",
                  reasons: blockedReasons,
                  warnings: [],
                };
              }),
            },
          }),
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
            | {
                kind: "own";
                driver_id?: string;
                vehicle_id?: string;
                driver_name?: string;
                vehicle_label?: string;
              }
            | {
                kind: "supplier";
                supplier_id: string;
                driver_name?: string | null;
                vehicle_label?: string | null;
              };
          accept_overlap?: boolean;
          reason?: string | null;
        };
        if (failNextAssignConflict && svc.type === "transfer") {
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
        if (svc.type === "excursion" && body.assignment?.kind === "own") {
          await route.fulfill({
            status: 422,
            headers,
            body: JSON.stringify({
              error: { code: "validation_failed", message: "Solo proveedor." },
            }),
          });
          return;
        }
        const beforeState = {
          planning_status: svc.planning_status,
          execution_status: svc.execution_status,
          route_changed: svc.route_changed,
          closed: Boolean(svc.closed),
          assignment: svc.assignment,
          revision: svc.revision,
        };
        svc.revision += 1;
        svc.route_changed = false;
        if (body.assignment === null) {
          svc.planning_status = "unassigned";
          svc.assignment = null;
          svc.attention = ["unassigned"];
        } else if (body.assignment.kind === "own") {
          const ownAssignment = body.assignment;
          if (svc.type === "transfer") {
            const matchedDriver = ownAssignment.driver_id
              ? (drivers.find((d) => d.id === ownAssignment.driver_id) ??
                options?.customResourcesByMission?.[svc.mission_id]?.drivers.find(
                  (d) => d.id === ownAssignment.driver_id,
                ))
              : null;
            const matchedVehicle = ownAssignment.vehicle_id
              ? (vehicles.find((v) => v.id === ownAssignment.vehicle_id) ??
                options?.customResourcesByMission?.[svc.mission_id]?.vehicles.find(
                  (v) => v.id === ownAssignment.vehicle_id,
                ))
              : null;
            svc.planning_status = "assigned";
            svc.assignment = {
              kind: "own",
              ...(ownAssignment.driver_id ? { driver_id: ownAssignment.driver_id } : {}),
              ...(ownAssignment.vehicle_id ? { vehicle_id: ownAssignment.vehicle_id } : {}),
              driver_name: matchedDriver?.name ?? ownAssignment.driver_name ?? "Carlos Vega",
              vehicle_label: matchedVehicle?.name ?? ownAssignment.vehicle_label ?? "Bus 12",
            } as MockTransferService["assignment"];
            svc.attention = ["next_60"];
          }
        } else {
          const supplierAssignment = body.assignment;
          const allSuppliers = [
            ...suppliers,
            ...Object.values(options?.excursionSuppliersByExcursionId ?? {}).flat(),
          ];
          const matchedSupplier = allSuppliers.find(
            (item) => item.id === supplierAssignment.supplier_id,
          );
          svc.planning_status = "assigned";
          if (svc.type === "excursion") {
            svc.assignment = {
              kind: "supplier",
              supplier_id: supplierAssignment.supplier_id,
              supplier_name: matchedSupplier?.name ?? "Transporte Este",
              driver_name: null,
              vehicle_label: null,
            };
          } else {
            svc.assignment = {
              kind: "supplier",
              supplier_id: supplierAssignment.supplier_id,
              supplier_name: matchedSupplier?.name ?? "Transporte Este",
              driver_name: supplierAssignment.driver_name ?? null,
              vehicle_label: supplierAssignment.vehicle_label ?? null,
            };
          }
          svc.attention = [];
        }
        const prevEvts = eventsByService.get(svc.id) ?? [];
        eventsByService.set(svc.id, [
          {
            operation_id: body.operation_id,
            mission_id: svc.mission_id,
            event_type: body.assignment === null ? "unassigned" : "assigned",
            actor_user_id: 7,
            actor_name: "Despacho RD",
            reason: body.reason ?? null,
            changed_fields: [],
            before: beforeState,
            after: {
              planning_status: svc.planning_status,
              execution_status: svc.execution_status,
              route_changed: svc.route_changed,
              closed: Boolean(svc.closed),
              ...(body.accept_overlap ? { overlap_accepted: true } : {}),
              assignment: svc.assignment,
              revision: svc.revision,
            },
            occurred_at: "2026-12-20T16:10:00Z",
          },
          ...prevEvts,
        ]);
        await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: svc }) });
        return;
      }

      const reviewMatch = /^\/api\/apollo\/v1\/operations\/missions\/([^/]+)\/route-review$/.exec(
        url.pathname,
      );
      if (reviewMatch && request.method() === "POST") {
        const svc = services.find((s) => s.mission_id === reviewMatch[1]);
        if (svc) {
          const body = request.postDataJSON() as { operation_id: string; reason?: string | null };
          const beforeState = {
            planning_status: svc.planning_status,
            execution_status: svc.execution_status,
            route_changed: svc.route_changed,
            closed: Boolean(svc.closed),
            assignment: svc.assignment,
            revision: svc.revision,
          };
          svc.revision += 1;
          svc.route_changed = false;
          svc.attention = [];
          const prevEvts = eventsByService.get(svc.id) ?? [];
          eventsByService.set(svc.id, [
            {
              operation_id: body.operation_id,
              mission_id: svc.mission_id,
              event_type: "route_reviewed",
              actor_user_id: 7,
              actor_name: "Despacho RD",
              reason: body.reason ?? null,
              changed_fields: [],
              before: beforeState,
              after: {
                planning_status: svc.planning_status,
                execution_status: svc.execution_status,
                route_changed: false,
                closed: Boolean(svc.closed),
                assignment: svc.assignment,
                revision: svc.revision,
              },
              occurred_at: "2026-12-20T16:15:00Z",
            },
            ...prevEvts,
          ]);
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
            operation_id: string;
            target_status: "pending" | "in_progress" | "completed";
            reason?: string | null;
          };
          const beforeState = {
            planning_status: svc.planning_status,
            execution_status: svc.execution_status,
            route_changed: svc.route_changed,
            closed: Boolean(svc.closed),
            assignment: svc.assignment,
            revision: svc.revision,
          };
          svc.revision += 1;
          svc.execution_status = body.target_status;
          svc.no_show = null;
          svc.attention = [];
          const prevEvts = eventsByService.get(svc.id) ?? [];
          eventsByService.set(svc.id, [
            {
              operation_id: body.operation_id,
              mission_id: svc.mission_id,
              event_type: "execution_transition",
              actor_user_id: 7,
              actor_name: "Despacho RD",
              reason: body.reason ?? null,
              changed_fields: [],
              evidence: null,
              before: beforeState,
              after: {
                planning_status: svc.planning_status,
                execution_status: svc.execution_status,
                route_changed: svc.route_changed,
                closed: Boolean(svc.closed),
                assignment: svc.assignment,
                revision: svc.revision,
              },
              occurred_at: "2026-12-20T16:20:00Z",
            },
            ...prevEvts,
          ]);
          await route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({ data: { no_show: null, ...svc } }),
          });
          return;
        }
      }

      const noShowMatch = /^\/api\/apollo\/v1\/operations\/missions\/([^/]+)\/no-show$/.exec(
        url.pathname,
      );
      if (noShowMatch && request.method() === "POST") {
        const svc = services.find((s) => s.mission_id === noShowMatch[1]);
        if (svc) {
          const body = request.postDataJSON() as {
            operation_id: string;
            expected_revision: number;
            arrived_at: string;
            wait_ended_at: string;
            contact_attempts: {
              channel: "phone" | "whatsapp" | "email" | "agency" | "in_person";
              attempted_at: string;
              result: "no_answer" | "unreachable" | "left_message" | "contacted";
            }[];
            reason: string;
          };
          const waitMinutes = Math.max(
            0,
            Math.floor((Date.parse(body.wait_ended_at) - Date.parse(body.arrived_at)) / 60_000),
          );
          const evidence = {
            arrived_at: body.arrived_at,
            wait_ended_at: body.wait_ended_at,
            wait_minutes: waitMinutes,
            contact_attempts: body.contact_attempts,
            reason: body.reason,
            recorded_at: "2026-12-20T14:15:00-04:00",
          };
          const beforeState = {
            planning_status: svc.planning_status,
            execution_status: svc.execution_status,
            route_changed: svc.route_changed,
            closed: Boolean(svc.closed),
            assignment: svc.assignment,
            revision: svc.revision,
          };
          svc.revision += 1;
          svc.execution_status = "no_show";
          svc.no_show = evidence;
          svc.attention = [];
          const prevEvts = eventsByService.get(svc.id) ?? [];
          eventsByService.set(svc.id, [
            {
              operation_id: body.operation_id,
              mission_id: svc.mission_id,
              event_type: "no_show_recorded",
              actor_user_id: 7,
              actor_name: "Despacho RD",
              reason: body.reason,
              changed_fields: [],
              evidence,
              before: beforeState,
              after: {
                planning_status: svc.planning_status,
                execution_status: "no_show",
                route_changed: svc.route_changed,
                closed: Boolean(svc.closed),
                assignment: svc.assignment,
                revision: svc.revision,
              },
              occurred_at: "2026-12-20T18:15:00Z",
            },
            ...prevEvts,
          ]);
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
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();
  await expect(page.getByText("Mateo Santana")).toBeVisible();
  await expect(page.getByText("23:45")).toBeVisible();
  await expect(page.getByText("Actualizado a las 23:55")).toBeVisible();
  await expect(page.getByText("Con notas")).toBeVisible();
  // Notes content must only be in Detail, not list
  await expect(page.getByText("Silla infantil confirmada")).toHaveCount(0);
  // Hides next_120 when overdue is present on R-0102, and keeps repeated signals out of list columns
  await expect(page.locator("tbody").getByText("Atrasado")).toBeVisible();
  await expect(page.locator("tbody").getByText("Entre 60 y 120 min")).toHaveCount(0);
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
  await dialog.getByRole("radio", { name: /Carlos Vega/ }).click();
  await dialog.getByRole("radio", { name: /Bus 12/ }).click();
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
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();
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
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();

  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /Carlos Vega/ }).click();
  await dialog.getByRole("radio", { name: /Bus 12/ }).click();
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
  await expect(dialog.getByRole("radio", { name: /Carlos Vega/ })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: /Bus 12/ })).toBeChecked();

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

function createExcursionFixtureData() {
  const EXC_1_ID = "e1111111-1111-4111-8111-111111111111";
  const EXC_2_ID = "e2222222-2222-4222-8222-222222222222";
  const EXC_SVC_1_ID = "a4441111-1111-4111-8111-111111111111";
  const EXC_MIS_1_ID = "b4441111-1111-4111-8111-111111111111";
  const EXC_SVC_2_ID = "a4442222-2222-4222-8222-222222222222";
  const EXC_MIS_2_ID = "b4442222-2222-4222-8222-222222222222";
  const EXC_SVC_3_ID = "a4443333-3333-4333-8333-333333333333";
  const EXC_MIS_3_ID = "b4443333-3333-4333-8333-333333333333";
  const EXC_SVC_W_ID = "a4444444-4444-4444-8444-444444444444";
  const EXC_MIS_W_ID = "b4444444-4444-4444-8444-444444444444";
  const EXC_SUP_A = "f1111111-1111-4111-8111-111111111111";
  const EXC_SUP_B = "f2222222-2222-4222-8222-222222222222";

  const transferService: MockTransferService = {
    id: SERVICE_1_ID,
    mission_id: MISSION_1_ID,
    revision: 1,
    reservation_id: "cccc1111-1111-4111-8111-111111111111",
    type: "transfer",
    origin: "reservation",
    unplanned: null,
    route_id: "dddd1111-1111-4111-8111-111111111111",
    branch_id: "puj-01",
    code: "R-0101",
    kind: "arrival",
    lead_name: "Mateo Santana",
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
    scheduled_at: "2026-12-20T10:30:00-04:00",
    business_date: "2026-12-20",
    public_notes: "Cartel en puerta 3",
    internal_notes: null,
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
    attention: ["unassigned"],
    as_of: "2026-12-20T07:00:00-04:00",
  };

  const excursionMain: MockExcursionService = {
    id: EXC_SVC_1_ID,
    mission_id: EXC_MIS_1_ID,
    revision: 1,
    reservation_id: "cccc4444-1111-4111-8111-111111111111",
    type: "excursion",
    origin: "reservation",
    branch_id: "puj-01",
    code: "R-EX-101",
    holder_name: "Sofía Rey",
    adults: 2,
    children: 1,
    infants: 0,
    language: "en",
    phone: "+1 809 555 0244",
    excursion_id: EXC_1_ID,
    excursion_name: "Isla Saona Catamarán",
    shift_id: "s1111111-1111-4111-8111-111111111111",
    shift_name: "Mañana",
    shift_time: "08:00",
    pickup: {
      lodging_id: "l1111111-1111-4111-8111-111111111111",
      lodging_name: "Hotel Sol Bávaro",
      time: "07:20",
      location: "Lobby principal",
      instructions: "Presentar voucher 10 min antes",
      pending: false,
    },
    details: "Familia con cochecito plegable",
    scheduled_at: "2026-12-20T07:20:00-04:00",
    business_date: "2026-12-20",
    public_notes: "Llevar toalla y bloqueador",
    internal_notes: "CONFIDENCIAL: confirmar lancha rápida",
    planning_status: "unassigned",
    execution_status: "pending",
    route_changed: false,
    assignment: null,
    attention: ["unassigned", "next_60"],
    as_of: "2026-12-20T07:00:00-04:00",
  };

  const excursionEmptySuppliers: MockExcursionService = {
    ...excursionMain,
    id: EXC_SVC_2_ID,
    mission_id: EXC_MIS_2_ID,
    reservation_id: "cccc4444-2222-4222-8222-222222222222",
    code: "R-EX-102",
    holder_name: "Carlos Navarro",
    excursion_id: EXC_2_ID,
    excursion_name: "Buggy Macao Aventura",
    shift_name: "Tarde",
    shift_time: "13:30",
    pickup: {
      lodging_id: null,
      lodging_name: null,
      time: null,
      location: null,
      instructions: null,
      pending: true,
    },
    details: null,
    public_notes: null,
    internal_notes: null,
    scheduled_at: "2026-12-20T13:30:00-04:00",
    attention: ["unassigned"],
  };

  const excursionRouteChanged: MockExcursionService = {
    ...excursionMain,
    id: EXC_SVC_3_ID,
    mission_id: EXC_MIS_3_ID,
    revision: 3,
    reservation_id: "cccc4444-3333-4333-8333-333333333333",
    code: "R-EX-103",
    holder_name: "Elena Morales",
    scheduled_at: "2026-12-20T08:15:00-04:00",
    planning_status: "assigned",
    route_changed: true,
    assignment: {
      kind: "supplier",
      supplier_id: EXC_SUP_A,
      supplier_name: "Operadora Isla",
      driver_name: null,
      vehicle_label: null,
    },
    attention: ["route_changed"],
  };

  const excursionWithdrawn: MockExcursionService = {
    ...excursionMain,
    id: EXC_SVC_W_ID,
    mission_id: EXC_MIS_W_ID,
    revision: 4,
    reservation_id: "cccc4444-4444-4444-8444-444444444444",
    code: "R-EX-104",
    holder_name: "Lucía Ciclo",
    scheduled_at: "2026-12-20T09:00:00-04:00",
    planning_status: "assigned",
    closed: true,
    closed_cause: "reservation_suspended",
    assignment: {
      kind: "supplier",
      supplier_id: EXC_SUP_A,
      supplier_name: "Operadora Isla",
      driver_name: null,
      vehicle_label: null,
    },
    attention: [],
  };

  return {
    EXC_1_ID,
    EXC_2_ID,
    EXC_SVC_1_ID,
    EXC_MIS_1_ID,
    EXC_SVC_3_ID,
    EXC_MIS_3_ID,
    EXC_SUP_A,
    EXC_SUP_B,
    services: [
      excursionMain,
      excursionRouteChanged,
      transferService,
      excursionEmptySuppliers,
      excursionWithdrawn,
    ] as MockOpService[],
  };
}

async function captureF27bSnapshot(page: Page, name: string) {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    if (width === 1280) {
      const overflow = await page.evaluate(() => {
        const scroller = document.querySelector(".operations-board-table .table-scroll");
        return scroller ? scroller.scrollWidth > scroller.clientWidth : false;
      });
      expect(overflow).toBe(false);
    }
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    if (process.env.APOLLO_F27B_SHOTS) {
      await page.screenshot({
        path: join(process.env.APOLLO_F27B_SHOTS, `${name}-${width}.png`),
        fullPage: true,
      });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("excursion operations board: mixed list, type filter clearing mode, empty suppliers, reservation supplier change & withdrawn with axe WCAG AA", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const fx = createExcursionFixtureData();
  await installMockOperationsBackend(page, fx.services, {
    excursionSuppliersByExcursionId: {
      [fx.EXC_1_ID]: [
        { id: fx.EXC_SUP_A, name: "Operadora Isla" },
        { id: fx.EXC_SUP_B, name: "Catamarán Caribe" },
      ],
      [fx.EXC_2_ID]: [],
    },
    initialEventsByService: [
      [
        fx.EXC_SVC_3_ID,
        [
          {
            operation_id: "op-exc3-rc-2",
            mission_id: fx.EXC_MIS_3_ID,
            event_type: "route_changed",
            actor_user_id: 8,
            actor_name: "Clara Gómez",
            reason: null,
            changed_fields: ["shift", "pickup"],
            before: {
              planning_status: "assigned",
              execution_status: "pending",
              route_changed: true,
              closed: false,
              assignment: {
                kind: "supplier",
                supplier_id: fx.EXC_SUP_A,
                supplier_name: "Operadora Isla",
                driver_name: null,
                vehicle_label: null,
              },
              revision: 3,
            },
            after: {
              planning_status: "assigned",
              execution_status: "pending",
              route_changed: true,
              closed: false,
              assignment: {
                kind: "supplier",
                supplier_id: fx.EXC_SUP_A,
                supplier_name: "Operadora Isla",
                driver_name: null,
                vehicle_label: null,
              },
              revision: 4,
            },
            occurred_at: "2026-12-20T06:35:00-04:00",
          },
          {
            operation_id: "op-exc3-rc-1",
            mission_id: fx.EXC_MIS_3_ID,
            event_type: "route_changed",
            actor_user_id: 8,
            actor_name: "Clara Gómez",
            reason: null,
            changed_fields: ["supplier"],
            before: {
              planning_status: "assigned",
              execution_status: "pending",
              route_changed: false,
              closed: false,
              assignment: {
                kind: "supplier",
                supplier_id: fx.EXC_SUP_A,
                supplier_name: "Operadora Isla",
                driver_name: null,
                vehicle_label: null,
              },
              revision: 2,
            },
            after: {
              planning_status: "assigned",
              execution_status: "pending",
              route_changed: true,
              closed: false,
              assignment: {
                kind: "supplier",
                supplier_id: fx.EXC_SUP_A,
                supplier_name: "Operadora Isla",
                driver_name: null,
                vehicle_label: null,
              },
              revision: 3,
            },
            occurred_at: "2026-12-20T06:30:00-04:00",
          },
          {
            operation_id: "op-exc3-assigned",
            mission_id: fx.EXC_MIS_3_ID,
            event_type: "assigned",
            actor_user_id: 7,
            actor_name: "Despacho RD",
            reason: null,
            changed_fields: [],
            before: {
              planning_status: "unassigned",
              execution_status: "pending",
              route_changed: false,
              closed: false,
              assignment: null,
              revision: 1,
            },
            after: {
              planning_status: "assigned",
              execution_status: "pending",
              route_changed: false,
              closed: false,
              assignment: {
                kind: "supplier",
                supplier_id: fx.EXC_SUP_A,
                supplier_name: "Operadora Isla",
                driver_name: null,
                vehicle_label: null,
              },
              revision: 2,
            },
            occurred_at: "2026-12-20T06:15:00-04:00",
          },
        ],
      ],
    ],
  });

  // 1. Mixed list (excursions + transfer ordered by time, icon+text type)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/operaciones?date=2026-12-20");
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();
  const rows = page.locator("tbody tr");
  await expect(rows.nth(0)).toContainText("R-EX-101");
  await expect(rows.nth(0)).toContainText("Excursión");
  await expect(rows.nth(0)).toContainText("Isla Saona Catamarán");
  await expect(rows.nth(0)).toContainText("Mañana (08:00)");
  await expect(rows.nth(2)).toContainText("R-0101");
  await expect(rows.nth(2)).toContainText("Traslado");
  await expect(rows.nth(3)).toContainText("Recogida pendiente");
  await expect(page.getByText("CONFIDENCIAL")).toHaveCount(0);
  await captureF27bSnapshot(page, "listado-mixto");

  // 2. Select mode=private, then filter by type=excursion -> mode disabled & cleared in URL
  await page.getByLabel("Modalidad", { exact: true }).selectOption("private");
  await expect(page).toHaveURL(/mode=private/);
  await page.getByLabel("Tipo", { exact: true }).selectOption("excursion");
  await expect(page).toHaveURL(/type=excursion/);
  await expect(page).not.toHaveURL(/mode=/);
  await expect(page.getByLabel("Modalidad", { exact: true })).toBeDisabled();
  await expect(page.getByText("R-0101")).toHaveCount(0);
  await captureF27bSnapshot(page, "listado-filtrado");

  // 3. Empty suppliers dialog on R-EX-102
  await page
    .getByRole("row", { name: /R-EX-102/ })
    .getByRole("button", { name: "Asignar proveedor" })
    .click();
  const emptyDialog = page.getByRole("alertdialog");
  await expect(emptyDialog.getByText(/Configúralos en el catálogo de la excursión/)).toBeVisible();
  await captureF27bSnapshot(page, "proveedor-vacio");
  await emptyDialog.getByRole("button", { name: "Cancelar" }).click();

  // 4. Review reservation supplier change on R-EX-103
  await page
    .getByRole("row", { name: /R-EX-103/ })
    .getByRole("button", { name: "Revisar cambio" })
    .click();
  const reviewDialog = page.getByRole("alertdialog");
  await expect(reviewDialog.getByText("Cambió el proveedor, el turno y la recogida")).toBeVisible();
  await expect(
    reviewDialog.getByText(/Cambió el proveedor en la reservación\. Operaciones conserva el suyo/),
  ).toBeVisible();
  await captureF27bSnapshot(page, "cambio-por-revisar");
  await reviewDialog.getByRole("button", { name: "Mantener proveedor" }).click();
  await expect(reviewDialog).toHaveCount(0);

  // 5. Withdrawn excursion in board (Ver retirados) on the same date 2026-12-20
  await page.getByRole("button", { name: "Ver retirados" }).click();
  await expect(page).toHaveURL(/closed=true/);
  await expect(
    page.getByRole("row", { name: /R-EX-104.*Operadora Isla.*Reserva suspendida/ }),
  ).toBeVisible();
  await captureF27bSnapshot(page, "retirado");

  expect(errors).toEqual([]);
});

test("excursion operations flow: assign supplier, detail without stops/driver/vehicle, start, complete & history with axe WCAG AA", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const fx = createExcursionFixtureData();
  await installMockOperationsBackend(page, fx.services, {
    excursionSuppliersByExcursionId: {
      [fx.EXC_1_ID]: [
        { id: fx.EXC_SUP_A, name: "Operadora Isla" },
        { id: fx.EXC_SUP_B, name: "Catamarán Caribe" },
      ],
    },
    initialEventsByService: [
      [
        fx.EXC_SVC_1_ID,
        [
          {
            operation_id: "op-exc1-init",
            mission_id: fx.EXC_MIS_1_ID,
            event_type: "mission_created",
            actor_user_id: 7,
            actor_name: "Despacho RD",
            reason: null,
            changed_fields: [],
            before: null,
            after: {
              planning_status: "unassigned",
              execution_status: "pending",
              route_changed: false,
              closed: false,
              assignment: null,
              revision: 1,
            },
            occurred_at: "2026-12-20T06:00:00-04:00",
          },
        ],
      ],
    ],
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/app/operaciones?date=2026-12-20&type=excursion");
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();

  // Assign supplier on R-EX-101 from list
  await page
    .getByRole("row", { name: /R-EX-101/ })
    .getByRole("button", { name: "Asignar proveedor" })
    .click();
  const assignDialog = page.getByRole("alertdialog");
  await expect(assignDialog.getByText("Flota propia")).toHaveCount(0);
  await expect(assignDialog.getByLabel(/Chofer/)).toHaveCount(0);
  await captureF27bSnapshot(page, "asignar-proveedor");
  await assignDialog.getByLabel(/Proveedor \*/).selectOption(fx.EXC_SUP_A);
  await assignDialog.getByRole("button", { name: "Guardar" }).click();
  await expect(assignDialog).toHaveCount(0);
  await expect(page.getByRole("row", { name: /R-EX-101/ })).toContainText("Operadora Isla");

  // Open detail of R-EX-101
  await page
    .getByRole("row", { name: /R-EX-101/ })
    .getByRole("link", { name: "Detalle" })
    .click();
  await expect(page.getByRole("heading", { name: "Operación R-EX-101" })).toBeVisible();
  await expect(page.getByText("Presentar voucher 10 min antes")).toBeVisible();
  await expect(page.getByText("Familia con cochecito plegable")).toBeVisible();
  await expect(page.getByText("CONFIDENCIAL: confirmar lancha rápida")).toBeVisible();
  await expect(page.getByText("Paradas en orden")).toHaveCount(0);
  await expect(page.getByText("Chofer")).toHaveCount(0);
  await expect(page.getByText("Vehículo")).toHaveCount(0);
  await captureF27bSnapshot(page, "detalle-excursion");

  // Start & Complete & inspect history
  await page.getByRole("button", { name: "Iniciar" }).click();
  await expect(page.getByRole("button", { name: "Completar" })).toBeVisible();
  await page.getByRole("button", { name: "Completar" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Completar" }).click();
  await expect(page.getByRole("button", { name: "Reabrir" })).toBeVisible();
  await expect(page.getByText("Ejecución: En curso → Completado")).toBeVisible();
  await expect(page.getByText("Ejecución: Pendiente → En curso (iniciado)")).toBeVisible();
  await expect(page.getByText(/Asignar proveedor: Operadora Isla/)).toBeVisible();
  await captureF27bSnapshot(page, "historial");

  // Dark theme + axe WCAG 2.2 AA check at 360px
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.setViewportSize({ width: 360, height: 900 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  const darkAxe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(darkAxe.violations).toEqual([]);

  expect(errors).toEqual([]);
});

async function captureF33aSnapshot(page: Page, name: string, modal = false) {
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    if (process.env.APOLLO_F33A_SHOTS) {
      mkdirSync(process.env.APOLLO_F33A_SHOTS, { recursive: true });
      await page.screenshot({
        path: join(process.env.APOLLO_F33A_SHOTS, `${name}-${width}.png`),
        fullPage: !modal,
      });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("F33a no-show flow: dialog, validation, Now button, contacts, detail, filter, correction & history with axe WCAG AA", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await page.clock.install({ time: new Date("2026-12-20T14:15:00-04:00") });

  const fx = createExcursionFixtureData();
  const transferReady: MockOpService = {
    id: SERVICE_1_ID,
    mission_id: MISSION_1_ID,
    revision: 2,
    reservation_id: "cccc1111-1111-4111-8111-111111111111",
    type: "transfer",
    origin: "reservation",
    unplanned: null,
    route_id: "dddd1111-1111-4111-8111-111111111111",
    branch_id: "puj-01",
    code: "R-0101",
    kind: "arrival",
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
    scheduled_at: "2026-12-20T14:00:00-04:00",
    business_date: "2026-12-20",
    public_notes: "Cartel en puerta 3",
    internal_notes: "Silla infantil confirmada",
    planning_status: "assigned",
    execution_status: "pending",
    no_show: null,
    route_changed: false,
    assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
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
    attention: ["next_60"],
    as_of: "2026-12-20T14:15:00-04:00",
  };
  const pendingExcursion: MockOpService = {
    ...fx.services[0],
    revision: 2,
    planning_status: "assigned",
    execution_status: "pending",
    no_show: null,
    assignment: {
      kind: "supplier",
      supplier_id: fx.EXC_SUP_A,
      supplier_name: "Operadora Isla",
      driver_name: null,
      vehicle_label: null,
    },
    attention: [],
  };

  await installMockOperationsBackend(page, [transferReady, pendingExcursion], {
    initialEventsByService: [
      [
        SERVICE_1_ID,
        [
          {
            operation_id: "op-t1-init",
            mission_id: MISSION_1_ID,
            event_type: "mission_created",
            actor_user_id: 7,
            actor_name: "Despacho RD",
            reason: null,
            changed_fields: [],
            evidence: null,
            before: null,
            after: {
              planning_status: "assigned",
              execution_status: "pending",
              route_changed: false,
              closed: false,
              assignment: {
                kind: "own",
                driver_name: "Luis Soto",
                vehicle_label: "Van 04",
                supplier_name: null,
              },
              revision: 2,
            },
            occurred_at: "2026-12-20T12:00:00Z",
          },
        ],
      ],
    ],
  });

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`/app/operaciones/${SERVICE_1_ID}`);
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operación R-0101" })).toBeVisible();

  await page.getByRole("button", { name: "Registrar no-show" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(
    dialog.getByText(
      /Registrar un no-show no cancela la reservación ni genera un reembolso.*Mientras siga en No-show.*Despacho debe corregir el estado/,
    ),
  ).toBeVisible();
  await captureF33aSnapshot(page, "dialogo-vacio", true);

  // Trigger validation errors on empty form
  await dialog.getByRole("button", { name: "Registrar no-show" }).click();
  await expect(dialog.getByText("Indica la fecha de llegada al punto.")).toBeVisible();
  await captureF33aSnapshot(page, "dialogo-con-errores", true);

  // Fill via inputs + Ahora button + 2 contact attempts
  const dateInputs = dialog.locator('input[type="date"]');
  const timeInputs = dialog.locator('input[type="time"]');
  await dateInputs.nth(0).fill("2026-12-20");
  await timeInputs.nth(0).fill("14:00");
  await dialog
    .getByRole("button", { name: "Usar fecha y hora actual (RD) para Fin de la espera (RD)" })
    .click();
  await expect(dialog.getByText("Minutos esperados: 15 min")).toBeVisible();

  const selects = dialog.locator("select");
  await selects.nth(0).selectOption("phone");
  await selects.nth(1).selectOption("no_answer");
  await dateInputs.nth(2).fill("2026-12-20");
  await timeInputs.nth(2).fill("13:45");

  await dialog.getByRole("button", { name: "Añadir intento de contacto" }).click();
  await selects.nth(2).selectOption("whatsapp");
  await selects.nth(3).selectOption("left_message");
  await dialog
    .getByRole("button", { name: "Usar fecha y hora actual (RD) para Intento de contacto 2" })
    .click();

  await dialog
    .getByRole("textbox", { name: /Motivo/ })
    .fill("Pasajero no se presentó tras 15 minutos y dos intentos de contacto.");
  await captureF33aSnapshot(page, "dialogo-relleno", true);

  await dialog.getByRole("button", { name: "Registrar no-show" }).click();
  await expect(dialog).toHaveCount(0);

  // Detail with no-show evidence
  await expect(page.getByRole("heading", { name: "Registro de no-show" })).toBeVisible();
  await expect(page.getByText("15 min", { exact: true })).toBeVisible();
  await captureF33aSnapshot(page, "detalle-no-show");

  // Board filter execution_status=no_show
  await page.getByRole("link", { name: "Volver al tablero" }).click();
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();
  await page.getByLabel("Ejecución", { exact: true }).selectOption("no_show");
  await expect(page).toHaveURL(/execution_status=no_show/);
  await expect(page.getByRole("row", { name: /R-0101/ })).toContainText("No-show");
  await expect(page.getByRole("row", { name: /R-0101/ })).toContainText("Sin avisos");
  await expect(page.getByText("R-EX-101")).toHaveCount(0);
  await captureF33aSnapshot(page, "filtro");

  // Correction dialog -> Pendiente, then history retains prior no_show_recorded evidence
  await page
    .getByRole("row", { name: /R-0101/ })
    .getByRole("link", { name: "Detalle" })
    .click();
  await page.getByRole("button", { name: "Volver a pendiente" }).click();
  const correctionDialog = page.getByRole("alertdialog");
  await expect(
    correctionDialog.getByRole("heading", { name: "Corregir no-show a pendiente · R-0101" }),
  ).toBeVisible();
  await correctionDialog
    .getByRole("textbox", { name: /Motivo/ })
    .fill("Pasajero contactado posteriormente en sala de llegadas");
  await captureF33aSnapshot(page, "correccion", true);

  await correctionDialog.getByRole("button", { name: "Volver a pendiente" }).click();
  await expect(correctionDialog).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Registro de no-show" })).toHaveCount(0);
  await expect(page.getByText("Corrección: No-show → Pendiente")).toBeVisible();
  await expect(page.getByText(/Llegada: .* · Fin de espera: .* \(15 min\)/)).toBeVisible();
  await captureF33aSnapshot(page, "historial");

  expect(errors).toEqual([]);
});

async function captureF29bSnapshot(page: Page, name: string, modal = false) {
  for (const width of [1440, 1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const noHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(noHorizontalOverflow).toBe(true);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    if (process.env.APOLLO_F29B_SHOTS && (width === 1440 || width === 390)) {
      mkdirSync(process.env.APOLLO_F29B_SHOTS, { recursive: true });
      await page.screenshot({
        path: join(process.env.APOLLO_F29B_SHOTS, `${name}-${width}.png`),
        fullPage: !modal,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

// Each capture runs axe at three widths, so the fleet journeys are separate tests: in a single one,
// axe alone took 16 s of the 30 s limit.
async function openF29bFleet(page: Page, path: string): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const DRIVER_OVERLAP_ID = "11111111-1111-4111-8111-111111111112";
  const DRIVER_EXPIRED_ID = "11111111-1111-4111-8111-111111111113";
  const VEHICLE_SMALL_ID = "22222222-2222-4222-8222-222222222202";

  await installMockOperationsBackend(
    page,
    [
      {
        id: SERVICE_1_ID,
        mission_id: MISSION_1_ID,
        origin: "reservation",
        revision: 1,
        reservation_id: "cccc1111-1111-4111-8111-111111111111",
        type: "transfer",
        unplanned: null,
        route_id: "dddd1111-1111-4111-8111-111111111111",
        branch_id: "puj-01",
        code: "R-0101",
        kind: "arrival",
        lead_name: "Mateo Santana",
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
        scheduled_at: "2026-12-21T03:45:00Z",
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
        as_of: "2026-12-21T03:55:00Z",
      },
      {
        id: SERVICE_2_ID,
        mission_id: MISSION_2_ID,
        origin: "reservation",
        revision: 2,
        reservation_id: "cccc2222-2222-4222-8222-222222222222",
        type: "transfer",
        unplanned: null,
        route_id: "dddd2222-2222-4222-8222-222222222222",
        branch_id: "puj-01",
        code: "R-0102",
        kind: "departure",
        lead_name: "Lucía Domínguez",
        holder_name: "Lucía Domínguez",
        adults: 3,
        children: 1,
        infants: 0,
        language: "en",
        phone: "+1 809 555 0202",
        flight: "DL 812",
        mode: "shared",
        origin_name: "Resort Playa Macao",
        destination_name: "Aeropuerto Punta Cana",
        scheduled_at: "2026-12-20T18:30:00Z",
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
            place_name: "Resort Playa Macao",
          },
          {
            id: "ffff3333-3333-4333-8333-333333333332",
            position: 2,
            stop_type: "dropoff",
            place_name: "Aeropuerto Punta Cana",
          },
        ],
        attention: ["route_changed", "next_120", "overdue"],
        as_of: "2026-12-21T03:55:00Z",
      },
    ],
    {
      initialDrivers: [],
      initialVehicles: [],
      customResourcesByMission: {
        [MISSION_2_ID]: {
          overlap_minutes: 60,
          drivers: [
            {
              id: DRIVER_CARLOS_ID,
              name: "Carlos Vega",
              languages: ["es", "en"],
              eligibility: "eligible",
              reasons: [],
              warnings: ["license_missing"],
            },
            {
              id: DRIVER_OVERLAP_ID,
              name: "Elena Cercana",
              languages: ["es"],
              eligibility: "reason_required",
              reasons: ["resource_overlap"],
              warnings: [],
            },
            {
              id: DRIVER_EXPIRED_ID,
              name: "Pedro Vencido",
              languages: ["es"],
              eligibility: "blocked",
              reasons: ["license_expired"],
              warnings: [],
            },
          ],
          vehicles: [
            {
              id: VEHICLE_BUS12_ID,
              name: "Minibús 12",
              plate: "I123456",
              vehicle_type: "Minibús",
              passenger_capacity: 12,
              luggage_capacity: 10,
              eligibility: "eligible",
              reasons: [],
              warnings: [],
            },
            {
              id: VEHICLE_SMALL_ID,
              name: "Sedán 02",
              plate: "A000002",
              vehicle_type: "Sedán",
              passenger_capacity: 2,
              luggage_capacity: 2,
              eligibility: "blocked",
              reasons: ["capacity_exceeded"],
              warnings: [],
            },
          ],
        },
      },
    },
  );

  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent =
      "body, input, select, textarea, button { font-family: Verdana, sans-serif !important; }";
    document.addEventListener("DOMContentLoaded", () => {
      document.head.appendChild(style);
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path);
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  return errors;
}

test("F29b empty fleet: the assign dialog explains it and leads to Choferes, axe WCAG AA", async ({
  page,
}) => {
  const errors = await openF29bFleet(page, "/app/operaciones?date=2026-12-20");
  await expect(page.getByRole("heading", { name: "Operaciones del día" })).toBeVisible();

  // Empty fleet state in assign dialog on R-0101
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const emptyDialog = page.getByRole("alertdialog");
  await expect(
    emptyDialog.getByText("Sin choferes ni vehículos propios registrados"),
  ).toBeVisible();
  await expect(emptyDialog.getByRole("button", { name: "Guardar" })).toBeDisabled();
  await captureF29bSnapshot(page, "asignacion-vacio", true);

  // Navigate to Choferes via link inside empty state
  await emptyDialog.getByRole("link", { name: "Ir a Choferes" }).click();
  await expect(page.getByRole("heading", { name: "Choferes de flota propia" })).toBeVisible();

  expect(errors).toEqual([]);
});

test("F29b drivers: keyboard form, unavailability period, list and history, axe WCAG AA", async ({
  page,
}) => {
  const errors = await openF29bFleet(page, "/app/operaciones/choferes");
  await expect(page.getByRole("heading", { name: "Choferes de flota propia" })).toBeVisible();

  // Create driver via keyboard & form with unavailability period
  await page.getByRole("button", { name: "Nuevo chofer" }).click();
  await expect(page.getByRole("heading", { name: "Nuevo chofer" })).toBeFocused();
  await page.getByLabel(/Nombre completo/).fill("Carlos Vega");
  await page.getByLabel(/Teléfono/).fill("809-555-0190");
  await page.getByRole("checkbox", { name: "Español" }).press("Space");
  await page.getByRole("checkbox", { name: "Inglés" }).click();
  await captureF29bSnapshot(page, "chofer-formulario");

  await page.getByRole("button", { name: "Añadir periodo de no disponibilidad" }).click();
  await expect(page.getByText("No escribas diagnósticos médicos ni datos de salud.")).toBeVisible();
  await page.getByLabel(/Fecha de inicio/).fill("2026-12-28");
  await page.getByLabel(/Hora de inicio/).fill("08:00");
  await page.getByLabel(/Fecha de fin/).fill("2026-12-28");
  await page.getByLabel(/Hora de fin/).fill("12:00");
  await page.getByLabel(/Motivo corto/).fill("Capacitación operativa");
  await captureF29bSnapshot(page, "chofer-periodos");

  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText('Chofer "Carlos Vega" registrado correctamente.')).toBeVisible();
  await captureF29bSnapshot(page, "choferes-lista");

  await page.getByRole("button", { name: "Historial" }).click();
  await expect(page.getByText(/No disponibilidad: .*Capacitación operativa/)).toBeVisible();
  await captureF29bSnapshot(page, "chofer-historial");

  expect(errors).toEqual([]);
});

test("F29b vehicles: reached from Choferes, form and list, axe WCAG AA", async ({ page }) => {
  const errors = await openF29bFleet(page, "/app/operaciones/choferes");

  // Navigate to Vehículos & create vehicle
  await page.getByRole("link", { name: "Vehículos" }).click();
  await expect(page.getByRole("heading", { name: "Vehículos de flota propia" })).toBeVisible();
  await page.getByRole("button", { name: "Nuevo vehículo" }).click();
  await page.getByLabel(/Nombre o ficha/).fill("Minibús 12");
  await page.getByLabel(/Matrícula/).fill("I123456");
  await page.getByLabel(/Tipo de vehículo/).fill("Minibús");
  await page.getByLabel(/Capacidad de pasajeros/).fill("12");
  await page.getByLabel(/Capacidad de equipaje/).fill("10");
  await captureF29bSnapshot(page, "vehiculo-formulario");

  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText('Vehículo "Minibús 12" registrado correctamente.')).toBeVisible();
  await captureF29bSnapshot(page, "vehiculos-lista");

  expect(errors).toEqual([]);
});

test("F29b assignment: eligible and blocked resources, capacity, overlap acceptance and history, axe WCAG AA", async ({
  page,
}) => {
  const errors = await openF29bFleet(page, `/app/operaciones/${SERVICE_2_ID}`);
  await expect(page.getByRole("heading", { name: "Operación R-0102" })).toBeVisible();

  await page.getByRole("button", { name: "Cambiar asignación" }).click();
  const assignDialog = page.getByRole("alertdialog");
  const driverBlockedBtn = assignDialog.getByRole("button", { name: "No elegibles (1)" }).first();
  const vehicleBlockedBtn = assignDialog.getByRole("button", { name: "No elegibles (1)" }).nth(1);
  await expect(driverBlockedBtn).toHaveAttribute("aria-expanded", "false");
  await expect(vehicleBlockedBtn).toHaveAttribute("aria-expanded", "false");
  await driverBlockedBtn.press("Enter");
  await vehicleBlockedBtn.click();
  await expect(driverBlockedBtn).toHaveAttribute("aria-expanded", "true");
  await expect(vehicleBlockedBtn).toHaveAttribute("aria-expanded", "true");
  await expect(assignDialog.getByText("Pedro Vencido")).toBeVisible();
  await expect(assignDialog.getByText("Licencia vencida")).toBeVisible();
  await expect(assignDialog.getByText("Sedán 02")).toBeVisible();
  await expect(assignDialog.getByText(/Capacidad insuficiente/)).toBeVisible();
  await expect(assignDialog.getByRole("radio", { name: /Pedro Vencido/ })).toBeDisabled();
  await expect(assignDialog.getByRole("radio", { name: /Sedán 02/ })).toBeDisabled();
  await captureF29bSnapshot(page, "asignacion-elegibles-no-elegibles", true);

  // Select overlap driver + eligible vehicle -> shows checkbox & required reason
  await assignDialog.getByRole("radio", { name: /Elena Cercana/ }).click();
  await assignDialog.getByRole("radio", { name: /Minibús 12/ }).click();
  await expect(
    assignDialog.getByRole("checkbox", {
      name: /Acepto que tiene otro servicio a menos de 60 minutos/,
    }),
  ).toBeVisible();
  await assignDialog
    .getByRole("checkbox", { name: /Acepto que tiene otro servicio a menos de 60 minutos/ })
    .click();
  await assignDialog
    .getByRole("textbox", { name: /Motivo/ })
    .fill("Traslado confirmado con tiempo suficiente");
  await captureF29bSnapshot(page, "asignacion-solape", true);

  await assignDialog.getByRole("button", { name: "Guardar" }).click();
  await expect(assignDialog).toHaveCount(0);
  await expect(page.getByText("Flota propia · Elena Cercana · Minibús 12")).toBeVisible();
  await expect(page.getByText("Se aceptó solape con otro servicio cercano")).toBeVisible();
  await captureF29bSnapshot(page, "mision-historial-solape");

  expect(errors).toEqual([]);
});

async function measureDisabledFleetContrast(page: Page) {
  return page.evaluate(() => {
    function parseColor(value: string): [number, number, number, number] {
      const m = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/i);
      if (!m) return [0, 0, 0, 0];
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    }
    function effectiveBackground(el: Element | null): [number, number, number] {
      let cur = el;
      while (cur) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg[3] > 0.99) return [bg[0], bg[1], bg[2]];
        cur = cur.parentElement;
      }
      return [255, 255, 255];
    }
    function srgb(c: number): number {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    }
    function contrast(fg: [number, number, number], bg: [number, number, number]): number {
      const l1 = 0.2126 * srgb(fg[0]) + 0.7152 * srgb(fg[1]) + 0.0722 * srgb(fg[2]);
      const l2 = 0.2126 * srgb(bg[0]) + 0.7152 * srgb(bg[1]) + 0.0722 * srgb(bg[2]);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    const card = document.querySelector(".fleet-resource-card-disabled");
    const nameEl = card?.querySelector(".fleet-resource-card-body > strong") ?? null;
    const reasonEl = card?.querySelector(".badge-inactive") ?? null;
    if (!card || !nameEl || !reasonEl) {
      return { opacity: 0, nameRatio: 0, reasonRatio: 0 };
    }
    const opacity = Number.parseFloat(getComputedStyle(card).opacity);
    const nameFg = parseColor(getComputedStyle(nameEl).color);
    const nameBg = effectiveBackground(nameEl);
    const reasonFg = parseColor(getComputedStyle(reasonEl).color);
    const reasonBg = effectiveBackground(reasonEl);
    return {
      opacity,
      nameRatio: contrast([nameFg[0], nameFg[1], nameFg[2]], nameBg),
      reasonRatio: contrast([reasonFg[0], reasonFg[1], reasonFg[2]], reasonBg),
    };
  });
}

async function assertFleetCardsFitWithoutOverflow(page: Page) {
  const issues = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>(".fleet-resource-card"));
    const problems: string[] = [];
    for (const card of cards) {
      if (card.scrollHeight > card.clientHeight) {
        problems.push(
          `scrollHeight (${card.scrollHeight}) > clientHeight (${card.clientHeight}) for ${card.textContent?.trim().slice(0, 40)}`,
        );
      }
      const cardRect = card.getBoundingClientRect();
      const bodyChildren = Array.from(
        card.querySelectorAll<HTMLElement>(".fleet-resource-card-body > *"),
      );
      for (const child of bodyChildren) {
        const rect = child.getBoundingClientRect();
        if (rect.bottom > cardRect.bottom + 1 || rect.top < cardRect.top - 1) {
          problems.push(
            `child "${child.textContent?.trim()}" overflows card vertically (${rect.bottom} vs ${cardRect.bottom})`,
          );
        }
      }
    }
    return { cardCount: cards.length, problems };
  });
  expect(issues.cardCount).toBeGreaterThan(0);
  expect(issues.problems).toEqual([]);
}

async function assertFocusedFleetCardVisible(page: Page) {
  const metrics = await page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active) return { ok: false, reason: "no active element" };
    const card = active.closest<HTMLElement>(".fleet-resource-card");
    const scroller = active.closest<HTMLElement>(".fleet-options-scroll");
    const dialog = active.closest<HTMLElement>('[role="alertdialog"]');
    if (!card || !scroller || !dialog) {
      return { ok: false, reason: "missing card/scroller/dialog ancestor" };
    }
    const style = getComputedStyle(active);
    const outlineWidth = Number.parseFloat(style.outlineWidth) || 0;
    const outlineOffset = Number.parseFloat(style.outlineOffset) || 0;
    const halo = outlineWidth + Math.max(0, outlineOffset);
    const activeRect = active.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();
    return {
      ok: true,
      cardTop: cardRect.top,
      cardBottom: cardRect.bottom,
      scrollerTop: scrollerRect.top,
      scrollerBottom: scrollerRect.bottom,
      dialogTop: Math.max(0, dialogRect.top),
      dialogBottom: Math.min(window.innerHeight, dialogRect.bottom),
      focusTop: activeRect.top - halo,
      focusBottom: activeRect.bottom + halo,
      focusLeft: activeRect.left - halo,
      focusRight: activeRect.right + halo,
      scrollerLeft: scrollerRect.left,
      scrollerRight: scrollerRect.right,
      outlineWidth,
    };
  });
  expect(metrics).toMatchObject({ ok: true });
  if (!metrics.ok) return;
  expect(metrics.outlineWidth ?? 0).toBeGreaterThanOrEqual(2);
  expect(metrics.cardTop ?? 0).toBeGreaterThanOrEqual((metrics.scrollerTop ?? 0) - 1);
  expect(metrics.cardBottom ?? 0).toBeLessThanOrEqual((metrics.scrollerBottom ?? 0) + 1);
  expect(metrics.focusTop ?? 0).toBeGreaterThanOrEqual((metrics.scrollerTop ?? 0) - 1);
  expect(metrics.focusBottom ?? 0).toBeLessThanOrEqual((metrics.scrollerBottom ?? 0) + 1);
  expect(metrics.focusLeft ?? 0).toBeGreaterThanOrEqual((metrics.scrollerLeft ?? 0) - 1);
  expect(metrics.focusRight ?? 0).toBeLessThanOrEqual((metrics.scrollerRight ?? 0) + 1);
  expect(metrics.cardTop ?? 0).toBeGreaterThanOrEqual((metrics.dialogTop ?? 0) - 1);
  expect(metrics.cardBottom ?? 0).toBeLessThanOrEqual((metrics.dialogBottom ?? 0) + 1);
}

test("F29b large fleet (30 drivers), local filter, assigned non-eligible, focus on error, contrast & dark theme shots with axe WCAG AA", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const BLOCKED_ASSIGNED_DRIVER_ID = "11111111-1111-4111-8111-000000000030";
  const drivers = Array.from({ length: 30 }, (_, index) => {
    const n = index + 1;
    const isBlocked = n > 22;
    const isAssignedExpired = n === 30;
    return {
      id: `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`,
      name: isAssignedExpired ? "Pedro Vencido" : `Chofer ${String(n).padStart(2, "0")}`,
      languages: ["es", "en"],
      eligibility: isBlocked ? ("blocked" as const) : ("eligible" as const),
      reasons: isBlocked ? ["license_expired"] : [],
      warnings: n === 1 ? ["license_missing"] : [],
    };
  });
  const vehicles = Array.from({ length: 10 }, (_, index) => {
    const n = index + 1;
    const isBlocked = n > 8;
    return {
      id: `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`,
      name: `Bus ${String(n).padStart(2, "0")}`,
      plate: `P-${800 + n}`,
      vehicle_type: "Minibús",
      passenger_capacity: isBlocked ? 2 : 12,
      luggage_capacity: 8,
      eligibility: isBlocked ? ("blocked" as const) : ("eligible" as const),
      reasons: isBlocked ? ["capacity_exceeded"] : [],
      warnings: [],
    };
  });

  let assignPostCalls = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/assignment")) {
      assignPostCalls += 1;
    }
  });

  await installMockOperationsBackend(
    page,
    [
      {
        id: SERVICE_1_ID,
        mission_id: MISSION_1_ID,
        origin: "reservation",
        revision: 3,
        reservation_id: "cccc1111-1111-4111-8111-111111111111",
        type: "transfer",
        unplanned: null,
        route_id: "dddd1111-1111-4111-8111-111111111111",
        branch_id: "puj-01",
        code: "R-0301",
        kind: "arrival",
        lead_name: "Elena Morales",
        holder_name: "Elena Morales",
        adults: 4,
        children: 0,
        infants: 0,
        language: "es",
        phone: "+1 809 555 0301",
        flight: "AA 1900",
        mode: "private",
        origin_name: "Aeropuerto Punta Cana",
        destination_name: "Hotel Coral",
        scheduled_at: "2026-12-20T18:30:00Z",
        business_date: "2026-12-20",
        public_notes: null,
        internal_notes: null,
        planning_status: "assigned",
        execution_status: "pending",
        route_changed: false,
        assignment: {
          kind: "own",
          driver_id: BLOCKED_ASSIGNED_DRIVER_ID,
          vehicle_id: vehicles[0].id,
          driver_name: "Pedro Vencido",
          vehicle_label: "Bus 01",
        },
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
            place_name: "Hotel Coral",
          },
        ],
        attention: ["resource_conflict"],
        as_of: "2026-12-20T17:00:00Z",
      },
    ],
    {
      customResourcesByMission: {
        [MISSION_1_ID]: {
          overlap_minutes: 60,
          drivers,
          vehicles,
        },
      },
    },
  );

  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent =
      "body, input, select, textarea, button { font-family: Verdana, sans-serif !important; }";
    document.addEventListener("DOMContentLoaded", () => {
      document.head.appendChild(style);
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/app/operaciones/${SERVICE_1_ID}`);
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operación R-0301" })).toBeVisible();

  await page.getByRole("button", { name: "Cambiar asignación" }).first().click();
  const dialog = page.getByRole("alertdialog");

  // Assigned blocked driver is explained on open, NOT selected, and Guardar does NOT submit
  await expect(
    dialog.getByText(
      "El chofer asignado (Pedro Vencido) ya no es elegible: Licencia vencida. Elige otro para guardar.",
    ),
  ).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /Bus 01/ })).toBeChecked();

  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog.getByText("Selecciona un chofer de flota propia.")).toBeVisible();
  expect(assignPostCalls).toBe(0);
  await expect(dialog.getByRole("radio", { name: /Chofer 01/ })).toBeFocused();
  await assertFocusedFleetCardVisible(page);

  // Move focus with keyboard through the scrolled 30-driver list and verify card + focus ring stay in view
  for (let step = 0; step < 6; step += 1) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(dialog.getByRole("radio", { name: /Chofer 07/ })).toBeFocused();
  await assertFocusedFleetCardVisible(page);

  // Every fleet card fits its contents cleanly (scrollHeight <= clientHeight) at 1440 and 390 px
  await page.setViewportSize({ width: 1440, height: 900 });
  await assertFleetCardsFitWithoutOverflow(page);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByRole("radio", { name: /Chofer 08/ })).toBeFocused();
  await assertFocusedFleetCardVisible(page);
  await assertFleetCardsFitWithoutOverflow(page);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Capture 30-driver dialog before expanding blocked group (1440 & 390)
  await captureF29bSnapshot(page, "asignacion-flota-30", true);

  // Select Chofer 05, filter by Chofer 19 -> Chofer 05 stays visible & checked; URL stays clean
  await dialog.getByRole("radio", { name: /Chofer 05/ }).click();
  const driverSearch = dialog.getByRole("searchbox", { name: "Filtrar choferes por nombre" });
  await driverSearch.fill("Chofer 19");
  await expect(dialog.getByRole("radio", { name: /Chofer 05/ })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: /Chofer 19/ })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /Chofer 01/ })).toHaveCount(0);
  expect(page.url()).not.toContain("Chofer");

  // Filter vehicle by plate
  await dialog
    .getByRole("searchbox", { name: "Filtrar vehículos por nombre o matrícula" })
    .fill("P-802");
  await expect(dialog.getByRole("radio", { name: /Bus 02/ })).toBeVisible();

  // Clear filters and open No elegibles via keyboard
  await driverSearch.fill("");
  await dialog
    .getByRole("searchbox", { name: "Filtrar vehículos por nombre o matrícula" })
    .fill("");
  const blockedDriversToggle = dialog.getByRole("button", { name: "No elegibles (8)" });
  await expect(blockedDriversToggle).toHaveAttribute("aria-expanded", "false");
  await blockedDriversToggle.press("Enter");
  await expect(blockedDriversToggle).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.getByRole("radio", { name: /Pedro Vencido/ })).not.toBeChecked();
  await expect(dialog.getByRole("radio", { name: /Pedro Vencido/ })).toBeDisabled();

  // Measure contrast >= 4.5:1 on disabled card name and blocked reason in light theme
  const lightContrast = await measureDisabledFleetContrast(page);
  expect(lightContrast.opacity).toBe(1);
  expect(lightContrast.nameRatio).toBeGreaterThanOrEqual(4.5);
  expect(lightContrast.reasonRatio).toBeGreaterThanOrEqual(4.5);

  // Switch to dark theme, verify contrast >= 4.5:1 and capture dark theme screenshot (1440 & 390)
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  const darkContrast = await measureDisabledFleetContrast(page);
  expect(darkContrast.opacity).toBe(1);
  expect(darkContrast.nameRatio).toBeGreaterThanOrEqual(4.5);
  expect(darkContrast.reasonRatio).toBeGreaterThanOrEqual(4.5);
  await captureF29bSnapshot(page, "asignacion-flota-30-oscuro", true);

  expect(errors).toEqual([]);
});

async function captureF29cSnapshot(page: Page, name: string, modal = false) {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
    if (process.env.APOLLO_F29C_SHOTS) {
      mkdirSync(process.env.APOLLO_F29C_SHOTS, { recursive: true });
      await page.screenshot({
        path: join(process.env.APOLLO_F29C_SHOTS, `${name}-${width}.png`),
        fullPage: !modal,
      });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("F29c driver privacy: dispatch sees phone and unavailability reason; operations.view sees Solo Despacho in list & history and never stale cache across switches", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  const driverWithSecret: MockDriverRecord = {
    id: DRIVER_CARLOS_ID,
    name: "Carlos Vega",
    phone: "809-555-0190",
    languages: ["es", "en"],
    license_expires_on: "2028-06-01",
    active: true,
    unavailability: [
      {
        starts_at: "2026-12-23T08:00:00-04:00",
        ends_at: "2026-12-23T12:00:00-04:00",
        reason: "Cita médica privada",
      },
    ],
    revision: 3,
  };
  const driverNoPhone: MockDriverRecord = {
    id: "11111111-1111-4111-8111-111111111109",
    name: "Pedro Sin Teléfono",
    phone: null,
    languages: ["es"],
    license_expires_on: null,
    active: true,
    unavailability: [],
    revision: 1,
  };
  const v1: MockDriverRecord = {
    ...driverWithSecret,
    phone: "809-555-0100",
    unavailability: [
      {
        starts_at: "2026-12-23T08:00:00-04:00",
        ends_at: "2026-12-23T12:00:00-04:00",
        reason: "Motivo inicial",
      },
    ],
    revision: 1,
  };
  const v2: MockDriverRecord = { ...v1, phone: "809-555-0190", revision: 2 };

  await installMockOperationsBackend(page, undefined, {
    initialDrivers: [driverWithSecret, driverNoPhone],
    initialDriverHistory: [
      [
        DRIVER_CARLOS_ID,
        [
          {
            operation_id: "op-f29c-3",
            entity_id: DRIVER_CARLOS_ID,
            actor_user_id: 7,
            actor_name: "Despacho RD",
            before: v2,
            after: driverWithSecret,
            occurred_at: "2026-12-20T16:00:00Z",
          },
          {
            operation_id: "op-f29c-2",
            entity_id: DRIVER_CARLOS_ID,
            actor_user_id: 7,
            actor_name: "Despacho RD",
            before: v1,
            after: v2,
            occurred_at: "2026-12-20T15:00:00Z",
          },
          {
            operation_id: "op-f29c-1",
            entity_id: DRIVER_CARLOS_ID,
            actor_user_id: 7,
            actor_name: "Despacho RD",
            before: null,
            after: v1,
            occurred_at: "2026-12-20T14:00:00Z",
          },
        ],
      ],
    ],
  });

  await page.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent =
      "body, input, select, textarea, button { font-family: Verdana, sans-serif !important; }";
    document.addEventListener("DOMContentLoaded", () => {
      document.head.appendChild(style);
    });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/operaciones/choferes");
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByText("Carlos Vega")).toBeVisible();
  await expect(page.getByText("809-555-0190")).toBeVisible();
  await expect(page.getByText("Pedro Sin Teléfono")).toBeVisible();
  await expect(page.getByText(/solo Despacho/i)).toHaveCount(0);
  await captureF29cSnapshot(page, "choferes-detalle-despacho");

  await page.getByRole("button", { name: "Historial" }).first().click();
  const historyRegion = page.getByRole("region", { name: /Historial de cambios: Carlos Vega/ });
  await expect(historyRegion.getByText(/Cita médica privada/)).toBeVisible();
  await captureF29cSnapshot(page, "choferes-historial-despacho");
  await historyRegion.getByRole("button", { name: "Cerrar historial" }).click();

  // Switch active membership to operations.view-only: cache must clear and hide phone & reason immediately
  await page.getByLabel("Perfil").selectOption(opsViewOnlyMembership.id);
  await expect(page.getByText(/Modo de solo lectura/)).toBeVisible();
  await expect(page.getByText("809-555-0190")).toHaveCount(0);
  await expect(page.getByText("Cita médica privada")).toHaveCount(0);
  await expect(page.getByText("Teléfono: solo Despacho", { exact: true })).toHaveCount(2);
  await captureF29cSnapshot(page, "choferes-detalle-solo-lectura");

  await page.getByRole("button", { name: "Historial" }).first().click();
  const viewOnlyHistoryRegion = page.getByRole("region", {
    name: /Historial de cambios: Carlos Vega/,
  });
  await expect(
    viewOnlyHistoryRegion.getByText("Teléfono: cambió un dato reservado a Despacho."),
  ).toBeVisible();
  await expect(
    viewOnlyHistoryRegion.getByText(
      "Motivo de no disponibilidad: cambió un dato reservado a Despacho.",
    ),
  ).toBeVisible();
  await expect(viewOnlyHistoryRegion.getByText("Teléfono (opcional): Solo Despacho")).toBeVisible();
  await expect(viewOnlyHistoryRegion.getByText(/\(motivo: solo Despacho\)/)).toBeVisible();
  await expect(viewOnlyHistoryRegion.getByText("809-555-0190")).toHaveCount(0);
  await expect(viewOnlyHistoryRegion.getByText("Cita médica privada")).toHaveCount(0);
  await captureF29cSnapshot(page, "choferes-historial-solo-lectura");

  expect(errors).toEqual([]);
});

test("unrated supplier assignment warns before saving and requires a reason", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await installMockOperationsBackend(page);
  let answerRate = () => {};
  const rateAnswer = new Promise<void>((resolve) => {
    answerRate = resolve;
  });
  await page.route("**/api/apollo/v1/operations/suppliers?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (!params.has("mission_id")) return route.fallback();
    expect(params.get("supplier_id")).toBe(SUPPLIER_1_ID);
    await rateAnswer;
    await route.fulfill({
      json: { data: [{ id: SUPPLIER_1_ID, name: "Transporte Este", unrated: true }] },
    });
  });
  await page.goto(`/app/operaciones/${SERVICE_1_ID}`);
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("radio", { name: /Proveedor de transporte/i }).check();
  await dialog
    .getByRole("combobox", { name: /Proveedor de transporte/i })
    .selectOption(SUPPLIER_1_ID);
  const save = dialog.getByRole("button", { name: "Guardar" });
  await expect(save).toBeDisabled();
  await expect(save).toHaveAccessibleDescription(/Comprobando si hay tarifa/);
  answerRate();
  await expect(dialog.getByText("No hay tarifa acordada.")).toBeVisible();
  await save.click();
  await expect(dialog.getByText(/Indica el motivo/)).toBeVisible();
  const reason = dialog.getByRole("textbox", { name: /Motivo/ });
  await reason.fill("Servicio urgente");
  await inspect(page, "asignacion-sin-tarifa", true, [1440]);
  await page.setViewportSize({ width: 360, height: 900 });
  await reason.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(save).toBeFocused();
  await expect(save).toBeInViewport({ ratio: 1 });
  await inspect(page, "asignacion-sin-tarifa", true, [360]);
  const sent = page.waitForRequest(
    (req) => req.method() === "POST" && req.url().endsWith("/assignment"),
  );
  await dialog.getByRole("button", { name: "Guardar" }).click();
  expect((await sent).postDataJSON().reason).toBe("Servicio urgente");
  await expect(dialog).toBeHidden();
  expect(errors).toEqual([]);
});

test("scrollable assign dialog stays reachable and scrollable by keyboard at 360x640 while saving", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });

  await installMockOperationsBackend(page);

  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route("**/api/apollo/v1/operations/missions/*/assignment", async (route) => {
    if (route.request().method() === "POST") {
      await saveGate;
    }
    await route.fallback();
  });

  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(`/app/operaciones/${SERVICE_1_ID}`);
  await page.getByLabel("Perfil disponible").selectOption(fullOpsMembership.id);
  await expect(page.getByRole("heading", { name: "Operación R-0101" })).toBeVisible();

  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /Proveedor de transporte/i }).check();
  await dialog
    .getByRole("combobox", { name: /Proveedor de transporte/i })
    .selectOption(SUPPLIER_1_ID);

  await dialog.getByRole("button", { name: "Guardar" }).click();
  await expect(dialog.getByRole("button", { name: /Procesando/i })).toBeDisabled();

  const metrics = await dialog.evaluate((el) => ({
    innerWidth: window.innerWidth,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    scrollTop: el.scrollTop,
  }));
  expect(metrics.innerWidth).toBe(360);
  expect(metrics.scrollHeight).toBeGreaterThan(metrics.clientHeight);

  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);

  await page.keyboard.press("Tab");
  await expect(dialog).toBeFocused();
  await page.keyboard.press("PageUp");
  await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press("PageDown");
  await expect.poll(() => dialog.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

  releaseSave();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});
