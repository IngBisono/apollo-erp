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

const adminMembership: MembershipFixture = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 5,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const salesMembership: MembershipFixture = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Equipo Comercial",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: 7 },
};

const reservationsMembership: MembershipFixture = {
  id: "32345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Punta Cana",
  package_version: 1,
  revision: 3,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

type ExcursionSeason = {
  starts_on: string;
  ends_on: string | null;
};

type ExcursionShift = {
  id: string;
  name: string;
  departure_time: string;
  active: boolean;
};

type ExcursionRecord = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
  duration_minutes: number | null;
  transport_included: boolean;
  children_allowed: boolean;
  infants_allowed: boolean;
  min_passengers: number | null;
  max_passengers: number | null;
  weekdays: number[];
  seasons: ExcursionSeason[];
  closed_dates: string[];
  shifts: ExcursionShift[];
  revision: number;
  supplier_ids: string[];
};

type ExcursionPickupRecord = {
  id: string;
  excursion_id: string;
  place_id: string;
  place_name: string | null;
  shift_id: string | null;
  shift_name: string | null;
  shift_departure_time: string | null;
  pickup_time: string;
  location: string;
  instructions: string | null;
  active: boolean;
  revision: number;
  supplier_id: string | null;
  supplier_name: string | null;
};

const supplierSaonaId = "99999999-9999-4999-8999-999999999901";
const hotelBavaroId = "11111111-1111-4111-8111-111111111101";
const hotelCapCanaId = "11111111-1111-4111-8111-111111111102";
const initialExcursionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
const shiftMorningId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const shiftAfternoonId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";

function installMockExcursionsBackend(
  page: Page,
  initialMembership: MembershipFixture = adminMembership,
) {
  let activeMembership = initialMembership;
  let nextExcursionSeq = 2;
  let nextShiftSeq = 3;
  let nextPickupSeq = 2;
  let reviseExcursionConflictOnce = false;

  const suppliers = [
    {
      id: supplierSaonaId,
      partner_id: 401,
      active: true,
      revision: 1,
      services: ["excursion"],
      name: "Catamarán Saona VIP",
      email: "ops@saona.do",
      phone: "809-555-0101",
      tax_id: "131000011",
      partner_version: "1",
      partner_status: "available",
      available: true,
    },
  ];

  const places = [
    {
      id: hotelBavaroId,
      name: "Hotel Barceló Bávaro",
      active: true,
      type: "lodging",
      iata_code: null,
      aliases: [],
      access_instructions: "Lobby B",
      revision: 1,
      zone_assignments: [],
    },
    {
      id: hotelCapCanaId,
      name: "Hotel Eden Roc Cap Cana",
      active: true,
      type: "lodging",
      iata_code: null,
      aliases: [],
      access_instructions: null,
      revision: 1,
      zone_assignments: [],
    },
  ];

  const excursions: ExcursionRecord[] = [
    {
      id: initialExcursionId,
      name: "Isla Saona Clásica",
      description: "Navegación en catamarán con almuerzo caribeño.",
      active: true,
      duration_minutes: 480,
      transport_included: true,
      children_allowed: true,
      infants_allowed: false,
      min_passengers: 2,
      max_passengers: 40,
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      seasons: [{ starts_on: "2026-01-01", ends_on: "2026-12-31" }],
      closed_dates: ["2026-12-25"],
      shifts: [
        { id: shiftMorningId, name: "Mañana", departure_time: "08:00", active: true },
        { id: shiftAfternoonId, name: "Tarde", departure_time: "13:30", active: true },
      ],
      revision: 2,
      supplier_ids: [supplierSaonaId],
    },
  ];

  const pickups: ExcursionPickupRecord[] = [
    {
      id: "ffffffff-ffff-4fff-8fff-fffffffffff1",
      excursion_id: initialExcursionId,
      place_id: hotelBavaroId,
      place_name: "Hotel Barceló Bávaro",
      shift_id: null,
      shift_name: null,
      shift_departure_time: null,
      pickup_time: "07:20",
      location: "Lobby principal",
      instructions: "Esperar frente al mostrador de excursiones.",
      active: true,
      revision: 1,
      supplier_id: null,
      supplier_name: null,
    },
  ];

  const pickupLookupUrls: string[] = [];
  const reviseExcursionPayloads: Array<Record<string, unknown>> = [];

  function serializeExcursion(record: ExcursionRecord, withSuppliers: boolean) {
    const base = {
      id: record.id,
      name: record.name,
      description: record.description,
      active: record.active,
      duration_minutes: record.duration_minutes,
      transport_included: record.transport_included,
      children_allowed: record.children_allowed,
      infants_allowed: record.infants_allowed,
      min_passengers: record.min_passengers,
      max_passengers: record.max_passengers,
      weekdays: record.weekdays,
      seasons: record.seasons,
      closed_dates: record.closed_dates,
      shifts: record.shifts,
      revision: record.revision,
    };
    if (!withSuppliers) {
      return base;
    }
    return {
      ...base,
      supplier_ids: record.supplier_ids,
      suppliers: record.supplier_ids.map((id) => ({
        id,
        name: suppliers.find((s) => s.id === id)?.name ?? id,
      })),
    };
  }

  function serializePickup(record: ExcursionPickupRecord, withSuppliers: boolean) {
    const base = {
      id: record.id,
      excursion_id: record.excursion_id,
      place_id: record.place_id,
      place_name: record.place_name,
      shift_id: record.shift_id,
      shift_name: record.shift_name,
      shift_departure_time: record.shift_departure_time,
      pickup_time: record.pickup_time,
      location: record.location,
      instructions: record.instructions,
      active: record.active,
      revision: record.revision,
    };
    if (!withSuppliers) {
      return base;
    }
    return {
      ...base,
      supplier_id: record.supplier_id,
      supplier_name: record.supplier_name,
    };
  }

  const readyPromise = page.route("**/api/apollo/v1/**", async (route) => {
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
            memberships: [adminMembership, reservationsMembership, salesMembership],
          },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requestedId = request.headers()["x-apollo-membership"];
      activeMembership =
        requestedId === salesMembership.id
          ? salesMembership
          : requestedId === reservationsMembership.id
            ? reservationsMembership
            : adminMembership;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: activeMembership }),
      });
      return;
    }

    const withSuppliers =
      activeMembership.id === adminMembership.id ||
      activeMembership.id === reservationsMembership.id;

    if (url.pathname === "/api/apollo/v1/catalog/zones" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: [], page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/places" && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: places, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/parties/suppliers" && request.method() === "GET") {
      if (!withSuppliers) {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ error: { code: "access_denied", message: "Forbidden" } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: suppliers, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/excursions" && request.method() === "GET") {
      const q = (url.searchParams.get("name") ?? "").trim().toLowerCase();
      const activeParam = url.searchParams.get("active");
      const filtered = excursions.filter((row) => {
        if (activeParam === "true" && !row.active) return false;
        if (activeParam === "false" && row.active) return false;
        if (q && !row.name.toLowerCase().includes(q)) return false;
        return true;
      });
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: filtered.map((item) => serializeExcursion(item, withSuppliers)),
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/excursions" && request.method() === "POST") {
      const body = request.postDataJSON() as Omit<ExcursionRecord, "id" | "revision"> & {
        shifts: Array<{ id: string | null; name: string; departure_time: string; active: boolean }>;
      };
      const newId = `eeeeeeee-eeee-4eee-8eee-eeeeeeeeee${String(nextExcursionSeq).padStart(2, "0")}`;
      nextExcursionSeq += 1;
      const created: ExcursionRecord = {
        id: newId,
        name: body.name,
        description: body.description,
        active: body.active,
        duration_minutes: body.duration_minutes,
        transport_included: body.transport_included,
        children_allowed: body.children_allowed,
        infants_allowed: body.infants_allowed,
        min_passengers: body.min_passengers,
        max_passengers: body.max_passengers,
        weekdays: body.weekdays,
        seasons: body.seasons,
        closed_dates: body.closed_dates,
        shifts: body.shifts.map((s) => ({
          id:
            s.id ?? `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${String(nextShiftSeq++).padStart(2, "0")}`,
          name: s.name,
          departure_time: s.departure_time,
          active: s.active,
        })),
        revision: 1,
        supplier_ids: body.supplier_ids ?? [],
      };
      excursions.unshift(created);
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: serializeExcursion(created, withSuppliers) }),
      });
      return;
    }

    const detailMatch = /^\/api\/apollo\/v1\/excursions\/([^/]+)$/.exec(url.pathname);
    if (detailMatch) {
      const targetId = detailMatch[1];
      const index = excursions.findIndex((item) => item.id === targetId);
      if (index === -1) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found", message: "No encontrado" } }),
        });
        return;
      }

      if (request.method() === "GET") {
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: serializeExcursion(excursions[index], withSuppliers) }),
        });
        return;
      }

      if (request.method() === "PATCH") {
        const body = request.postDataJSON() as Record<string, unknown> & {
          expected_revision: number;
          name: string;
          shifts: Array<{
            id: string | null;
            name: string;
            departure_time: string;
            active: boolean;
          }>;
        };
        reviseExcursionPayloads.push(body);
        if (reviseExcursionConflictOnce) {
          reviseExcursionConflictOnce = false;
          excursions[index] = {
            ...excursions[index],
            name: `${excursions[index].name} (Servidor)`,
            revision: excursions[index].revision + 1,
          };
          await route.fulfill({
            status: 409,
            headers,
            body: JSON.stringify({
              error: {
                code: "conflict",
                message: "Conflicto de revisión.",
              },
            }),
          });
          return;
        }
        const updated: ExcursionRecord = {
          ...excursions[index],
          name: body.name,
          shifts: body.shifts.map((s) => ({
            id:
              s.id ??
              `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa${String(nextShiftSeq++).padStart(2, "0")}`,
            name: s.name,
            departure_time: s.departure_time,
            active: s.active,
          })),
          revision: excursions[index].revision + 1,
        };
        excursions[index] = updated;
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: serializeExcursion(updated, withSuppliers) }),
        });
        return;
      }
    }

    const historyMatch = /^\/api\/apollo\/v1\/excursions\/([^/]+)\/history$/.exec(url.pathname);
    if (historyMatch && request.method() === "GET") {
      const target = excursions.find((e) => e.id === historyMatch[1]) ?? excursions[0];
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: [
            {
              operation_id: "77777777-7777-4777-8777-777777777701",
              actor_user_id: 7,
              actor_name: "Ana Pérez",
              entity_id: target.id,
              before: null,
              after: target,
              occurred_at: "2026-12-17T08:00:00Z",
            },
          ],
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    const availMatch = /^\/api\/apollo\/v1\/excursions\/([^/]+)\/availability$/.exec(url.pathname);
    if (availMatch && request.method() === "GET") {
      const exc = excursions.find((item) => item.id === availMatch[1]) ?? excursions[0];
      const date = url.searchParams.get("date") ?? "";
      const isClosed = exc.closed_dates.includes(date);
      const activeShifts = exc.shifts
        .filter((s) => s.active)
        .map((s) => ({ id: s.id, name: s.name, departure_time: s.departure_time }));
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            excursion_id: exc.id,
            date,
            available: !isClosed && activeShifts.length > 0,
            reasons: isClosed ? ["closed_date"] : [],
            shifts: activeShifts,
          },
        }),
      });
      return;
    }

    const resolveMatch = /^\/api\/apollo\/v1\/excursions\/([^/]+)\/pickup$/.exec(url.pathname);
    if (resolveMatch && request.method() === "GET") {
      pickupLookupUrls.push(url.search);
      const targetExcursionId = resolveMatch[1];
      const placeId = url.searchParams.get("place_id");
      const shiftId = url.searchParams.get("shift_id");
      const supplierId = url.searchParams.get("supplier_id");
      const candidates = pickups.filter(
        (p) =>
          p.excursion_id === targetExcursionId &&
          p.place_id === placeId &&
          p.active &&
          (p.shift_id === null || p.shift_id === shiftId) &&
          (p.supplier_id === null || p.supplier_id === supplierId),
      );
      candidates.sort((a, b) => {
        const score = (item: ExcursionPickupRecord) =>
          (item.shift_id ? 2 : 0) + (item.supplier_id ? 1 : 0);
        return score(b) - score(a);
      });
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: candidates[0] ? serializePickup(candidates[0], withSuppliers) : null,
        }),
      });
      return;
    }

    const pickupsListMatch = /^\/api\/apollo\/v1\/excursions\/([^/]+)\/pickups$/.exec(url.pathname);
    if (pickupsListMatch) {
      const targetExcursionId = pickupsListMatch[1];
      if (request.method() === "GET") {
        const placeFilter = url.searchParams.get("place_id");
        const shiftFilter = url.searchParams.get("shift_id");
        const activeFilter = url.searchParams.get("active");
        const filtered = pickups.filter((p) => {
          if (p.excursion_id !== targetExcursionId) return false;
          if (placeFilter && p.place_id !== placeFilter) return false;
          if (shiftFilter && p.shift_id !== shiftFilter) return false;
          if (activeFilter === "true" && !p.active) return false;
          if (activeFilter === "false" && p.active) return false;
          return true;
        });
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: filtered.map((item) => serializePickup(item, withSuppliers)),
            page: 1,
            has_more: false,
          }),
        });
        return;
      }

      if (request.method() === "POST") {
        const body = request.postDataJSON() as {
          place_id: string;
          shift_id: string | null;
          supplier_id: string | null;
          pickup_time: string;
          location: string;
          instructions: string | null;
          active: boolean;
        };
        const exc = excursions.find((item) => item.id === targetExcursionId);
        const shift = exc?.shifts.find((s) => s.id === body.shift_id) ?? null;
        const created: ExcursionPickupRecord = {
          id: `ffffffff-ffff-4fff-8fff-ffffffffff${String(nextPickupSeq++).padStart(2, "0")}`,
          excursion_id: targetExcursionId,
          place_id: body.place_id,
          place_name: places.find((p) => p.id === body.place_id)?.name ?? body.place_id,
          shift_id: body.shift_id,
          shift_name: shift?.name ?? null,
          shift_departure_time: shift?.departure_time ?? null,
          pickup_time: body.pickup_time,
          location: body.location,
          instructions: body.instructions,
          active: body.active,
          revision: 1,
          supplier_id: body.supplier_id,
          supplier_name: body.supplier_id
            ? (suppliers.find((s) => s.id === body.supplier_id)?.name ?? body.supplier_id)
            : null,
        };
        pickups.unshift(created);
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: serializePickup(created, withSuppliers) }),
        });
        return;
      }
    }

    const pickupHistMatch =
      /^\/api\/apollo\/v1\/excursions\/([^/]+)\/pickups\/([^/]+)\/history$/.exec(url.pathname);
    if (pickupHistMatch && request.method() === "GET") {
      const target = pickups.find((p) => p.id === pickupHistMatch[2]) ?? pickups[0];
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: [
            {
              operation_id: "66666666-6666-4666-8666-666666666601",
              actor_user_id: 7,
              actor_name: "Ana Pérez",
              entity_id: target.id,
              before: null,
              after: target,
              occurred_at: "2026-12-17T09:00:00Z",
            },
          ],
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    await route.fulfill({ status: 404, headers, body: "{}" });
  });

  return {
    ready: readyPromise,
    setReviseExcursionConflictOnce: () => {
      reviseExcursionConflictOnce = true;
    },
    getPickupLookupUrls: () => pickupLookupUrls,
    getReviseExcursionPayloads: () => reviseExcursionPayloads,
  };
}

test("excursions catalog end-to-end: list, form, pickups, checker, access gating, 1440 light & 320 dark", async ({
  page,
}, testInfo) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (
      msg.type() === "error" &&
      !msg.text().includes("the server responded with a status of 409")
    ) {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  const backend = installMockExcursionsBackend(page, adminMembership);
  await backend.ready;

  // 1. Excursions list (1440 light)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo?tab=excursiones");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByText("Listado de excursiones")).toBeVisible();
  await expect(page.getByText("Isla Saona Clásica")).toBeVisible();
  await expect(page.getByText("Lu–Do")).toBeVisible();
  await expect(page.getByText("Incluido por el proveedor")).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Proveedores" })).toBeVisible();

  const listAxe = await new AxeBuilder({ page }).analyze();
  expect(listAxe.violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("excursions-list-1440.png"),
    fullPage: true,
  });

  // 2. Create Excursion form: duration, 2000-char description, checkbox typography, inclusive seasons + overlap warning, formatted closed dates, 2 shifts, supplier
  await page.getByRole("button", { name: "Nueva excursión" }).click();
  const createForm = page.getByRole("region", { name: "Nueva excursión" });
  await createForm.getByLabel("Nombre", { exact: true }).fill("Buggy Macao Aventura");
  await createForm.getByLabel("Horas", { exact: true }).fill("3");
  await createForm.getByLabel("Minutos", { exact: true }).fill("30");
  await expect(createForm.getByLabel("Descripción pública")).toHaveAttribute("maxlength", "2000");

  // Verify checkbox label font-size equals normal form label font-size
  const labelSizes = await page.evaluate(() => {
    const nameLabel = Array.from(document.querySelectorAll("label")).find(
      (el) => el.textContent?.trim() === "Nombre",
    );
    const checkboxSpan = document.querySelector(".checkbox-row span");
    return {
      nameSize: nameLabel ? getComputedStyle(nameLabel).fontSize : "",
      checkboxSize: checkboxSpan ? getComputedStyle(checkboxSpan).fontSize : "",
    };
  });
  expect(labelSizes.checkboxSize).toBe(labelSizes.nameSize);

  // Add 2 overlapping inclusive seasons -> warning visible
  await createForm.getByRole("button", { name: "Añadir temporada" }).click();
  await expect(page.locator(":focus")).toHaveAttribute("type", "date");
  const seasonStarts = createForm.getByLabel(/Desde \(incluido\)/);
  const seasonEnds = createForm.getByLabel(/Hasta \(incluido, opcional\)/);
  await seasonStarts.nth(0).fill("2026-01-01");
  await seasonEnds.nth(0).fill("2026-07-31");

  await createForm.getByRole("button", { name: "Añadir temporada" }).click();
  await seasonStarts.nth(1).fill("2026-06-15");
  await seasonEnds.nth(1).fill("2026-12-31");
  await expect(createForm.getByText(/temporadas que se solapan/i)).toBeVisible();

  // Add a closed date -> displayed formatted ("25 dic 2026")
  await createForm.getByLabel("Nueva fecha cerrada").fill("2026-12-25");
  await createForm.getByRole("button", { name: "Añadir fecha" }).click();
  await expect(
    createForm.getByRole("button", { name: "Quitar fecha cerrada 25 dic 2026" }),
  ).toBeVisible();

  // Fill Shift 1 and add Shift 2
  const shiftNames = createForm.getByLabel(/Nombre del turno/);
  const shiftTimes = createForm.getByLabel(/Hora de salida/);
  await shiftNames.nth(0).fill("Mañana");
  await shiftTimes.nth(0).fill("08:30");

  await createForm.getByRole("button", { name: "Añadir turno" }).click();
  await expect(page.locator(":focus")).toHaveAttribute("maxlength", "80");
  await shiftNames.nth(1).fill("Tarde");
  await shiftTimes.nth(1).fill("14:00");

  await createForm.getByLabel(/Catamarán Saona VIP/).check();

  await page.screenshot({
    path: testInfo.outputPath("excursions-form-1440.png"),
    fullPage: true,
  });

  // Resolve overlap cleanly and save -> enters Detail View with human season ranges & "No incluido" transport
  await seasonStarts.nth(1).fill("2026-08-01");
  await expect(createForm.getByText(/temporadas que se solapan/i)).toHaveCount(0);
  await createForm.getByRole("button", { name: "Guardar" }).click();

  await expect(page.getByText("Excursión creada: Buggy Macao Aventura.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Buggy Macao Aventura" })).toBeVisible();
  await expect(page.getByText("1 ene – 31 jul 2026 · 1 ago – 31 dic 2026")).toBeVisible();
  await expect(page.getByText("No incluido", { exact: true })).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("excursions-detail-1440.png"),
    fullPage: true,
  });

  // 3. Pickups inside Detail View: priority indicator + create + filter
  const pickupsSection = page.getByRole("region", { name: "Puntos de recogida" });
  await pickupsSection.getByRole("button", { name: "Nuevo punto de recogida" }).click();

  const pickupEditor = page.getByRole("region", { name: "Nuevo punto de recogida" });
  await expect(pickupEditor.getByText("General", { exact: true })).toBeVisible();

  await pickupEditor.getByLabel("Hotel o alojamiento activo").selectOption(hotelBavaroId);
  await pickupEditor.getByLabel("Turno (opcional)").selectOption({ index: 1 });
  await expect(pickupEditor.getByText("De turno", { exact: true })).toBeVisible();

  await pickupEditor.getByLabel("Proveedor (opcional)").selectOption(supplierSaonaId);
  await expect(
    pickupEditor.getByText("Específico de turno y proveedor", { exact: true }),
  ).toBeVisible();

  await pickupEditor.getByLabel("Hora de recogida (RD)").fill("07:45");
  await pickupEditor.getByLabel("Ubicación de recogida").fill("Puerta de excursiones lobby B");
  await pickupEditor.getByLabel(/Instrucciones públicas/).fill("Presentar voucher digital.");

  await page.screenshot({
    path: testInfo.outputPath("excursions-pickups-1440.png"),
    fullPage: true,
  });

  await pickupEditor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Punto de recogida creado.")).toBeVisible();
  await expect(pickupsSection.getByText("Puerta de excursiones lobby B")).toBeVisible();

  // 4. Checker (Disponibilidad & Punto de recogida) inside Detail View
  const checker = page.getByRole("region", { name: "Comprobador operativo" });
  await checker.getByLabel("Fecha (RD)").fill("2026-12-25");
  await checker.getByRole("button", { name: "Comprobar disponibilidad" }).click();
  await expect(checker.getByText("La fecha está marcada como cerrada.")).toBeVisible();

  await checker.getByLabel("Fecha (RD)").fill("2026-12-20");
  await checker.getByRole("button", { name: "Comprobar disponibilidad" }).click();
  await expect(checker.getByText("Disponible para el 20 dic 2026.")).toBeVisible();

  await checker.getByLabel("Hotel o alojamiento").selectOption(hotelBavaroId);
  await checker.getByLabel("Turno (opcional)").selectOption({ index: 1 });
  await checker.getByLabel("Proveedor (opcional)").selectOption(supplierSaonaId);
  await checker.getByRole("button", { name: "Resolver recogida" }).click();
  await expect(checker.getByText("Puerta de excursiones lobby B")).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("excursions-checker-1440.png"),
    fullPage: true,
  });

  // Also verify "Sin punto configurado" when another hotel has no matching pickup
  await checker.getByLabel("Hotel o alojamiento").selectOption(hotelCapCanaId);
  await checker.getByRole("button", { name: "Resolver recogida" }).click();
  await expect(checker.getByText("Sin punto configurado")).toBeVisible();

  // 5. Saved shift deactivation + 409 conflict comparison on edit
  await page.getByRole("button", { name: "Editar" }).first().click();
  const editForm = page.getByRole("region", { name: /Editar excursión: Buggy Macao Aventura/ });
  backend.setReviseExcursionConflictOnce();
  await editForm.getByRole("button", { name: "Desactivar turno 2" }).click();
  await expect(editForm.getByText("Desactivado (se conservará al guardar)")).toBeVisible();
  await editForm.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("El registro cambió mientras lo editabas")).toBeVisible();

  await editForm
    .getByRole("button", { name: "Descartar lo escrito y cargar última versión" })
    .click();
  await editForm.getByRole("button", { name: "Desactivar turno 2" }).click();
  await editForm.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText(/Excursión actualizada:/)).toBeVisible();
  const lastRevise = backend.getReviseExcursionPayloads().at(-1) as {
    shifts: Array<{ id: string | null; active: boolean }>;
  };
  expect(lastRevise.shifts.some((s) => Boolean(s.id) && s.active === false)).toBe(true);

  // 6. Dark mode & 320px responsive check + Axe audit
  await page.getByLabel("Tema de la interfaz").selectOption("dark");
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow320).toBe(false);
  const dark320Axe = await new AxeBuilder({ page }).analyze();
  expect(dark320Axe.violations).toEqual([]);

  // 7. Reservations role (read-only) CAN see & select supplier in Comprobador; Sales role CANNOT
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("banner").getByLabel("Perfil").selectOption(reservationsMembership.id);
  await expect(page.getByText(/acceso de solo lectura/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
  await expect(page.getByText("Proveedores autorizados")).toBeVisible();

  await checker.getByLabel("Hotel o alojamiento").selectOption(hotelBavaroId);
  await checker.getByLabel("Proveedor (opcional)").selectOption(supplierSaonaId);
  await checker.getByRole("button", { name: "Resolver recogida" }).click();
  expect(backend.getPickupLookupUrls().at(-1)).toContain(`supplier_id=${supplierSaonaId}`);

  // Sales role: no supplier column/fields, no supplier_id param sent
  await page.getByRole("banner").getByLabel("Perfil").selectOption(salesMembership.id);
  await expect(page.getByText(/acceso de solo lectura/)).toBeVisible();
  await expect(page.getByText("Proveedores autorizados")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);

  await checker.getByLabel("Hotel o alojamiento").selectOption(hotelBavaroId);
  await checker.getByRole("button", { name: "Resolver recogida" }).click();
  expect(backend.getPickupLookupUrls().at(-1)).not.toContain("supplier_id");

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

for (const tz of ["Asia/Tokyo", "America/Los_Angeles"] as const) {
  test.describe(`timezone invariance (${tz})`, () => {
    test.use({ timezoneId: tz });

    test(`preserves calendar dates and HH:MM RD times under ${tz}`, async ({ page }) => {
      const backend = installMockExcursionsBackend(page, adminMembership);
      await backend.ready;

      await page.goto(`/app/catalogo?tab=excursiones&excursion_id=${initialExcursionId}`);
      await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
      await expect(page.getByRole("heading", { name: "Isla Saona Clásica" })).toBeVisible();
      await expect(page.getByText("25 dic 2026")).toBeVisible();
      await expect(page.getByText(/08:00 · Mañana/).first()).toBeVisible();
    });
  });
}
