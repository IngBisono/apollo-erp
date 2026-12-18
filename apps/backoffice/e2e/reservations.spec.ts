import { inflateSync } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

function decodeUtf16BeHex(hex: string): string {
  const bytes = Buffer.from(hex, "hex");
  let result = "";
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    result += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return result;
}

function parseToUnicodeCMap(cmapText: string): Map<string, string> {
  const map = new Map<string, string>();
  const charBlocks = cmapText.matchAll(/beginbfchar([\s\S]*?)endbfchar/g);
  for (const block of charBlocks) {
    for (const entry of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(entry[1].toUpperCase(), decodeUtf16BeHex(entry[2]));
    }
  }
  const rangeBlocks = cmapText.matchAll(/beginbfrange([\s\S]*?)endbfrange/g);
  for (const block of rangeBlocks) {
    const lines = block[1].split(/\r?\n/);
    for (const line of lines) {
      const simple = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/.exec(line);
      if (simple) {
        const start = Number.parseInt(simple[1], 16);
        const end = Number.parseInt(simple[2], 16);
        let target = Number.parseInt(simple[3], 16);
        const width = simple[1].length;
        for (let cid = start; cid <= end; cid += 1) {
          map.set(cid.toString(16).toUpperCase().padStart(width, "0"), String.fromCharCode(target));
          target += 1;
        }
        continue;
      }
      const arrayMatch = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([^\]]+)\]/.exec(line);
      if (arrayMatch) {
        const start = Number.parseInt(arrayMatch[1], 16);
        const width = arrayMatch[1].length;
        const targets = [...arrayMatch[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
        targets.forEach((t, idx) => {
          map.set(
            (start + idx).toString(16).toUpperCase().padStart(width, "0"),
            decodeUtf16BeHex(t[1]),
          );
        });
      }
    }
  }
  return map;
}

function inspectGeneratedPdf(pdfBuffer: Buffer): { pageCount: number; text: string } {
  const raw = pdfBuffer.toString("latin1");
  const objHeaderRe = /(\d+)\s+0\s+obj\b([\s\S]*?)endobj/g;
  const objects = new Map<number, { header: string; inflated: string }>();

  for (const match of raw.matchAll(objHeaderRe)) {
    const objId = Number.parseInt(match[1], 10);
    const body = match[2];
    let inflated = "";
    const streamMarker = body.indexOf("stream");
    const endStreamMarker = body.lastIndexOf("endstream");
    if (streamMarker !== -1 && endStreamMarker > streamMarker) {
      let dataStart = streamMarker + "stream".length;
      if (body[dataStart] === "\r" && body[dataStart + 1] === "\n") {
        dataStart += 2;
      } else if (body[dataStart] === "\n") {
        dataStart += 1;
      }
      const objOffsetInRaw = (match.index ?? 0) + match[0].indexOf(body);
      const streamBytes = pdfBuffer.subarray(
        objOffsetInRaw + dataStart,
        objOffsetInRaw + endStreamMarker,
      );
      if (body.includes("/FlateDecode")) {
        try {
          inflated = inflateSync(streamBytes).toString("latin1");
        } catch {
          inflated = streamBytes.toString("latin1");
        }
      } else {
        inflated = streamBytes.toString("latin1");
      }
    }
    objects.set(objId, { header: body, inflated });
  }

  const cmapsByObjId = new Map<number, Map<string, string>>();
  for (const [objId, obj] of objects) {
    if (obj.inflated.includes("beginbfchar") || obj.inflated.includes("beginbfrange")) {
      cmapsByObjId.set(objId, parseToUnicodeCMap(obj.inflated));
    }
  }

  const fontObjToCMap = new Map<number, Map<string, string>>();
  for (const [objId, obj] of objects) {
    const toUni = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(obj.header);
    if (toUni) {
      const cmap = cmapsByObjId.get(Number.parseInt(toUni[1], 10));
      if (cmap) fontObjToCMap.set(objId, cmap);
    }
  }

  const pageObjects = [...objects.values()].filter((obj) =>
    /\/Type\s*\/Page\b(?!s)/.test(obj.header),
  );
  const chunks: string[] = [];

  for (const pageObj of pageObjects) {
    const fontAliases = new Map<string, Map<string, string>>();
    for (const fontRef of pageObj.header.matchAll(/\/(F\d+)\s+(\d+)\s+0\s+R/g)) {
      const cmap = fontObjToCMap.get(Number.parseInt(fontRef[2], 10));
      if (cmap) fontAliases.set(fontRef[1], cmap);
    }
    const contentIds: number[] = [];
    const singleContent = /\/Contents\s+(\d+)\s+0\s+R/.exec(pageObj.header);
    if (singleContent) {
      contentIds.push(Number.parseInt(singleContent[1], 10));
    } else {
      const multiContent = /\/Contents\s*\[([^\]]+)\]/.exec(pageObj.header);
      if (multiContent) {
        for (const ref of multiContent[1].matchAll(/(\d+)\s+0\s+R/g)) {
          contentIds.push(Number.parseInt(ref[1], 10));
        }
      }
    }

    for (const cid of contentIds) {
      const content = objects.get(cid)?.inflated ?? "";
      let activeCMap: Map<string, string> | undefined;
      for (const token of content.matchAll(
        /\/(F\d+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>|\(([^()]*)\)/g,
      )) {
        if (token[1]) {
          activeCMap = fontAliases.get(token[1]);
        } else if (token[2] && activeCMap) {
          const hex = token[2].toUpperCase();
          for (let i = 0; i + 4 <= hex.length; i += 4) {
            chunks.push(activeCMap.get(hex.slice(i, i + 4)) ?? "");
          }
        } else if (token[3]) {
          chunks.push(token[3]);
        }
      }
      chunks.push("\n");
    }
  }

  return {
    pageCount: pageObjects.length,
    text: chunks.join("").replace(/\s+/g, " "),
  };
}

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

const adminMembership: MembershipFixture = {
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

const salesMembership: MembershipFixture = {
  id: "32345678-1234-4123-8123-123456789abc",
  profile: "sales",
  label: "Ventas",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: 7 },
};

const AIRPORT_ID = "11111111-1111-4111-8111-111111111111";
const LODGING_ID = "11111111-1111-4111-8111-111111111122";
const LONG_VOUCHER_ID = "77777777-7777-4777-8777-777777777773";
const MULTI_ROUTE_ID = "77777777-7777-4777-8777-777777777774";
const LAST_LONG_VOUCHER_MEMBER = "Acompañante Final 140";
const ZONE_ID = "22222222-2222-4222-8222-222222222221";
const AGENCY_ID = "33333333-3333-4333-8333-333333333331";
const RATE_ID = "44444444-4444-4444-8444-444444444441";
const RES_ID = "77777777-7777-4777-8777-777777777771";

async function installMockReservationsBackend(page: Page) {
  let activeMembership: MembershipFixture = adminMembership;
  let reservationsRequestsBySales = 0;
  let patchCount = 0;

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
    classification: "arrival";
    mode: "private" | "shared";
    scheduled_at: string;
    business_date: string;
    flight: string | null;
    zone_id: string | null;
    rate_status: "authorized" | "pending";
    rate: typeof rateOption | null;
    total: string | null;
    total_status: "calculated" | "rule_pending" | "rate_pending";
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
          classification: "arrival",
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
          classification: "arrival",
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
          classification: "arrival",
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
      internal_notes: "Multi-ruta bloqueada",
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
          classification: "arrival",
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
          classification: "arrival",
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

  await page.route("**/api/apollo/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "Content-Type": "application/json" };

    if (url.pathname.startsWith("/api/apollo/v1/reservations/") && request.method() === "PATCH") {
      patchCount += 1;
    }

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
        if (rateStatus && item.routes[0]?.rate_status !== rateStatus) return false;
        if (holder && !item.holder_name.toLowerCase().includes(holder)) return false;
        return true;
      });
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/reservations" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const created = {
        ...records[0],
        id: "77777777-7777-4777-8777-777777777799",
        code: "R-0099",
        holder_name: String(body.holder_name ?? "Nuevo Titular"),
        email: (body.email as string | null) ?? null,
        language: (body.language as string | null) ?? null,
        public_notes: (body.public_notes as string | null) ?? null,
        internal_notes: (body.internal_notes as string | null) ?? null,
      };
      records = [...records, created];
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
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
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: found }) });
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
              classification: routeItem.classification,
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
    getPatchCount: () => patchCount,
  };
}

test("arrival reservations: list, Tarifa pendiente tray, create B2B with -04:00, detail & voucher print isolation, axe WCAG AA, 320px dark/light and role isolation", async ({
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

  const backend = await installMockReservationsBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/reservaciones");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Elena Navarro" })).toBeVisible();
  await expect(page.getByText("55.00 USD")).toBeVisible();
  const multiRowInList = page.getByRole("row", { name: /R-0004/ });
  await expect(multiRowInList.getByRole("button", { name: "Editar" })).toBeDisabled();
  await expect(multiRowInList.getByRole("link", { name: "Editar" })).toHaveCount(0);

  await testInfo.attach("reservations-list-1440.png", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // Filter Titular with a space and submit with Enter
  const holderFilter = page.getByLabel("Titular");
  await holderFilter.fill("Elena Navarro");
  await expect(holderFilter).toHaveValue("Elena Navarro");
  await holderFilter.press("Enter");
  await expect(page.getByRole("cell", { name: "Elena Navarro" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Roberto Díaz" })).toHaveCount(0);
  expect(page.url()).not.toContain("holder=");
  expect(page.url()).not.toContain("Elena");
  await page.getByRole("button", { name: "Limpiar filtros" }).click();

  // Switch to pending rate tray
  await page.getByRole("button", { name: "Tarifa pendiente" }).click();
  await expect(page.getByRole("cell", { name: "Roberto Díaz" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "Elena Navarro" })).toHaveCount(0);

  // Navigate to Create B2B
  await page.getByRole("link", { name: "Nueva reservación" }).click();
  await expect(page.getByRole("heading", { name: "Nueva reservación de llegada" })).toBeVisible();
  await page.getByLabel("Origen (aeropuerto o puerto)").selectOption(AIRPORT_ID);
  await page.getByLabel("Hotel o alojamiento de destino").selectOption(LODGING_ID);
  await page.getByLabel("Nombre completo del titular").fill("Carlos Valdés");
  await page.getByLabel("Correo electrónico (opcional)").fill("carlos@example.com");
  await page.getByLabel("Idioma del pasajero").fill("fr");
  await page.getByLabel("Agencia aplicable").selectOption(AGENCY_ID);
  await page.getByLabel(/Referencia de la agencia/).fill("AG-2026-99");
  await page.getByLabel("Notas públicas (visibles en el voucher)").fill("Bienvenido Carlos.");
  await page.getByLabel("Notas internas (nunca salen en el voucher)").fill("NOTA SECRETA E2E");
  await page.getByRole("radio", { name: /Van Ejecutiva/ }).click();
  await page.getByRole("button", { name: "Guardar" }).click();

  await expect(page.getByRole("heading", { name: /Reservación registrada: R-0099/ })).toBeVisible();
  await page.getByRole("link", { name: "Ver", exact: true }).click();

  // Detail + Voucher isolation + print media verification
  await expect(page.getByRole("heading", { name: "Reservación R-0099" })).toBeVisible();
  await expect(page.getByText("fr", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Historial" }).click();
  const historyPanel = page.locator(".catalog-history-panel");
  await expect(historyPanel).toBeVisible();

  const voucherArticle = page.getByRole("article", { name: "R-0099" });
  await expect(voucherArticle).toContainText("Bienvenido Carlos.");
  await expect(voucherArticle).not.toContainText("NOTA SECRETA E2E");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navegación de negocio" })).toBeVisible();
  await expect(page.getByRole("contentinfo")).toBeVisible();
  await expect(page.getByText("55.00 USD", { exact: true })).toBeVisible();
  await expect(page.getByText("carlos@example.com", { exact: true })).toBeVisible();

  await page.emulateMedia({ media: "print" });
  await expect(voucherArticle).toBeVisible();
  await expect(page.getByRole("banner")).not.toBeVisible();
  await expect(page.locator("header.app-header")).not.toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navegación de negocio" })).not.toBeVisible();
  await expect(page.locator("nav.sidebar-nav")).not.toBeVisible();
  await expect(page.getByText("Cerrar sesión")).not.toBeVisible();
  await expect(page.getByRole("contentinfo")).not.toBeVisible();
  await expect(page.locator("footer")).not.toBeVisible();
  await expect(page.getByText("55.00 USD", { exact: true })).not.toBeVisible();
  await expect(page.getByText("carlos@example.com", { exact: true })).not.toBeVisible();
  await expect(page.getByText("NOTA SECRETA E2E")).not.toBeVisible();
  await expect(historyPanel).not.toBeVisible();
  const printScreenshot = await page.screenshot({
    path: testInfo.outputPath("reservations-voucher-print.png"),
    fullPage: true,
  });
  await testInfo.attach("reservations-voucher-print.png", {
    body: printScreenshot,
    contentType: "image/png",
  });
  await page.emulateMedia({ media: "screen" });

  // Multi-page voucher PDF verification (position: absolute must paginate instead of clipping)
  await page.getByRole("link", { name: "Volver al listado" }).click();
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  const longRow = page.getByRole("row", { name: /R-0003/ });
  await longRow.getByRole("link", { name: "Ver", exact: true }).click();
  const longVoucher = page.getByRole("article", { name: "R-0003" });
  await expect(longVoucher).toContainText(LAST_LONG_VOUCHER_MEMBER);
  await expect(longVoucher).toContainText("Indicacion operativa 16:");
  await page.emulateMedia({ media: "print" });
  const pdfBuffer = await page.pdf({ format: "A4" });
  await page.emulateMedia({ media: null });
  await testInfo.attach("reservations-voucher-multipage.pdf", {
    body: pdfBuffer,
    contentType: "application/pdf",
  });
  const pdfReport = inspectGeneratedPdf(pdfBuffer);
  expect(pdfReport.pageCount).toBeGreaterThan(1);
  expect(pdfReport.text).toContain(LAST_LONG_VOUCHER_MEMBER);
  expect(pdfReport.text).toContain("Indicacion operativa 16:");
  expect(pdfReport.text).not.toContain("NOTA SECRETA R0003");
  expect(pdfReport.text).not.toContain("Cerrar sesión");
  expect(pdfReport.text).not.toContain("85.00 USD");

  // Accessibility + 320px dark mode check
  await page.getByRole("link", { name: "Volver al listado" }).click();
  await page.evaluate(() => {
    document.documentElement.dataset.theme = "dark";
  });
  await page.setViewportSize({ width: 320, height: 800 });
  await expect(page.getByRole("heading", { name: "Reservaciones" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const axe320Dark = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe320Dark.violations).toEqual([]);

  await testInfo.attach("reservations-list-320-dark.png", {
    body: await page.screenshot({ fullPage: true }),
    contentType: "image/png",
  });

  // Switch profile to Sales -> denied with zero requests
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByLabel("Perfil").selectOption(salesMembership.id);
  await expect(page.getByRole("heading", { name: "Sin permiso para esta sección" })).toBeVisible();
  expect(backend.getSalesRequestsCount()).toBe(0);

  // Direct URL navigation to /editar on a multi-route reservation must show read-only notice and allow zero PATCHes
  await page.goto(`/app/reservaciones/${MULTI_ROUTE_ID}/editar`);
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByRole("heading", { name: "Editar reservación R-0004" })).toBeVisible();
  await expect(
    page.getByText(
      "Esta reserva tiene varias rutas; su edición llegará con los traslados completos",
    ),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Guardar" })).toHaveCount(0);
  expect(backend.getPatchCount()).toBe(0);
  await page.getByRole("link", { name: "Ver", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reservación R-0004" })).toBeVisible();
  await expect(page.getByText("Ruta 1").first()).toBeVisible();
  await expect(page.getByText("Ruta 2").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar" })).toBeDisabled();

  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});
