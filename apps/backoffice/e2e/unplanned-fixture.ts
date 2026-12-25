import type { CatalogPlace } from "../src/api/catalog-api";
import type { Membership } from "../src/api/identity-response";
import type {
  OperationAssignInput,
  OperationMissionEvent,
  OperationRegularizationEvent,
  OperationRegularizationInput,
  OperationTransferService,
  OperationTransitionInput,
  OperationUnplannedService,
  OperationUnplannedServiceInput,
  OperationUnregularizedService,
} from "../src/api/operations-api";
import { dayPage } from "./day-page";

/** Synthetic backend with the published rules, shared by the unit and the browser tests. */

export const NOW = "2026-12-20T14:15:00-04:00";
export const TODAY = "2026-12-20";
export const AIRPORT_ID = "11111111-1111-4111-8111-111111111111";
export const HOTEL_ID = "11111111-1111-4111-8111-111111111122";
export const DRIVER_ID = "11111111-1111-4111-8111-000000000001";
export const VEHICLE_ID = "22222222-2222-4222-8222-000000000001";
export const GO_SHOW_ID = "aaaa7777-7777-4777-8777-777777777701";
export const ROUTE_ID = "dddd1111-1111-4111-8111-111111111111";
export const RESERVATION_ID = "cccc1111-1111-4111-8111-111111111111";

export const opsMembership: Membership = {
  id: "90000000-0000-4000-8000-000000000001",
  profile: "operations",
  label: "Operaciones Punta Cana",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["operations.view", "operations.dispatch", "operations.transition"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const syntheticStops: OperationTransferService["stops"] = [
  {
    id: "ffff0001-0001-4001-8001-000000000001",
    position: 1,
    stop_type: "pickup",
    place_name: "Aeropuerto Punta Cana",
  },
  {
    id: "ffff0001-0001-4001-8001-000000000002",
    position: 2,
    stop_type: "dropoff",
    place_name: "Hotel Sol Bávaro",
  },
];

const places: readonly CatalogPlace[] = [
  { id: AIRPORT_ID, name: "Aeropuerto Punta Cana", type: "airport" as const, iata_code: "PUJ" },
  { id: HOTEL_ID, name: "Hotel Sol Bávaro", type: "lodging" as const, iata_code: null },
].map((place) => ({
  ...place,
  active: true,
  aliases: [],
  access_instructions: null,
  revision: 1,
  zone_assignments: [],
}));

export function reservationService(
  overrides: Partial<OperationTransferService> = {},
): OperationTransferService {
  return {
    id: "aaaa1111-1111-4111-8111-111111111111",
    mission_id: "bbbb1111-1111-4111-8111-111111111111",
    revision: 1,
    reservation_id: RESERVATION_ID,
    type: "transfer",
    origin: "reservation",
    unplanned: null,
    route_id: ROUTE_ID,
    branch_id: "puj-01",
    code: "R-0101",
    kind: "arrival",
    lead_name: "Mateo Santana",
    holder_name: "Mateo Santana",
    closed: false,
    closed_cause: null,
    adults: 3,
    children: 0,
    infants: 0,
    language: "es",
    phone: null,
    flight: "AA 1042",
    mode: "private",
    origin_name: "Aeropuerto Punta Cana",
    destination_name: "Hotel Sol Bávaro",
    scheduled_at: "2026-12-20T15:00:00-04:00",
    business_date: TODAY,
    public_notes: null,
    internal_notes: null,
    planning_status: "unassigned",
    execution_status: "pending",
    no_show: null,
    route_changed: false,
    assignment: null,
    stops: syntheticStops,
    attention: ["unassigned"],
    as_of: NOW,
    ...overrides,
  };
}

export function goShowService(
  overrides: Partial<Omit<OperationUnregularizedService, "unplanned">> & {
    regularization?: OperationUnplannedService["unplanned"]["regularization"];
  } = {},
): OperationUnregularizedService {
  const { regularization, ...fields } = overrides;
  return {
    id: GO_SHOW_ID,
    mission_id: "bbbb7777-7777-4777-8777-777777777701",
    revision: 7,
    reservation_id: null,
    type: "transfer",
    origin: "go_show",
    route_id: null,
    branch_id: "puj-01",
    code: null,
    kind: "arrival",
    lead_name: "Pasajera Sintética",
    holder_name: null,
    closed: false,
    closed_cause: null,
    adults: 2,
    children: 0,
    infants: 0,
    language: "es",
    phone: "+1 809 555 0101",
    flight: null,
    mode: "private",
    origin_name: "Aeropuerto Punta Cana",
    destination_name: "Hotel Sol Bávaro",
    scheduled_at: "2026-12-20T14:00:00-04:00",
    business_date: TODAY,
    public_notes: null,
    internal_notes: "Espera en la puerta 3",
    planning_status: "unassigned",
    execution_status: "pending",
    no_show: null,
    route_changed: false,
    assignment: null,
    stops: syntheticStops,
    attention: ["unassigned", "unregularized"],
    as_of: NOW,
    ...fields,
    unplanned: {
      declared: {
        lead_name: "Pasajera Sintética",
        adults: 2,
        children: 0,
        infants: 0,
        origin_name: "Aeropuerto Punta Cana",
        destination_name: "Hotel Sol Bávaro",
        scheduled_at: "2026-12-20T14:00:00-04:00",
        mode: "private",
        flight: null,
        phone: "+1 809 555 0101",
        language: "es",
        internal_note: "Espera en la puerta 3",
      },
      declared_applies: false,
      differences: [],
      claimed_agency: { name: "Agencia Declarada", verified: false },
      authorization: { authorized_by: "Supervisión de turno", reason: "Vuelo ya en pista" },
      evidence: { available: true, kinds: ["voucher", "verbal"], note: "Voucher en papel" },
      regularization: regularization ?? { status: "pending", resolution: null, revision: 1 },
    },
  };
}

/** An assigned transfer whose reservation no longer says what was dispatched. */
export const assignedToReview = {
  planning_status: "assigned" as const,
  route_changed: true,
  assignment: {
    kind: "own" as const,
    driver_id: DRIVER_ID,
    vehicle_id: VEHICLE_ID,
    driver_name: "Luis Soto",
    vehicle_label: "Van 04",
  },
  attention: ["route_changed" as const],
};

/** Mission history, newest first: the assignment and then what the reservation changed. */
export function routeChangedHistory(
  service: { mission_id: string; revision: number },
  changedFields: OperationMissionEvent["changed_fields"],
): OperationMissionEvent[] {
  const state = (revision: number, routeChanged: boolean) => ({
    closed: false,
    planning_status: "assigned" as const,
    execution_status: "pending" as const,
    route_changed: routeChanged,
    assignment: null,
    revision,
  });
  const event = {
    mission_id: service.mission_id,
    actor_user_id: 7,
    actor_name: "Reservas RD",
    reason: null,
    evidence: null,
  };
  return [
    {
      ...event,
      operation_id: "cccc0000-0000-4000-8000-000000000002",
      event_type: "route_changed",
      changed_fields: changedFields,
      before: state(service.revision - 1, false),
      after: state(service.revision, true),
      occurred_at: "2026-12-20T17:40:00Z",
    },
    {
      ...event,
      operation_id: "cccc0000-0000-4000-8000-000000000001",
      event_type: "assigned",
      changed_fields: [],
      before: state(service.revision - 2, false),
      after: state(service.revision - 1, false),
      occurred_at: "2026-12-20T17:10:00Z",
    },
  ];
}

export type RecordedRequest = { method: string; path: string; search: string; body: unknown };
type Reply = { status: number; body: unknown };
type Failure = { path: RegExp; reply?: Reply; before?: () => void };

export function createUnplannedBackend(options: {
  membership?: Membership;
  services?: (OperationTransferService | OperationUnplannedService)[];
  pageSize?: number;
  missionEvents?: Readonly<Record<string, readonly OperationMissionEvent[]>>;
}) {
  const membership = options.membership ?? opsMembership;
  const pageSize = options.pageSize ?? 50;
  const services = new Map((options.services ?? []).map((service) => [service.id, service]));
  const history = new Map<string, OperationRegularizationEvent[]>();
  const applied = new Set<string>();
  const requests: RecordedRequest[] = [];
  const failures: Failure[] = [];

  const ok = (data: unknown): Reply => ({ status: 200, body: { data } });
  const fail = (status: number, code: string): Reply => ({ status, body: { error: { code } } });
  const paged = (rows: readonly unknown[], search: URLSearchParams): Reply => {
    const page = Number(search.get("page") ?? 1);
    return {
      status: 200,
      body: {
        data: rows.slice((page - 1) * pageSize, page * pageSize),
        page,
        has_more: rows.length > page * pageSize,
        as_of: NOW,
      },
    };
  };
  const unplanned = (id: string) => {
    const service = services.get(id);
    return service?.unplanned ? service : undefined;
  };
  const record = (
    service: OperationUnplannedService,
    operationId: string,
    reason: string,
    before: OperationRegularizationEvent["before"],
  ) => {
    const { status, resolution, revision } = service.unplanned.regularization;
    history.set(service.id, [
      {
        operation_id: operationId,
        actor_user_id: 7,
        actor_name: "Despacho RD",
        reason,
        before,
        after: {
          status,
          resolution,
          revision,
          route_id: service.route_id,
          reservation_id: service.reservation_id,
        },
        occurred_at: "2026-12-20T18:20:00Z",
      },
      ...(history.get(service.id) ?? []),
    ]);
  };

  for (const service of services.values()) {
    if (!service.unplanned) continue;
    history.set(service.id, [
      {
        operation_id: service.id,
        actor_user_id: 7,
        actor_name: "Despacho RD",
        reason: service.unplanned.authorization.reason,
        before: null,
        after: {
          status: "pending",
          resolution: null,
          revision: 1,
          route_id: null,
          reservation_id: null,
        },
        occurred_at: "2026-12-20T18:05:00Z",
      },
    ]);
  }

  function register(input: OperationUnplannedServiceInput): Reply {
    if (!services.has(input.operation_id)) {
      const name = (id: string) => places.find((place) => place.id === id)?.name ?? null;
      const base = goShowService({
        id: input.operation_id,
        mission_id: "bbbb7777-7777-4777-8777-777777777799",
        revision: 1,
        origin: input.origin,
        lead_name: input.lead_name,
        adults: input.adults,
        children: input.children,
        infants: input.infants,
        phone: input.phone,
        language: input.language,
        flight: input.flight,
        internal_notes: input.internal_note,
        origin_name: name(input.origin_id),
        destination_name: name(input.destination_id),
        scheduled_at: input.scheduled_at,
        business_date: input.scheduled_at.slice(0, 10),
      });
      const service: OperationUnplannedService = {
        ...base,
        unplanned: {
          ...base.unplanned,
          declared: {
            lead_name: input.lead_name,
            adults: input.adults,
            children: input.children,
            infants: input.infants,
            origin_name: base.origin_name,
            destination_name: base.destination_name,
            scheduled_at: input.scheduled_at,
            mode: input.mode,
            flight: input.flight,
            phone: input.phone,
            language: input.language,
            internal_note: input.internal_note,
          },
          claimed_agency: input.claimed_agency_name
            ? { name: input.claimed_agency_name, verified: false }
            : null,
          authorization: {
            authorized_by: input.authorized_by,
            reason: input.authorization_reason,
          },
          evidence: input.evidence,
        },
      };
      services.set(service.id, service);
      record(service, input.operation_id, input.authorization_reason, null);
    }
    return ok(services.get(input.operation_id));
  }

  function regularize(id: string, input: OperationRegularizationInput): Reply {
    const service = unplanned(id);
    if (!service?.unplanned) return fail(404, "not_found");
    if (applied.has(input.operation_id)) return ok(service);
    const { regularization, declared } = service.unplanned;
    if (input.expected_revision !== regularization.revision) return fail(409, "conflict");
    const before = {
      status: regularization.status,
      resolution: regularization.resolution,
      revision: regularization.revision,
      route_id: service.route_id,
      reservation_id: service.reservation_id,
    };
    const nextRegularization = {
      status: input.target_status,
      resolution: input.target_status === "rejected" ? input.resolution : null,
      revision: regularization.revision + 1,
    };
    let next: OperationUnplannedService;
    if (input.target_status === "regularized") {
      const route = [...services.values()].find(
        (item): item is OperationTransferService =>
          item.origin === "reservation" && item.route_id === input.route_id,
      );
      if (!route) return fail(422, "validation_failed");
      if (route.closed || route.planning_status !== "unassigned") {
        return fail(409, "route_not_linkable");
      }
      services.set(route.id, { ...route, closed: true, closed_cause: "unplanned_linked" });
      next = {
        ...service,
        closed_cause: null,
        code: route.code,
        holder_name: route.holder_name,
        reservation_id: route.reservation_id,
        route_id: route.route_id,
        adults: route.adults,
        scheduled_at: route.scheduled_at,
        attention: [],
        unplanned: {
          ...service.unplanned,
          differences: ["scheduled_at", "passengers"],
          regularization: nextRegularization,
        },
      };
    } else {
      for (const [key, item] of services) {
        if (item.closed_cause === "unplanned_linked" && item.route_id === service.route_id) {
          services.set(key, { ...item, closed: false, closed_cause: null });
        }
      }
      const withdrawn =
        input.target_status === "rejected" && service.execution_status === "pending";
      next = {
        ...service,
        closed: withdrawn,
        closed_cause: withdrawn ? "unplanned_rejected" : null,
        code: null,
        holder_name: null,
        reservation_id: null,
        route_id: null,
        public_notes: null,
        adults: declared.adults,
        scheduled_at: declared.scheduled_at,
        attention: input.target_status === "rejected" ? [] : ["unregularized"],
        unplanned: {
          ...service.unplanned,
          differences: [],
          regularization: nextRegularization,
        },
      };
    }
    applied.add(input.operation_id);
    services.set(id, next);
    record(next, input.operation_id, input.reason, before);
    return ok(next);
  }

  function updateMission(missionId: string, body: unknown): Reply {
    const service = [...services.values()].find((item) => item.mission_id === missionId);
    if (!service) return fail(404, "not_found");
    const command = body as Partial<OperationAssignInput & OperationTransitionInput>;
    const next = { ...service, revision: service.revision + 1 };
    if (command.target_status) {
      next.execution_status = command.target_status;
      if (next.unplanned) {
        next.unplanned = {
          ...next.unplanned,
          declared_applies: command.target_status !== "pending",
        };
      }
    } else if (command.assignment?.kind === "own") {
      const own = command.assignment as {
        driver_id?: string;
        vehicle_id?: string;
        driver_name?: string;
        vehicle_label?: string;
      };
      next.planning_status = "assigned";
      next.assignment = {
        kind: "own",
        ...(own.driver_id ? { driver_id: own.driver_id } : {}),
        ...(own.vehicle_id ? { vehicle_id: own.vehicle_id } : {}),
        driver_name: own.driver_name ?? "Luis Soto",
        vehicle_label: own.vehicle_label ?? "Van 04",
      };
    }
    services.set(service.id, next as typeof service);
    return ok(next);
  }

  function route(method: string, path: string, search: URLSearchParams, body: unknown): Reply {
    if (path === "/session") return ok({ authenticated: true, csrf_token: "csrf-synth" });
    if (path === "/identity") {
      return ok({ user_id: 7, operator_id: "alcega-rd", memberships: [membership] });
    }
    if (path === "/identity/context") return ok(membership);
    if (path === "/catalog/places") {
      return paged(
        places.filter((place) => place.type === search.get("type")),
        search,
      );
    }
    if (path.startsWith("/catalog/places/")) {
      return ok(places.find((place) => path.endsWith(place.id)));
    }
    if (path === "/operations/unplanned-services") {
      if (method === "POST") return register(body as OperationUnplannedServiceInput);
      const status = search.get("regularization_status");
      const rank = (service: OperationTransferService | OperationUnplannedService) =>
        ["pending", "investigating"].includes(service.unplanned?.regularization.status ?? "")
          ? 0
          : 1;
      return paged(
        [...services.values()]
          .filter(
            (service) =>
              service.unplanned && (!status || service.unplanned.regularization.status === status),
          )
          .sort((a, b) => rank(a) - rank(b) || a.scheduled_at.localeCompare(b.scheduled_at)),
        search,
      );
    }
    const regularization = /^\/operations\/unplanned-services\/([^/]+)\/regularization$/.exec(path);
    if (regularization?.[1]) {
      return regularize(regularization[1], body as OperationRegularizationInput);
    }
    const events = /^\/operations\/unplanned-services\/([^/]+)\/regularization-events$/.exec(path);
    if (events?.[1]) return paged(history.get(events[1]) ?? [], search);
    if (path === "/operations/services") {
      const day = [...services.values()]
        .filter(
          (service) =>
            service.closed === (search.get("closed") === "true") &&
            service.business_date === search.get("date"),
        )
        .sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
      const rows = day.filter((service) =>
        (["type", "planning_status", "execution_status"] as const).every(
          (key) => !search.get(key) || service[key] === search.get(key),
        ),
      );
      return { status: 200, body: dayPage(day, rows, search, NOW, pageSize) };
    }
    if (path === "/operations/suppliers") return ok([]);
    const missionEvents = /^\/operations\/services\/([^/]+)\/events$/.exec(path);
    if (missionEvents?.[1]) {
      return paged(options.missionEvents?.[missionEvents[1]] ?? [], search);
    }
    const resources = /^\/operations\/missions\/([^/]+)\/resources$/.exec(path);
    if (resources?.[1]) {
      const service = [...services.values()].find((item) => item.mission_id === resources[1]);
      return ok({
        mission_id: resources[1],
        revision: service?.revision ?? 1,
        scheduled_at: service?.scheduled_at ?? NOW,
        passengers: service ? service.adults + service.children + service.infants : 2,
        overlap_minutes: 60,
        drivers: [
          {
            id: DRIVER_ID,
            name: "Luis Soto",
            languages: ["es", "en"],
            eligibility: "eligible",
            reasons: [],
            warnings: [],
          },
        ],
        vehicles: [
          {
            id: VEHICLE_ID,
            name: "Van 04",
            plate: "P-401",
            vehicle_type: "van",
            passenger_capacity: 12,
            luggage_capacity: 12,
            eligibility: "eligible",
            reasons: [],
            warnings: [],
          },
        ],
      });
    }
    const detail = /^\/operations\/services\/([^/]+)$/.exec(path);
    if (detail?.[1]) {
      const service = services.get(detail[1]);
      return service ? ok(service) : fail(404, "not_found");
    }
    const mission = /^\/operations\/missions\/([^/]+)\/(?:assignment|transitions)$/.exec(path);
    if (mission?.[1]) return updateMission(mission[1], body);
    return fail(404, "not_found");
  }

  return {
    services,
    requests,
    writes: (path: RegExp) =>
      requests.filter((request) => request.method === "POST" && path.test(request.path)),
    /** The next write to that path fails; without a reply it is applied but its answer is lost. */
    failNext: (path: RegExp, reply?: { status: number; code: string }, before?: () => void) =>
      failures.push({
        path,
        reply: reply ? fail(reply.status, reply.code) : undefined,
        before,
      }),
    handle(method: string, url: URL, body: unknown): Reply {
      const path = url.pathname.replace("/api/apollo/v1", "");
      requests.push({ method, path, search: url.search, body });
      const index = failures.findIndex((item) => method === "POST" && item.path.test(path));
      if (index < 0) return route(method, path, url.searchParams, body);
      const [failure] = failures.splice(index, 1);
      failure?.before?.();
      if (failure?.reply) return failure.reply;
      route(method, path, url.searchParams, body);
      return fail(503, "unavailable");
    },
  };
}

export type UnplannedBackend = ReturnType<typeof createUnplannedBackend>;
