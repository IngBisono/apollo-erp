import type { Page } from "@playwright/test";
import type { ExcursionRateOption } from "../src/api/excursion-rates-api";
import type { Excursion } from "../src/api/excursions-api";
import type {
  ExcursionReservation,
  ReservationCalendarService,
  ReservationCreate,
  ReservationRevision,
  ReservationServiceOperationalState,
  TransferReservationCreate,
  TransferReservationRevision,
} from "../src/api/reservations-api";
import { voucherDetails } from "../tests/voucher-fixture";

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

export const adminMembership: MembershipFixture = {
  id: "22345678-1234-4123-8123-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 5,
  additional_package: null,
  capabilities: [
    "configuration.manage",
    "reservations.view",
    "reservations.write",
    "reservations.suspend",
    "reservations.cancel",
    "sales.view",
    "finance.view",
    "operations.view",
  ],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

export const salesMembership: MembershipFixture = {
  id: "32345678-1234-4123-8123-123456789abc",
  profile: "sales",
  label: "Ventas",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: 7 },
};

export const AIRPORT_ID = "11111111-1111-4111-8111-111111111111";
export const LODGING_ID = "11111111-1111-4111-8111-111111111122";
const LONG_VOUCHER_ID = "77777777-7777-4777-8777-777777777773";
export const MULTI_ROUTE_ID = "77777777-7777-4777-8777-777777777774";
export const LAST_LONG_VOUCHER_MEMBER = "Acompañante Final 140";
const ZONE_ID = "22222222-2222-4222-8222-222222222221";
export const AGENCY_ID = "33333333-3333-4333-8333-333333333331";
const RATE_ID = "44444444-4444-4444-8444-444444444441";
const RES_ID = "77777777-7777-4777-8777-777777777771";

export async function installMockReservationsBackend(page: Page) {
  let activeMembership: MembershipFixture = adminMembership;
  let reservationsRequestsBySales = 0;
  const voucherIssues: { operation_id: string; expected_revision: number }[] = [];
  const voucherFailures: { status: number; error: { code: string; message: string } }[] = [];
  const directions: string[] = [];
  const revisions: TransferReservationRevision[] = [];
  const statusCommands: { action: string; body: { operation_id: string; reason?: string } }[] = [];
  const restoreCommands: {
    id: string;
    body: {
      operation_id: string;
      expected_revision: number;
      source_revision: number;
      reason?: string;
    };
  }[] = [];
  const operationalOverrides = new Map<string, ReservationServiceOperationalState>();
  let operationalFailure = false;
  const suspendedSchedules = new Map<string, string>();
  const historyByReservation = new Map<
    string,
    {
      operation_id: string;
      entity_id: string;
      actor_user_id: number;
      actor_name: string;
      before: ReturnType<typeof project> | null;
      after: ReturnType<typeof project>;
      restored_from_revision: number | null;
      reason: string | null;
      occurred_at: string;
    }[]
  >();

  const airport = {
    id: AIRPORT_ID,
    type: "airport",
    name: "Aeropuerto Punta Cana",
    iata_code: "PUJ",
    aliases: [],
    access_instructions: null,
    active: true,
    revision: 1,
    zone_assignments: [],
  };
  const hotel = {
    id: LODGING_ID,
    type: "lodging",
    name: "Hotel Sol Bávaro",
    iata_code: null,
    aliases: ["Sol Bávaro"],
    access_instructions: "Recepción principal",
    active: true,
    revision: 1,
    zone_assignments: [{ zone_id: ZONE_ID, starts_on: "2026-01-01", ends_on: null }],
  };
  const zone = { id: ZONE_ID, code: "PUJ-BAV", name: "Bávaro", active: true, revision: 1 };
  const agency = {
    id: AGENCY_ID,
    partner_id: 101,
    active: true,
    revision: 1,
    reference_policy: "required",
    name: "Viajes Caribe",
    email: null,
    phone: null,
    tax_id: "101202303",
    partner_version: "v1",
    partner_status: "available",
    available: true,
  };
  const rateOption = {
    id: RATE_ID,
    revision: 1,
    amount: "55.00",
    charge_unit: "service",
    currency: "USD",
    vehicle: "Van Ejecutiva",
    max_passengers: 6,
  };

  type MockRoute = {
    id: string;
    origin_id: string;
    origin_name: string | null;
    destination_id: string;
    destination_name: string | null;
    kind: "arrival" | "departure";
    mode: "private" | "shared";
    scheduled_at: string;
    business_date: string;
    flight: string | null;
    flight_departure_at?: string | null;
    zone_id: string | null;
    rate_status: "authorized" | "pending";
    rate: typeof rateOption | null;
    total: string | null;
    total_status: "calculated" | "rule_pending" | "rate_pending";
    lead_name?: string | null;
    adults?: number | null;
    children?: number | null;
    infants?: number | null;
  };

  type MockReservationRecord = {
    id: string;
    code: string;
    status: "active" | "suspended" | "cancelled";
    status_reason: string | null;
    type: "transfer";
    branch_id: string | null;
    holder_name: string;
    email: string | null;
    phone: string | null;
    adults: number;
    children: number;
    infants: number;
    members: string[];
    language: string | null;
    public_notes: string | null;
    internal_notes: string | null;
    source: "agency" | "representative" | "office";
    channel: "b2b" | "b2c";
    agency_id: string | null;
    agency_name: string | null;
    contact_id: string | null;
    agency_reference: string | null;
    representative_user_id: number | null;
    revision: number;
    routes: MockRoute[];
  };

  let records: MockReservationRecord[] = [
    {
      id: RES_ID,
      code: "R-0001",
      status: "active",
      status_reason: null,
      type: "transfer",
      branch_id: "puj-01",
      holder_name: "Elena Navarro",
      email: "elena@example.invalid",
      phone: "809-555-0123",
      adults: 2,
      children: 1,
      infants: 0,
      members: ["Marco Navarro"],
      language: "es",
      public_notes: "Cartel en puerta de llegada.",
      internal_notes: "CONFIDENCIAL INTERNO",
      source: "agency",
      channel: "b2b",
      agency_id: AGENCY_ID,
      agency_name: "Viajes Caribe",
      contact_id: null,
      agency_reference: "EXP-100",
      representative_user_id: null,
      revision: 1,
      routes: [
        {
          id: "88888888-8888-4888-8888-888888888881",
          origin_id: AIRPORT_ID,
          origin_name: airport.name,
          destination_id: LODGING_ID,
          destination_name: hotel.name,
          kind: "arrival",
          mode: "private",
          scheduled_at: "2026-12-20T14:30:00-04:00",
          business_date: "2026-12-20",
          flight: "AA 1042",
          zone_id: ZONE_ID,
          rate_status: "authorized",
          rate: rateOption,
          total: "55.00",
          total_status: "calculated",
        },
      ],
    },
    {
      id: "77777777-7777-4777-8777-777777777772",
      code: "R-0002",
      status: "active",
      status_reason: null,
      type: "transfer",
      branch_id: "puj-01",
      holder_name: "Roberto Díaz",
      email: null,
      phone: null,
      adults: 2,
      children: 0,
      infants: 0,
      members: [],
      language: "es",
      public_notes: null,
      internal_notes: "Pendiente asignar tarifa",
      source: "office",
      channel: "b2c",
      agency_id: null,
      agency_name: null,
      contact_id: null,
      agency_reference: null,
      representative_user_id: null,
      revision: 1,
      routes: [
        {
          id: "88888888-8888-4888-8888-888888888882",
          origin_id: AIRPORT_ID,
          origin_name: airport.name,
          destination_id: LODGING_ID,
          destination_name: hotel.name,
          kind: "arrival",
          mode: "shared",
          scheduled_at: "2026-12-21T16:00:00-04:00",
          business_date: "2026-12-21",
          flight: null,
          zone_id: ZONE_ID,
          rate_status: "pending",
          rate: null,
          total: null,
          total_status: "rate_pending",
        },
      ],
    },
    {
      id: LONG_VOUCHER_ID,
      code: "R-0003",
      status: "active",
      status_reason: null,
      type: "transfer",
      branch_id: "puj-01",
      holder_name: "Mateo Jiménez",
      email: "mateo@example.invalid",
      phone: null,
      adults: 141,
      children: 0,
      infants: 0,
      members: Array.from({ length: 140 }, (_, index) =>
        index === 139
          ? LAST_LONG_VOUCHER_MEMBER
          : `Acompañante ${String(index + 1).padStart(3, "0")} Apellido Largo`,
      ),
      language: "es",
      public_notes: Array.from(
        { length: 16 },
        (_, index) =>
          `Indicacion operativa ${index + 1}: Coordinar punto de encuentro en terminal, verificar cartel del titular y confirmar asistencia en recepcion del alojamiento antes del traslado.`,
      ).join(" "),
      internal_notes: "NOTA SECRETA R0003",
      source: "agency",
      channel: "b2b",
      agency_id: AGENCY_ID,
      agency_name: "Viajes Caribe",
      contact_id: null,
      agency_reference: "EXP-300",
      representative_user_id: null,
      revision: 1,
      routes: [
        {
          id: "88888888-8888-4888-8888-888888888883",
          origin_id: AIRPORT_ID,
          origin_name: airport.name,
          destination_id: LODGING_ID,
          destination_name: hotel.name,
          kind: "arrival",
          mode: "private",
          scheduled_at: "2026-12-22T10:00:00-04:00",
          business_date: "2026-12-22",
          flight: "UA 205",
          zone_id: ZONE_ID,
          rate_status: "authorized",
          rate: { ...rateOption, amount: "85.00" },
          total: "85.00",
          total_status: "calculated",
        },
      ],
    },
    {
      id: MULTI_ROUTE_ID,
      code: "R-0004",
      status: "active",
      status_reason: null,
      type: "transfer",
      branch_id: "puj-01",
      holder_name: "Lucía Herrera",
      email: "lucia@example.invalid",
      phone: null,
      adults: 2,
      children: 0,
      infants: 0,
      members: ["Tomás Herrera"],
      language: "es",
      public_notes: "Traslado combinado de llegada.",
      internal_notes: "Nota interna del traslado combinado",
      source: "agency",
      channel: "b2b",
      agency_id: AGENCY_ID,
      agency_name: "Viajes Caribe",
      contact_id: null,
      agency_reference: "EXP-400",
      representative_user_id: null,
      revision: 1,
      routes: [
        {
          id: "88888888-8888-4888-8888-888888888884",
          origin_id: AIRPORT_ID,
          origin_name: airport.name,
          destination_id: LODGING_ID,
          destination_name: hotel.name,
          kind: "arrival",
          mode: "private",
          scheduled_at: "2026-12-23T09:30:00-04:00",
          business_date: "2026-12-23",
          flight: "AA 2100",
          zone_id: ZONE_ID,
          rate_status: "authorized",
          rate: { ...rateOption, amount: "65.00" },
          total: "65.00",
          total_status: "calculated",
        },
        {
          id: "88888888-8888-4888-8888-888888888885",
          origin_id: LODGING_ID,
          origin_name: hotel.name,
          destination_id: AIRPORT_ID,
          destination_name: airport.name,
          kind: "departure",
          lead_name: "Encargada sintética",
          adults: 3,
          children: 0,
          infants: 0,
          mode: "shared",
          scheduled_at: "2026-12-29T15:00:00-04:00",
          business_date: "2026-12-29",
          flight: "IB 6500",
          zone_id: ZONE_ID,
          rate_status: "authorized",
          rate: { ...rateOption, amount: "70.00" },
          total: "70.00",
          total_status: "calculated",
        },
      ],
    },
  ];

  const project = (record: MockReservationRecord) => ({
    ...record,
    routes: record.routes.map((route) => ({
      ...route,
      lead_name: route.lead_name ?? null,
      adults: route.adults ?? null,
      children: route.children ?? null,
      infants: route.infants ?? null,
      effective: {
        lead_name: route.lead_name ?? record.holder_name,
        adults: route.adults ?? record.adults,
        children: route.children ?? record.children,
        infants: route.infants ?? record.infants,
      },
    })),
  });

  const writeRoutes = (
    input: TransferReservationCreate["routes"] | TransferReservationRevision["routes"],
    before: MockRoute[],
  ): MockRoute[] =>
    input.map((item) => {
      const existing = "id" in item ? before.find((route) => route.id === item.id) : undefined;
      const arrival = item.origin_id === AIRPORT_ID;
      const rate =
        item.rate.choice === "keep"
          ? (existing?.rate ?? null)
          : item.rate.choice === "authorized"
            ? rateOption
            : null;
      return {
        ...item,
        id: existing?.id ?? crypto.randomUUID(),
        origin_name: arrival ? airport.name : hotel.name,
        destination_name: arrival ? hotel.name : airport.name,
        kind: arrival ? "arrival" : "departure",
        business_date: item.scheduled_at.slice(0, 10),
        flight: item.flight ?? null,
        flight_departure_at: item.flight_departure_at ?? null,
        zone_id: ZONE_ID,
        rate_status: rate ? "authorized" : "pending",
        total_status: rate ? "calculated" : "rate_pending",
        rate,
        total: rate?.amount ?? null,
      };
    });

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "Content-Type": "application/json" };

    if (
      activeMembership.profile === "sales" &&
      (url.pathname.startsWith("/api/apollo/v1/reservations") ||
        url.pathname.startsWith("/api/apollo/v1/rates/transfers/options"))
    ) {
      reservationsRequestsBySales += 1;
    }

    if (url.pathname === "/api/apollo/v1/session" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: { authenticated: true, csrf_token: "csrf-e2e" } }),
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
            memberships: [adminMembership, salesMembership],
          },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requested = request.headers()["x-apollo-membership"];
      activeMembership = requested === salesMembership.id ? salesMembership : adminMembership;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: activeMembership }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/zones" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [zone], page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/places" && request.method() === "GET") {
      const type = url.searchParams.get("type");
      const data = type === "airport" ? [airport] : type === "lodging" ? [hotel] : [];
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname.startsWith("/api/apollo/v1/catalog/places/") && request.method() === "GET") {
      const id = url.pathname.split("/").pop();
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: id === LODGING_ID ? hotel : airport }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/parties/agencies" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [agency], page: 1, has_more: false }),
      });
      return;
    }

    if (
      url.pathname === `/api/apollo/v1/parties/agencies/${AGENCY_ID}` &&
      request.method() === "GET"
    ) {
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: agency }) });
      return;
    }

    if (url.pathname === `/api/apollo/v1/parties/agencies/${AGENCY_ID}/contacts`) {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [], page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/rates/transfers/options" && request.method() === "GET") {
      directions.push(url.searchParams.get("direction") ?? "");
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [rateOption] }),
      });
      return;
    }

    if (url.pathname.startsWith("/api/apollo/v1/reservations/calendar")) {
      const services = records.flatMap((record) =>
        record.routes.map((item) => ({
          date: item.business_date,
          entry: {
            ...calendarTransfer,
            reservation_id: record.id,
            code: record.code,
            status: record.status,
            holder_name: record.holder_name,
            time: item.scheduled_at.slice(11, 16),
            rate_status: item.rate_status,
            route_id: item.id,
            lead_name: item.lead_name ?? null,
            kind: item.kind,
            mode: item.mode,
            origin_name: item.origin_name,
            destination_name: item.destination_name,
            operational:
              record.status === "active"
                ? calendarTransfer.operational
                : { ...calendarTransfer.operational, mission: "withdrawn" },
          } as ReservationCalendarService,
        })),
      );
      services.push({ date: "2026-12-23", entry: calendarExcursion });
      const date = url.pathname.split("/calendar/")[1];
      if (date) {
        const cancelled = url.searchParams.get("include_cancelled") === "true";
        const data = services
          .filter((item) => item.date === date && (cancelled || item.entry.status !== "cancelled"))
          .map((item) => item.entry)
          .sort((left, right) => left.time.localeCompare(right.time));
        await route.fulfill({ json: { data, page: 1, has_more: false } });
        return;
      }
      const from = url.searchParams.get("date_from") ?? "";
      const to = url.searchParams.get("date_to") ?? "";
      const data = [...new Set(services.map((item) => item.date))]
        .filter((item) => item >= from && item <= to)
        .map((day) => {
          const count = (status: string, type?: string) =>
            services.filter(
              ({ date: on, entry }) =>
                on === day && entry.status === status && (!type || entry.type === type),
            ).length;
          return {
            date: day,
            transfers: count("active", "transfer"),
            excursions: count("active", "excursion"),
            suspended: count("suspended"),
          };
        });
      await route.fulfill({ json: { data } });
      return;
    }

    if (url.pathname === "/api/apollo/v1/reservations" && request.method() === "GET") {
      const searchBy = url.searchParams.get("search_by");
      const text = url.searchParams.get("search")?.toLowerCase() ?? "";
      const destination = url.searchParams.get("search_destination")?.toLowerCase() ?? "";
      const matches = (item: MockReservationRecord) => {
        const on = (value: string | null, wanted = text) =>
          (value ?? "").toLowerCase().includes(wanted);
        if (searchBy === "code") return on(item.code);
        if (searchBy === "holder") return on(item.holder_name);
        if (searchBy === "origin_destination")
          return item.routes.some(
            (leg) => on(leg.origin_name) && on(leg.destination_name, destination),
          );
        return true;
      };
      const rateStatus = url.searchParams.get("rate_status");
      const status = url.searchParams.get("status");
      const filtered = records.filter((item) => {
        if (rateStatus && !item.routes.some((route) => route.rate_status === rateStatus))
          return false;
        if (status && item.status !== status) return false;
        return matches(item);
      });
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: filtered.map(project), page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/reservations" && request.method() === "POST") {
      const body = request.postDataJSON() as TransferReservationCreate;
      const created: MockReservationRecord = {
        ...records[0],
        id: "77777777-7777-4777-8777-777777777799",
        code: "R-0099",
        routes: writeRoutes(body.routes, []),
        holder_name: String(body.holder_name ?? "Nuevo Titular"),
        email: (body.email as string | null) ?? null,
        language: (body.language as string | null) ?? null,
        public_notes: (body.public_notes as string | null) ?? null,
        internal_notes: (body.internal_notes as string | null) ?? null,
      };
      records = [...records, created];
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: project(created) }),
      });
      return;
    }

    if (
      url.pathname === "/api/apollo/v1/reservations/representatives" &&
      request.method() === "GET"
    ) {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [] }),
      });
      return;
    }

    const statusMatch =
      /^\/api\/apollo\/v1\/reservations\/([^/]+)\/(suspend|reactivate|cancel)$/.exec(url.pathname);
    const target = statusMatch && records.find((item) => item.id === statusMatch[1]);
    if (target && request.method() === "POST") {
      const action = statusMatch[2];
      const body = request.postDataJSON();
      const schedule = (routes: { scheduled_at: string }[]) =>
        routes.map((item) => Date.parse(item.scheduled_at)).join();
      statusCommands.push({ action, body });
      if (action === "reactivate" && schedule(body.routes) === suspendedSchedules.get(target.id)) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({
            error: { code: "reschedule_required", message: "Reprogramación requerida." },
          }),
        });
        return;
      }
      if (action === "suspend") suspendedSchedules.set(target.id, schedule(target.routes));
      const updated: MockReservationRecord = {
        ...target,
        revision: target.revision + 1,
        status: action === "suspend" ? "suspended" : action === "cancel" ? "cancelled" : "active",
        status_reason: action === "reactivate" ? null : (body.reason ?? null),
        routes: action === "reactivate" ? writeRoutes(body.routes, target.routes) : target.routes,
      };
      records = records.map((item) => (item.id === updated.id ? updated : item));
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: project(updated) }),
      });
      return;
    }

    const detailMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)$/.exec(url.pathname);
    if (detailMatch && request.method() === "PATCH") {
      const found = records.find((item) => item.id === detailMatch[1]);
      if (found) {
        const body = request.postDataJSON() as TransferReservationRevision;
        revisions.push(body);
        const beforeProjected = project(found);
        const existingHistory = historyByReservation.get(found.id) ?? [
          {
            operation_id: `init-${found.id}`,
            entity_id: found.id,
            actor_user_id: 1,
            actor_name: "Admin",
            before: null,
            after: beforeProjected,
            restored_from_revision: null,
            reason: null,
            occurred_at: "2026-12-19T12:00:00Z",
          },
        ];
        const updated: MockReservationRecord = {
          ...found,
          holder_name: String(body.holder_name ?? found.holder_name),
          email: body.email ?? found.email,
          phone: body.phone ?? found.phone,
          public_notes: body.public_notes ?? found.public_notes,
          internal_notes: body.internal_notes ?? found.internal_notes,
          revision: found.revision + 1,
          routes: writeRoutes(body.routes, found.routes),
        };
        records = records.map((item) => (item.id === updated.id ? updated : item));
        const afterProjected = project(updated);
        historyByReservation.set(found.id, [
          {
            operation_id: body.operation_id,
            entity_id: found.id,
            actor_user_id: 1,
            actor_name: "Admin",
            before: beforeProjected,
            after: afterProjected,
            restored_from_revision: null,
            reason: null,
            occurred_at: "2026-12-20T12:00:00Z",
          },
          ...existingHistory,
        ]);
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: afterProjected }),
        });
        return;
      }
    }
    const restoreMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)\/restore$/.exec(url.pathname);
    if (restoreMatch && request.method() === "POST") {
      const found = records.find((item) => item.id === restoreMatch[1]);
      if (found) {
        const body = request.postDataJSON() as {
          operation_id: string;
          expected_revision: number;
          source_revision: number;
          reason?: string;
        };
        restoreCommands.push({ id: found.id, body });
        const entries = historyByReservation.get(found.id) ?? [];
        const sourceEvent = entries.find((item) => item.after.revision === body.source_revision);
        if (!sourceEvent || body.source_revision >= found.revision) {
          await route.fulfill({
            status: 409,
            headers,
            body: JSON.stringify({
              error: { code: "invalid_restore_source", message: "Revisión inválida." },
            }),
          });
          return;
        }
        const beforeProjected = project(found);
        const restoredSnapshot = sourceEvent.after;
        const updated: MockReservationRecord = {
          ...found,
          holder_name: restoredSnapshot.holder_name,
          email: restoredSnapshot.email,
          phone: restoredSnapshot.phone,
          adults: restoredSnapshot.adults,
          children: restoredSnapshot.children,
          infants: restoredSnapshot.infants,
          members: [...restoredSnapshot.members],
          language: restoredSnapshot.language,
          public_notes: restoredSnapshot.public_notes,
          internal_notes: restoredSnapshot.internal_notes,
          revision: found.revision + 1,
          routes:
            restoredSnapshot.type === "transfer"
              ? restoredSnapshot.routes.map((r) => ({ ...r }))
              : found.routes,
        };
        records = records.map((item) => (item.id === updated.id ? updated : item));
        const afterProjected = project(updated);
        historyByReservation.set(found.id, [
          {
            operation_id: body.operation_id,
            entity_id: found.id,
            actor_user_id: 1,
            actor_name: "Admin",
            before: beforeProjected,
            after: afterProjected,
            restored_from_revision: body.source_revision,
            reason: body.reason ?? null,
            occurred_at: "2026-12-21T12:00:00Z",
          },
          ...entries,
        ]);
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: afterProjected }),
        });
        return;
      }
    }
    if (detailMatch && request.method() === "GET") {
      const found = records.find((item) => item.id === detailMatch[1]);
      if (!found) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found", message: "No encontrada" } }),
        });
        return;
      }
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: project(found) }) });
      return;
    }

    const operationalMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)\/operational-status$/.exec(
      url.pathname,
    );
    if (operationalMatch && request.method() === "GET") {
      if (operationalFailure) {
        await route.fulfill({
          status: 503,
          headers,
          body: JSON.stringify({
            error: { code: "unavailable", message: "Estado operativo no disponible" },
          }),
        });
        return;
      }
      const found = records.find((item) => item.id === operationalMatch[1]);
      if (!found) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found", message: "No encontrada" } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            reservation_id: found.id,
            type: "transfer",
            routes: found.routes.map((routeItem) => ({
              route_id: routeItem.id,
              operational:
                operationalOverrides.get(routeItem.id) ??
                (found.status === "active"
                  ? { mission: "open", planning_status: "unassigned", execution_status: "pending" }
                  : {
                      mission: "withdrawn",
                      planning_status: "unassigned",
                      execution_status: "pending",
                    }),
            })),
          },
        }),
      });
      return;
    }

    const voucherMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)\/voucher$/.exec(url.pathname);
    if (voucherMatch && request.method() === "GET") {
      const found = records.find((item) => item.id === voucherMatch[1]);
      if (!found) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found", message: "No encontrada" } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            ...voucherDetails,
            type: found.type,
            code: found.code,
            status: found.status,
            revision: found.revision,
            holder_name: found.holder_name,
            holder_phone: found.phone,
            holder_email: found.email,
            language: found.language,
            members: found.members,
            adults: found.adults,
            children: found.children,
            infants: found.infants,
            public_notes: found.public_notes,
            agency_name: found.agency_name,
            agency_reference: found.agency_reference,
            routes: found.routes.map((routeItem) => ({
              kind: routeItem.kind,
              mode: routeItem.mode,
              origin_name: routeItem.origin_name,
              origin_zone_name: null,
              destination_name: routeItem.destination_name,
              destination_zone_name: "Zona Costa",
              scheduled_at: routeItem.scheduled_at,
              flight: routeItem.flight,
              flight_departure_at: routeItem.flight_departure_at,
              lead_name: routeItem.lead_name ?? null,
              passengers:
                routeItem.adults == null
                  ? null
                  : {
                      adults: routeItem.adults,
                      children: routeItem.children ?? 0,
                      infants: routeItem.infants ?? 0,
                    },
            })),
          },
        }),
      });
      return;
    }

    const issueMatch =
      /^\/api\/apollo\/v1\/reservations\/([^/]+)\/voucher\/issues(?:\/([^/]+)\/pdf)?$/.exec(
        url.pathname,
      );
    if (issueMatch?.[2]) {
      await route.fulfill({ status: 200, contentType: "application/pdf", body: "%PDF-1.7\n" });
      return;
    }
    if (issueMatch) {
      const input = request.postDataJSON();
      voucherIssues.push(input);
      const failure = voucherFailures.shift();
      await route.fulfill(
        failure
          ? { status: failure.status, headers, body: JSON.stringify({ error: failure.error }) }
          : {
              status: 200,
              headers,
              body: JSON.stringify({
                data: {
                  id: input.operation_id,
                  reservation_id: issueMatch[1],
                  revision: input.expected_revision,
                  issued_at: "2026-12-17T12:00:00+00:00",
                },
              }),
            },
      );
      return;
    }

    const historyMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)\/history$/.exec(url.pathname);
    if (historyMatch && request.method() === "GET") {
      const entries = historyByReservation.get(historyMatch[1]) ?? [];
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: entries, page: 1, has_more: false }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      headers,
      body: JSON.stringify({ error: { code: "not_found", message: "No encontrado" } }),
    });
  });

  return {
    getSalesRequestsCount: () => reservationsRequestsBySales,
    voucherIssues,
    failNextVoucherIssue: (status: number, error: { code: string; message: string }) => {
      voucherFailures.push({ status, error });
    },
    directions,
    revisions,
    statusCommands,
    restoreCommands,
    setRouteOperationalState: (routeId: string, state: ReservationServiceOperationalState) => {
      operationalOverrides.set(routeId, state);
    },
    setOperationalFailure: (fail: boolean) => {
      operationalFailure = fail;
    },
  };
}

export const calendarTransfer = {
  reservation_id: "77777777-7777-4777-8777-777777777771",
  code: "R-0001",
  type: "transfer",
  status: "active",
  holder_name: "Elena Navarro",
  time: "14:30",
  rate_status: "authorized",
  route_id: "88888888-8888-4888-8888-888888888881",
  lead_name: null,
  kind: "arrival",
  mode: "private",
  origin_name: "Aeropuerto Punta Cana",
  destination_name: "Hotel Sol Bávaro",
  operational: { mission: "open", planning_status: "assigned", execution_status: "pending" },
} satisfies ReservationCalendarService;

export const calendarExcursion = {
  reservation_id: "77777777-7777-4777-8777-777777777780",
  code: "R-0080",
  type: "excursion",
  status: "active",
  holder_name: "Marta Rosario",
  time: "08:00",
  rate_status: "pending",
  excursion_name: "Isla Serena",
  shift_name: "Mañana",
  pickup: { time: "07:30", location: "Lobby principal", pending: false },
  operational: { mission: "none", planning_status: null, execution_status: null },
} satisfies ReservationCalendarService;

export const EXCURSION_ID = "a1111111-1111-4111-8111-111111111111";
export const SHIFT_ID = "a1111111-1111-4111-8111-111111111112";
export const SUPPLIERS = [
  { id: "a1111111-1111-4111-8111-111111111113", name: "Operador Mar Azul" },
  { id: "a1111111-1111-4111-8111-111111111114", name: "Operador Costa Clara" },
] as const;
export const EXCURSION_DATE = "2027-02-15";
export const EXCURSION_RESERVATION_ID = "a1111111-1111-4111-8111-111111111115";
export const EXCURSION_NAME = "Isla Serena";
export const EXCURSION_SHIFT = { id: SHIFT_ID, name: "Mañana", departure_time: "08:00" };

export const excursionProduct = {
  id: EXCURSION_ID,
  name: EXCURSION_NAME,
  description: null,
  active: true,
  duration_minutes: 180,
  transport_included: true,
  children_allowed: false,
  infants_allowed: false,
  min_passengers: 1,
  max_passengers: 12,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  seasons: [],
  closed_dates: [],
  shifts: [{ ...EXCURSION_SHIFT, active: true }],
  supplier_ids: SUPPLIERS.map((supplier) => supplier.id),
  suppliers: SUPPLIERS,
  revision: 1,
} satisfies Excursion;

function excursionPickup(supplier: string | null) {
  return supplier === SUPPLIERS[1].id
    ? {
        time: "08:10",
        location: "Entrada exterior",
        instructions: "Espera junto al letrero de recepción.",
      }
    : {
        time: "07:30",
        location: "Lobby principal",
        instructions: "Presenta el voucher al representante.",
      };
}

export const PERSON_RATE_ID = "c1111111-1111-4111-8111-111111111131";
export const UNIT_RATE_ID = "c1111111-1111-4111-8111-111111111132";

type ExcursionRateTerms = Omit<ExcursionRateOption, "quote">;

/** Applies to every shift and leaves infants undeclared. */
export const personExcursionRate: ExcursionRateTerms = {
  id: PERSON_RATE_ID,
  revision: 1,
  shift_id: null,
  charge_unit: "person",
  currency: "USD",
  amount: "95.00",
  child_amount: "50.00",
  infant_amount: null,
  max_passengers: null,
  unit_name: null,
  unit_capacity: null,
};

export const unitExcursionRate: ExcursionRateTerms = {
  ...personExcursionRate,
  id: UNIT_RATE_ID,
  shift_id: SHIFT_ID,
  charge_unit: "unit",
  amount: "120.00",
  child_amount: null,
  unit_name: "Buggy",
  unit_capacity: 2,
};

/** Plays the server: the screen only shows the amounts it receives. */
export function quoteExcursionRate(
  rate: ExcursionRateTerms,
  party: { adults: number; children: number; infants: number; units?: number },
): ExcursionRateOption {
  const line = (
    concept: ExcursionRateOption["quote"]["lines"][number]["concept"],
    quantity: number,
    unit_amount: string | null,
  ) => ({
    concept,
    quantity,
    unit_amount,
    subtotal: unit_amount === null ? null : (Number(unit_amount) * quantity).toFixed(2),
  });
  const people = party.adults + party.children + party.infants;
  const lines =
    rate.charge_unit === "unit"
      ? [
          line(
            "unit",
            Math.max(party.units ?? 0, Math.ceil(people / (rate.unit_capacity ?? 1))),
            rate.amount,
          ),
        ]
      : rate.charge_unit === "group"
        ? [line("group", 1, rate.amount)]
        : [
            line("adult", party.adults, rate.amount),
            line("child", party.children, rate.child_amount),
            line("infant", party.infants, rate.infant_amount),
          ].filter(({ quantity }) => quantity > 0);
  const declared = lines.every(({ subtotal }) => subtotal !== null);
  return {
    ...rate,
    quote: {
      lines,
      total: declared
        ? lines.reduce((sum, { subtotal }) => sum + Number(subtotal), 0).toFixed(2)
        : null,
      total_status: declared ? "calculated" : "rule_pending",
    },
  };
}

export async function installExcursionReservationBackend(page: Page) {
  await installMockReservationsBackend(page);
  type ExcursionWrite = Extract<ReservationCreate | ReservationRevision, { type: "excursion" }>;
  const writes: ExcursionWrite[] = [];
  let rates: readonly ExcursionRateTerms[] = [];
  let rejection: string | undefined;
  let saved: ExcursionReservation | undefined;
  let operationalState: ReservationServiceOperationalState = {
    mission: "open",
    planning_status: "assigned",
    execution_status: "pending",
  };
  let operationalFailure = false;
  let previous: ExcursionReservation | null = null;
  const endpoint = "/api/apollo/v1";
  const prefix = `${endpoint}/reservations`;
  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const respond = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (path === `${endpoint}/excursions`) {
      return respond({ data: [excursionProduct], page: 1, has_more: false });
    }
    if (path === `${endpoint}/excursions/${EXCURSION_ID}`)
      return respond({ data: excursionProduct });
    if (path === `${endpoint}/excursions/${EXCURSION_ID}/availability`) {
      const reasons = Number(url.searchParams.get("children")) > 0 ? ["children_not_allowed"] : [];
      return respond({
        data: {
          excursion_id: EXCURSION_ID,
          date: url.searchParams.get("date"),
          available: reasons.length === 0,
          reasons,
          shifts: [EXCURSION_SHIFT],
        },
      });
    }
    if (path === `${endpoint}/excursions/${EXCURSION_ID}/pickup`) {
      const pickup = excursionPickup(url.searchParams.get("supplier_id"));
      return respond({
        data: {
          pickup_time: pickup.time,
          location: pickup.location,
          instructions: pickup.instructions,
        },
      });
    }
    if (path === `${endpoint}/rates/excursions/options`) {
      const number = (name: string) => Number(url.searchParams.get(name) ?? 0);
      const party = {
        adults: number("adults"),
        children: number("children"),
        infants: number("infants"),
        units: number("units"),
      };
      return respond({ data: rates.map((rate) => quoteExcursionRate(rate, party)) });
    }
    const foundSupplier = SUPPLIERS.find(
      (supplier) => path === `${endpoint}/parties/suppliers/${supplier.id}`,
    );
    if (foundSupplier) return respond({ data: foundSupplier });
    if (
      (path === prefix && request.method() === "POST") ||
      (path === `${prefix}/${EXCURSION_RESERVATION_ID}` && request.method() === "PATCH")
    ) {
      const command = request.postDataJSON() as ReservationCreate | ReservationRevision;
      if (command.type !== "excursion") return route.fallback();
      if (rejection) {
        const code = rejection;
        rejection = undefined;
        return respond({ error: { code } }, 409);
      }
      writes.push(command);
      previous = saved ?? null;
      const input = command.excursion;
      const pickup = input.lodging_id && excursionPickup(input.supplier_id ?? null);
      const configuredTime = pickup ? pickup.time : null;
      const configuredLocation = pickup ? pickup.location : null;
      const { operation_id: _operation, expected_revision, ...header } = command;
      const choice = input.rate;
      const chosen =
        choice.choice === "authorized" ? rates.find((rate) => rate.id === choice.id) : undefined;
      const units = choice.choice === "authorized" ? choice.units : undefined;
      const frozen = chosen && quoteExcursionRate(chosen, { ...header, units });
      const { shift_id: _shift, quote, ...terms } = frozen ?? {};
      const price: Pick<
        ExcursionReservation["excursion"],
        "rate_status" | "rate" | "lines" | "total" | "total_status"
      > =
        choice.choice === "keep" && saved
          ? saved.excursion
          : quote
            ? {
                rate_status: "authorized",
                rate: {
                  ...(terms as Omit<ExcursionRateOption, "quote" | "shift_id">),
                  units: chosen?.charge_unit === "unit" ? (quote.lines[0]?.quantity ?? null) : null,
                },
                ...quote,
              }
            : {
                rate_status: "pending",
                rate: null,
                lines: [],
                total: null,
                total_status: "rate_pending",
              };
      const { rate_status, rate, lines, total, total_status } = price;
      saved = {
        ...header,
        id: EXCURSION_RESERVATION_ID,
        code: "R-EX-001",
        status: "active",
        status_reason: null,
        branch_id: null,
        revision: expected_revision + 1,
        email: header.email ?? null,
        phone: header.phone ?? null,
        language: header.language ?? null,
        members: header.members ?? [],
        public_notes: header.public_notes ?? null,
        internal_notes: header.internal_notes ?? null,
        channel: command.source === "agency" ? "b2b" : "b2c",
        agency_id: command.source === "agency" ? command.agency_id : null,
        agency_name: command.source === "agency" ? "Viajes Caribe" : null,
        contact_id: command.source === "agency" ? (command.contact_id ?? null) : null,
        agency_reference: command.source === "agency" ? (command.agency_reference ?? null) : null,
        representative_user_id:
          command.source === "representative" ? command.representative_user_id : null,
        excursion: {
          excursion_id: input.excursion_id,
          service_date: input.service_date,
          excursion_name: EXCURSION_NAME,
          shift_id: input.shift_id,
          shift_name: EXCURSION_SHIFT.name,
          shift_time: EXCURSION_SHIFT.departure_time,
          lodging_id: input.lodging_id ?? null,
          supplier_id: input.supplier_id ?? null,
          details: input.details ?? null,
          rate_status,
          rate,
          lines,
          total,
          total_status,
          pickup: {
            time: input.pickup.time ?? configuredTime,
            location: input.pickup.location ?? configuredLocation,
            instructions: pickup ? pickup.instructions : null,
            pending:
              !(input.pickup.time ?? configuredTime) ||
              !(input.pickup.location ?? configuredLocation),
            configuration_id: null,
            configuration_revision: null,
            configured_time: configuredTime,
            configured_location: configuredLocation,
            time_overridden: input.pickup.time !== null,
            location_overridden: input.pickup.location !== null,
          },
        },
      };
      return respond({ data: saved }, request.method() === "POST" ? 201 : 200);
    }
    if (saved && path === prefix && url.searchParams.get("type") === "excursion") {
      return respond({ data: [saved], page: 1, has_more: false });
    }
    if (saved && path === `${prefix}/${saved.id}`) return respond({ data: saved });
    if (saved && path === `${prefix}/${saved.id}/history`) {
      return respond({
        data: [
          {
            before: previous,
            after: saved,
            operation_id: writes.at(-1)?.operation_id,
            entity_id: saved.id,
            actor_user_id: 1,
            actor_name: "Admin",
            occurred_at: "2027-02-14T11:00:00Z",
          },
        ],
        page: 1,
        has_more: false,
      });
    }
    if (saved && path === `${prefix}/${saved.id}/operational-status`) {
      if (operationalFailure) {
        return respond(
          { error: { code: "unavailable", message: "Estado operativo no disponible" } },
          503,
        );
      }
      return respond({
        data: {
          reservation_id: saved.id,
          type: "excursion",
          operational: operationalState,
        },
      });
    }
    if (saved && path === `${prefix}/${saved.id}/voucher`) {
      const {
        code,
        status,
        revision,
        holder_name,
        adults,
        children,
        infants,
        members,
        agency_name,
        agency_reference,
        public_notes,
      } = saved;
      const { excursion_name, service_date, shift_name, shift_time, pickup } = saved.excursion;
      return respond({
        data: {
          ...voucherDetails,
          type: "excursion",
          code,
          status,
          revision,
          holder_name,
          holder_phone: saved.phone,
          holder_email: saved.email,
          language: saved.language,
          adults,
          children,
          infants,
          members,
          agency_name,
          agency_reference,
          public_notes,
          excursion: {
            excursion_name,
            service_date,
            shift_name,
            shift_time,
            pickup: {
              time: pickup.time,
              location: pickup.location,
              zone_name: "Zona Costa",
              instructions: pickup.instructions,
              pending: pickup.pending,
            },
            seller: { representative_name: "Usuario Sintético", ticket_number: null },
          },
        },
      });
    }
    return route.fallback();
  });
  return {
    writes,
    setRates: (next: readonly ExcursionRateTerms[]) => {
      rates = next;
    },
    rejectNextWrite: (code: string) => {
      rejection = code;
    },
    setOperationalState: (next: ReservationServiceOperationalState) => {
      operationalState = next;
    },
    setOperationalFailure: (fail: boolean) => {
      operationalFailure = fail;
    },
  };
}
