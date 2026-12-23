import type { Page } from "@playwright/test";
import type {
  TransferReservationCreate,
  TransferReservationRevision,
} from "../src/api/reservations-api";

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
  const directions: string[] = [];
  const revisions: TransferReservationRevision[] = [];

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

    if (url.pathname === "/api/apollo/v1/reservations" && request.method() === "GET") {
      const rateStatus = url.searchParams.get("rate_status");
      const holder = url.searchParams.get("holder")?.toLowerCase();
      const filtered = records.filter((item) => {
        if (rateStatus && !item.routes.some((route) => route.rate_status === rateStatus))
          return false;
        if (holder && !item.holder_name.toLowerCase().includes(holder)) return false;
        return true;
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

    const detailMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)$/.exec(url.pathname);
    if (detailMatch && request.method() === "PATCH") {
      const found = records.find((item) => item.id === detailMatch[1]);
      if (found) {
        const body = request.postDataJSON() as TransferReservationRevision;
        revisions.push(body);
        const updated = {
          ...found,
          revision: found.revision + 1,
          routes: writeRoutes(body.routes, found.routes),
        };
        records = records.map((item) => (item.id === updated.id ? updated : item));
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: project(updated) }),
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
            type: found.type,
            code: found.code,
            revision: found.revision,
            holder_name: found.holder_name,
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
              destination_name: routeItem.destination_name,
              scheduled_at: routeItem.scheduled_at,
              flight: routeItem.flight,
            })),
          },
        }),
      });
      return;
    }

    const historyMatch = /^\/api\/apollo\/v1\/reservations\/([^/]+)\/history$/.exec(url.pathname);
    if (historyMatch && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [], page: 1, has_more: false }),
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
    directions,
    revisions,
  };
}
