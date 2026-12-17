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
  scope: { operator_id: string; branch_id: string | null; assigned_user_id: null };
};

const readerMembership: MembershipFixture = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Punta Cana",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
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

type ZoneRecord = {
  id: string;
  code: string;
  name: string;
  active: boolean;
  revision: number;
};

type ZoneHistoryEntry = {
  operation_id: string;
  actor_user_id: number;
  actor_name: string | null;
  entity: "zones";
  entity_id: string;
  before: ZoneRecord | null;
  after: ZoneRecord;
  occurred_at: string;
};

type AssignmentRecord = {
  zone_id: string;
  starts_on: string;
  ends_on: string | null;
};

type PlaceRecord = {
  id: string;
  name: string;
  active: boolean;
  type: "airport" | "seaport" | "lodging" | "point_of_interest";
  iata_code: string | null;
  aliases: string[];
  access_instructions: string | null;
  revision: number;
  zone_assignments: AssignmentRecord[];
};

type PlaceHistoryEntry = {
  operation_id: string;
  actor_user_id: number;
  actor_name: string | null;
  entity: "places";
  entity_id: string;
  before: PlaceRecord | null;
  after: PlaceRecord;
  occurred_at: string;
};

async function installMockCatalogBackend(
  page: Page,
  initialMembership: MembershipFixture = adminMembership,
  extraZones: ZoneRecord[] = [],
) {
  let activeMembership: MembershipFixture = initialMembership;
  const zones: ZoneRecord[] = [
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
      code: "PUJ-NORTE",
      name: "Bávaro Norte",
      active: true,
      revision: 2,
    },
    {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
      code: "SDQ-CENTRO",
      name: "Santo Domingo Centro",
      active: false,
      revision: 1,
    },
    ...extraZones,
  ];
  const places: PlaceRecord[] = [
    {
      id: "11111111-1111-4111-8111-111111111101",
      name: "Aeropuerto Internacional Punta Cana",
      active: true,
      type: "airport",
      iata_code: "PUJ",
      aliases: ["PUJ Terminal"],
      access_instructions: "Puerta Llegadas B",
      revision: 1,
      zone_assignments: [],
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      name: "Hotel Colonial Histórico",
      active: true,
      type: "lodging",
      iata_code: null,
      aliases: ["Hotel Centro"],
      access_instructions: null,
      revision: 1,
      zone_assignments: [
        {
          zone_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2",
          starts_on: "2026-12-01",
          ends_on: null,
        },
      ],
    },
  ];
  const historyMap = new Map<string, ZoneHistoryEntry[]>([
    [
      zones[0].id,
      [
        {
          operation_id: "99999999-1111-4111-8111-111111111112",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "zones",
          entity_id: zones[0].id,
          before: { ...zones[0], name: "Bávaro Inicial", revision: 1 },
          after: zones[0],
          occurred_at: "2026-12-17T04:10:00Z",
        },
        {
          operation_id: "99999999-1111-4111-8111-111111111111",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "zones",
          entity_id: zones[0].id,
          before: null,
          after: { ...zones[0], name: "Bávaro Inicial", revision: 1 },
          occurred_at: "2026-12-16T18:00:00Z",
        },
      ],
    ],
  ]);
  const placeHistoryMap = new Map<string, PlaceHistoryEntry[]>([
    [
      places[0].id,
      [
        {
          operation_id: "88888888-1111-4111-8111-111111111101",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "places",
          entity_id: places[0].id,
          before: null,
          after: places[0],
          occurred_at: "2026-12-16T15:00:00Z",
        },
      ],
    ],
    [
      places[1].id,
      [
        {
          operation_id: "88888888-1111-4111-8111-111111111102",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "places",
          entity_id: places[1].id,
          before: null,
          after: places[1],
          occurred_at: "2026-12-16T16:00:00Z",
        },
      ],
    ],
  ]);

  let nextCreateMode: "normal" | "uncertain_once" = "normal";
  let nextReviseConflictOnce = false;
  const seenOps: string[] = [];

  await page.route("**/api/apollo/v1/**", async (route) => {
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
            memberships: [activeMembership, adminMembership, readerMembership].filter(
              (item, index, list) => list.findIndex((other) => other.id === item.id) === index,
            ),
          },
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/identity/context" && request.method() === "GET") {
      const requestedId = request.headers()["x-apollo-membership"];
      activeMembership = requestedId === readerMembership.id ? readerMembership : adminMembership;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: activeMembership }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/zones" && request.method() === "GET") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const active = url.searchParams.get("active");
      const filtered = zones.filter((zone) => {
        if (active === "true" && !zone.active) return false;
        if (active === "false" && zone.active) return false;
        if (q && !`${zone.code} ${zone.name}`.toLowerCase().includes(q)) return false;
        return true;
      });
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/zones" && request.method() === "POST") {
      const membershipHeader = request.headers()["x-apollo-membership"];
      if (membershipHeader !== adminMembership.id) {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ error: { code: "access_denied", message: "Sin permisos." } }),
        });
        return;
      }
      const body = request.postDataJSON() as {
        operation_id: string;
        code: string;
        name: string;
        active: boolean;
      };
      seenOps.push(body.operation_id);

      if (nextCreateMode === "uncertain_once") {
        nextCreateMode = "normal";
        await route.fulfill({
          status: 503,
          headers,
          body: JSON.stringify({
            error: { code: "service_unavailable", message: "Tiempo agotado" },
          }),
        });
        return;
      }

      const duplicate = zones.find(
        (z) =>
          z.code.toUpperCase() === body.code.toUpperCase() ||
          z.name.toLowerCase() === body.name.toLowerCase(),
      );
      if (duplicate) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({
            error: {
              code: "catalog_duplicate",
              message: "Ya existe una zona con ese código o nombre.",
              existing_id: duplicate.id,
            },
          }),
        });
        return;
      }

      const created: ZoneRecord = {
        id: `bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbb0${zones.length + 1}`,
        code: body.code,
        name: body.name,
        active: body.active,
        revision: 1,
      };
      zones.unshift(created);
      historyMap.set(created.id, [
        {
          operation_id: body.operation_id,
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "zones",
          entity_id: created.id,
          before: null,
          after: created,
          occurred_at: "2026-12-17T04:45:00Z",
        },
      ]);
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
      return;
    }

    const zoneDetailMatch = url.pathname.match(/^\/api\/apollo\/v1\/catalog\/zones\/([^/]+)$/);
    if (zoneDetailMatch && request.method() === "GET") {
      const zone = zones.find((item) => item.id === zoneDetailMatch[1]);
      await route.fulfill({
        status: zone ? 200 : 404,
        headers,
        body: JSON.stringify(zone ? { data: zone } : { error: { code: "not_found" } }),
      });
      return;
    }

    if (zoneDetailMatch && request.method() === "PATCH") {
      const zoneIndex = zones.findIndex((item) => item.id === zoneDetailMatch[1]);
      if (zoneIndex === -1) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found" } }),
        });
        return;
      }
      if (nextReviseConflictOnce) {
        nextReviseConflictOnce = false;
        zones[zoneIndex] = {
          ...zones[zoneIndex],
          name: `${zones[zoneIndex].name} (servidor)`,
          revision: zones[zoneIndex].revision + 1,
        };
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ error: { code: "conflict", message: "Conflicto de revisión." } }),
        });
        return;
      }
      const body = request.postDataJSON() as {
        operation_id: string;
        expected_revision: number;
        code: string;
        name: string;
        active: boolean;
      };
      const before = zones[zoneIndex];
      if (before.revision !== body.expected_revision) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ error: { code: "conflict", message: "Conflicto de revisión." } }),
        });
        return;
      }
      const updated: ZoneRecord = {
        ...before,
        code: body.code,
        name: body.name,
        active: body.active,
        revision: before.revision + 1,
      };
      zones[zoneIndex] = updated;
      historyMap.set(updated.id, [
        {
          operation_id: body.operation_id,
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "zones",
          entity_id: updated.id,
          before,
          after: updated,
          occurred_at: "2026-12-17T04:50:00Z",
        },
        ...(historyMap.get(updated.id) ?? []),
      ]);
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: updated }) });
      return;
    }

    const zoneHistoryMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/catalog\/zones\/([^/]+)\/history$/,
    );
    if (zoneHistoryMatch && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: historyMap.get(zoneHistoryMatch[1]) ?? [],
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/places" && request.method() === "GET") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const active = url.searchParams.get("active");
      const type = url.searchParams.get("type");
      const zoneId = url.searchParams.get("zone_id");
      const filtered = places.filter((place) => {
        if (active === "true" && !place.active) return false;
        if (active === "false" && place.active) return false;
        if (type && place.type !== type) return false;
        if (zoneId) {
          const hasZone = place.zone_assignments.some(
            (a) => a.zone_id === zoneId && a.ends_on === null,
          );
          if (!hasZone) return false;
        }
        if (
          q &&
          !`${place.name} ${place.iata_code ?? ""} ${place.aliases.join(" ")}`
            .toLowerCase()
            .includes(q)
        ) {
          return false;
        }
        return true;
      });
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/catalog/places" && request.method() === "POST") {
      const membershipHeader = request.headers()["x-apollo-membership"];
      if (membershipHeader !== adminMembership.id) {
        await route.fulfill({
          status: 403,
          headers,
          body: JSON.stringify({ error: { code: "access_denied", message: "Sin permisos." } }),
        });
        return;
      }
      const body = request.postDataJSON() as {
        operation_id: string;
        name: string;
        active: boolean;
        type: PlaceRecord["type"];
        iata_code?: string | null;
        aliases?: string[];
        access_instructions?: string | null;
        zone_assignment?: { zone_id: string; starts_on: string };
      };
      seenOps.push(body.operation_id);

      if (nextCreateMode === "uncertain_once") {
        nextCreateMode = "normal";
        await route.fulfill({
          status: 503,
          headers,
          body: JSON.stringify({
            error: { code: "service_unavailable", message: "Tiempo agotado" },
          }),
        });
        return;
      }

      const duplicate = places.find((p) => p.name.toLowerCase() === body.name.trim().toLowerCase());
      if (duplicate) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({
            error: {
              code: "catalog_duplicate",
              message: "Ya existe un lugar con ese nombre.",
              existing_id: duplicate.id,
            },
          }),
        });
        return;
      }

      if ((body.type === "airport" || body.type === "seaport") && body.zone_assignment) {
        await route.fulfill({
          status: 422,
          headers,
          body: JSON.stringify({ error: { code: "validation_failed", message: "Inválido" } }),
        });
        return;
      }

      const created: PlaceRecord = {
        id: `33333333-3333-4333-8333-33333333330${places.length + 1}`,
        name: body.name.trim(),
        active: body.active,
        type: body.type,
        iata_code: body.iata_code ?? null,
        aliases: body.aliases ?? [],
        access_instructions: body.access_instructions ?? null,
        revision: 1,
        zone_assignments: body.zone_assignment
          ? [
              {
                zone_id: body.zone_assignment.zone_id,
                starts_on: body.zone_assignment.starts_on,
                ends_on: null,
              },
            ]
          : [],
      };
      places.unshift(created);
      placeHistoryMap.set(created.id, [
        {
          operation_id: body.operation_id,
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "places",
          entity_id: created.id,
          before: null,
          after: created,
          occurred_at: "2026-12-17T06:00:00Z",
        },
      ]);
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: created }) });
      return;
    }

    const placeDetailMatch = url.pathname.match(/^\/api\/apollo\/v1\/catalog\/places\/([^/]+)$/);
    if (placeDetailMatch && request.method() === "GET") {
      const place = places.find((item) => item.id === placeDetailMatch[1]);
      await route.fulfill({
        status: place ? 200 : 404,
        headers,
        body: JSON.stringify(place ? { data: place } : { error: { code: "not_found" } }),
      });
      return;
    }

    if (placeDetailMatch && request.method() === "PATCH") {
      const placeIndex = places.findIndex((item) => item.id === placeDetailMatch[1]);
      if (placeIndex === -1) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found" } }),
        });
        return;
      }
      if (nextReviseConflictOnce) {
        nextReviseConflictOnce = false;
        places[placeIndex] = {
          ...places[placeIndex],
          name: `${places[placeIndex].name} (servidor)`,
          revision: places[placeIndex].revision + 1,
        };
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ error: { code: "conflict", message: "Conflicto" } }),
        });
        return;
      }
      const body = request.postDataJSON() as {
        operation_id: string;
        expected_revision: number;
        name: string;
        active: boolean;
        type: PlaceRecord["type"];
        iata_code?: string | null;
        aliases?: string[];
        access_instructions?: string | null;
        zone_assignment?: { zone_id: string; starts_on: string };
      };
      seenOps.push(body.operation_id);
      const before = places[placeIndex];
      if (before.revision !== body.expected_revision) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ error: { code: "conflict", message: "Conflicto" } }),
        });
        return;
      }
      if (
        (body.type === "airport" || body.type === "seaport") &&
        (before.zone_assignments.length > 0 || Boolean(body.zone_assignment))
      ) {
        await route.fulfill({
          status: 422,
          headers,
          body: JSON.stringify({ error: { code: "validation_failed", message: "No permitido" } }),
        });
        return;
      }

      const nextAssignments = [...before.zone_assignments];
      if (body.zone_assignment) {
        const { zone_id, starts_on } = body.zone_assignment;
        const last = nextAssignments[nextAssignments.length - 1];
        if (last && starts_on < last.starts_on) {
          await route.fulfill({
            status: 409,
            headers,
            body: JSON.stringify({ error: { code: "conflict", message: "Fecha anterior" } }),
          });
          return;
        }
        if (last && starts_on === last.starts_on) {
          nextAssignments[nextAssignments.length - 1] = {
            zone_id,
            starts_on,
            ends_on: last.ends_on,
          };
        } else {
          if (last) {
            nextAssignments[nextAssignments.length - 1] = { ...last, ends_on: starts_on };
          }
          nextAssignments.push({ zone_id, starts_on, ends_on: null });
        }
      }

      const updated: PlaceRecord = {
        ...before,
        name: body.name.trim(),
        active: body.active,
        type: body.type,
        iata_code: body.iata_code ?? null,
        aliases: body.aliases ?? [],
        access_instructions: body.access_instructions ?? null,
        revision: before.revision + 1,
        zone_assignments: nextAssignments,
      };
      places[placeIndex] = updated;
      placeHistoryMap.set(updated.id, [
        {
          operation_id: body.operation_id,
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "places",
          entity_id: updated.id,
          before,
          after: updated,
          occurred_at: "2026-12-17T06:10:00Z",
        },
        ...(placeHistoryMap.get(updated.id) ?? []),
      ]);
      await route.fulfill({ status: 200, headers, body: JSON.stringify({ data: updated }) });
      return;
    }

    const placeHistoryMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/catalog\/places\/([^/]+)\/history$/,
    );
    if (placeHistoryMatch && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: placeHistoryMap.get(placeHistoryMatch[1]) ?? [],
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    await route.fulfill({
      status: 404,
      headers,
      body: JSON.stringify({ error: { code: "not_found" } }),
    });
  });

  return {
    setUncertainOnce: () => {
      nextCreateMode = "uncertain_once";
    },
    setReviseConflictOnce: () => {
      nextReviseConflictOnce = true;
    },
    getSeenOps: () => seenOps,
  };
}

test("catalog zones: create, duplicate, conflict, uncertain outcome, history, read-only and profile switch", async ({
  page,
}, testInfo) => {
  const backend = await installMockCatalogBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page).toHaveURL(/\/app\/catalogo$/);
  await expect(page.getByRole("heading", { name: "Catálogo operativo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Zonas" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Lugares" })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(page.getByRole("cell", { name: "PUJ-NORTE" })).toBeVisible();

  // Axe accessibility check on initial catalog list (light theme, 1440px)
  const initialAxe = await new AxeBuilder({ page }).analyze();
  expect(initialAxe.violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("catalog-list-1440-light.png"),
    fullPage: true,
  });

  // 1. Create zone -> succeeds and appears in list
  await page.getByRole("button", { name: "Nueva zona" }).click();
  await page.getByLabel("Código").fill("PUJ-SUR");
  await page.getByLabel("Nombre").fill("Punta Cana Sur");
  await page.screenshot({ path: testInfo.outputPath("catalog-form-create.png"), fullPage: true });
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText('Zona "Punta Cana Sur" creada correctamente.')).toBeVisible();
  await expect(page.getByRole("cell", { name: "PUJ-SUR" })).toBeVisible();

  // 1b. Filters reflected in URL + deactivate via ConfirmDialog
  await page.getByLabel("Buscar").fill("PUJ");
  await page.getByRole("button", { name: "Aplicar filtros" }).click();
  await expect(page).toHaveURL(/q=PUJ/);
  await page.getByRole("button", { name: "Limpiar filtros" }).click();
  await expect(page).toHaveURL(/\/app\/catalogo$/);

  await page.getByRole("button", { name: "Desactivar" }).first().click();
  await expect(page.getByRole("alertdialog", { name: "Desactivar zona operativa" })).toBeVisible();
  await page.getByRole("button", { name: "Sí, desactivar" }).click();
  await expect(page.getByText(/actualizada correctamente/)).toBeVisible();

  // 2. Duplicate check links directly to existing zone
  await page.getByRole("button", { name: "Nueva zona" }).click();
  await page.getByLabel("Código").fill("PUJ-NORTE");
  await page.getByLabel("Nombre").fill("Duplicada");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Registro duplicado")).toBeVisible();
  await page.getByRole("button", { name: "Abrir registro existente" }).click();
  await expect(page.getByRole("heading", { name: "Editar zona: Bávaro Norte" })).toBeVisible();

  // 3. Conflict 409 shows server comparison alongside typed draft and explicitly discards on reload
  backend.setReviseConflictOnce();
  const nameField = page.getByLabel("Nombre");
  await nameField.fill("Bávaro Editado Sin Perder");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("El registro cambió mientras lo editabas")).toBeVisible();
  await expect(
    page.getByRole("columnheader", { name: "Última versión del servidor" }),
  ).toBeVisible();
  await expect(page.getByText("Bávaro Norte (servidor)")).toBeVisible();
  await expect(nameField).toHaveValue("Bávaro Editado Sin Perder");
  await page.screenshot({ path: testInfo.outputPath("catalog-conflict.png"), fullPage: true });
  await page.getByRole("button", { name: "Descartar lo escrito y cargar última versión" }).click();
  await expect(nameField).toHaveValue("Bávaro Norte (servidor)");
  await page.getByRole("button", { name: "Cancelar" }).click();

  // 4. Uncertain outcome guard (503) blocks edited save and reuses exact operation_id on retry
  backend.setUncertainOnce();
  await page.getByRole("button", { name: "Nueva zona" }).click();
  await page.getByLabel("Código").fill("LRM-01");
  await page.getByLabel("Nombre").fill("La Romana Costa");
  await page.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Resultado incierto en el envío anterior")).toBeVisible();

  const opsBeforeEdit = backend.getSeenOps().length;
  await page.getByLabel("Nombre").fill("La Romana Editada");
  await page.getByRole("button", { name: "Guardar" }).click();
  expect(backend.getSeenOps().length).toBe(opsBeforeEdit);
  await page.getByRole("button", { name: "Reintentar envío original" }).click();
  await expect(page.getByText('Zona "La Romana Costa" creada correctamente.')).toBeVisible();
  expect(backend.getSeenOps().at(-1)).toBe(backend.getSeenOps().at(-2));

  // 5. Legible history panel
  await page.getByRole("button", { name: "Historial" }).first().click();
  await expect(
    page
      .getByRole("heading", { name: /Historial de cambios/ })
      .or(page.getByText(/Historial de cambios/))
      .first(),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("catalog-history.png"), fullPage: true });
  await page.getByRole("button", { name: "Cerrar historial" }).click();

  // 6. Responsive 768px & 320px + Dark theme overflow & axe check
  await page.getByLabel("Tema de la interfaz").selectOption("dark");
  await page.setViewportSize({ width: 768, height: 900 });
  const overflow768 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow768).toBe(false);
  const darkAxe = await new AxeBuilder({ page }).analyze();
  expect(darkAxe.violations).toEqual([]);

  await page.setViewportSize({ width: 320, height: 640 });
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow320).toBe(false);
  const firstEditButtonBox = await page
    .getByRole("button", { name: "Editar" })
    .first()
    .boundingBox();
  const firstHistoryButtonBox = await page
    .getByRole("button", { name: "Historial" })
    .first()
    .boundingBox();
  expect(firstEditButtonBox).not.toBeNull();
  expect(firstHistoryButtonBox).not.toBeNull();
  expect((firstEditButtonBox?.x ?? 0) + (firstEditButtonBox?.width ?? 0)).toBeLessThanOrEqual(320);
  expect((firstHistoryButtonBox?.x ?? 0) + (firstHistoryButtonBox?.width ?? 0)).toBeLessThanOrEqual(
    320,
  );
  await page.screenshot({ path: testInfo.outputPath("catalog-list-320-dark.png"), fullPage: true });

  // 7. Section links, browser back (within SPA), profile switch and filters
  await page.setViewportSize({ width: 1440, height: 900 });
  // Navigate to Inicio first so browser history has an in-app previous entry before /app/catalogo
  await page.getByRole("link", { name: "Inicio" }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page
    .getByRole("navigation", { name: "Navegación de negocio" })
    .getByRole("link", { name: "Catálogo" })
    .click();
  await expect(page).toHaveURL(/\/app\/catalogo/);

  await page.getByRole("button", { name: "Nueva zona" }).click();
  await page.getByLabel("Nombre").fill("Borrador sin guardar");

  // Filtering inside Zonas keeps the dirty form open with zero dialog
  await page.getByLabel("Buscar").fill("LRM");
  await page.getByRole("button", { name: "Aplicar filtros" }).click();
  await expect(page).toHaveURL(/q=LRM/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(page.getByLabel("Nombre")).toHaveValue("Borrador sin guardar");

  // Browser Back asks once; cancelling stays on form
  await page.goBack();
  await expect(page.getByRole("alertdialog", { name: "Cambios sin guardar" })).toBeVisible();
  await page.getByRole("button", { name: "Seguir editando" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  // Switch section link Lugares asks once and navigates without a second dialog
  await page.getByRole("link", { name: "Lugares" }).click();
  await expect(page.getByRole("alertdialog", { name: "Cambios sin guardar" })).toBeVisible();
  await page.getByRole("button", { name: "Salir y descartar" }).click();
  await expect(page).toHaveURL(/tab=lugares/);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.getByRole("link", { name: "Zonas" }).click();

  // Profile switch with dirty form asks confirmation once and isolates into read-only profile
  await page.getByRole("button", { name: "Nueva zona" }).click();
  await page.getByLabel("Nombre").fill("Borrador antes de cambiar perfil");
  await page.getByLabel("Perfil").selectOption(readerMembership.id);
  await expect(page.getByRole("alertdialog", { name: "Cambios sin guardar" })).toBeVisible();
  await page.getByRole("button", { name: "Salir y descartar" }).click();

  await expect(page.getByText(/acceso de solo lectura/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nueva zona" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Editar" })).toHaveCount(0);
});

test("catalog places: hotel with zone, scheduled zone, same-date correction, error handling, history, 320px dark/light and read-only profile", async ({
  page,
}, testInfo) => {
  const secondActiveZone: ZoneRecord = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3",
    code: "PUJ-SUR",
    name: "Cap Cana Sur",
    active: true,
    revision: 1,
  };
  const backend = await installMockCatalogBackend(page, adminMembership, [secondActiveZone]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo?tab=lugares");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByRole("link", { name: "Lugares" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Zonas" })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(
    page.getByRole("rowheader", { name: /Aeropuerto Internacional Punta Cana/ }),
  ).toBeVisible();

  // Inactive current zone on seeded lodging is rendered clearly
  await expect(page.getByText("Zona inactiva").first()).toBeVisible();

  // Axe light check on places list + screenshot
  const lightAxe = await new AxeBuilder({ page }).analyze();
  expect(lightAxe.violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("catalog-places-list-1440.png"),
    fullPage: true,
  });

  // 1. Create Hotel with initial active zone via ZonePicker
  await page.getByRole("button", { name: "Nuevo lugar" }).click();
  const createEditor = page.getByRole("region", { name: "Nuevo lugar" });
  await createEditor.getByLabel("Nombre").fill("Hotel Palladium Punta Cana");
  await createEditor.getByLabel("Alias alternativos").fill("Grand Palladium, TRS Turquesa");
  await createEditor.getByLabel("Buscar zona activa").fill("Bávaro");
  await expect(createEditor.getByRole("option", { name: "PUJ-SUR · Cap Cana Sur" })).toHaveCount(0);
  await createEditor
    .getByLabel("Zona operativa activa")
    .selectOption("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
  await page.screenshot({
    path: testInfo.outputPath("catalog-place-create-hotel.png"),
    fullPage: true,
  });
  await createEditor.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByText('Lugar "Hotel Palladium Punta Cana" creado correctamente.'),
  ).toBeVisible();
  await expect(page.getByRole("rowheader", { name: /Hotel Palladium Punta Cana/ })).toBeVisible();

  // 2. Schedule a future zone assignment -> closed day-before & future visible
  await page.getByRole("button", { name: "Asignar zona" }).first().click();
  const assignEditor = page.getByRole("region", {
    name: "Asignación de zona: Hotel Palladium Punta Cana",
  });
  await assignEditor.getByLabel("Zona operativa activa").selectOption(secondActiveZone.id);
  await assignEditor.getByLabel("Vigente desde (República Dominicana)").fill("2027-01-15");
  await expect(assignEditor.getByText(/quedará programada desde 15 ene 2027/)).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("catalog-place-scheduled-zone.png"),
    fullPage: true,
  });
  await assignEditor.getByRole("button", { name: "Guardar asignación de zona" }).click();
  await expect(
    page.getByText('Asignación de zona guardada para "Hotel Palladium Punta Cana".'),
  ).toBeVisible();
  await expect(page.getByText(/Bávaro Norte · Desde .* hasta el 14 ene 2027/)).toBeVisible();
  await expect(page.getByText(/hasta el 15 ene 2027/)).toHaveCount(0);
  await expect(page.getByText(/Cap Cana Sur · Desde 15 ene 2027/)).toBeVisible();

  // 3. Reopen Asignar zona with exact same starts_on 2027-01-15 -> explicit correction warning
  await page.getByRole("button", { name: "Asignar zona" }).first().click();
  const corrEditor = page.getByRole("region", {
    name: "Asignación de zona: Hotel Palladium Punta Cana",
  });
  await corrEditor
    .getByLabel("Zona operativa activa")
    .selectOption("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1");
  await corrEditor.getByLabel("Vigente desde (República Dominicana)").fill("2027-01-15");
  await expect(corrEditor.getByText(/coincide con el inicio \(15 ene 2027\)/)).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("catalog-place-correction.png"),
    fullPage: true,
  });
  await corrEditor.getByRole("button", { name: "Guardar asignación de zona" }).click();
  await expect(page.getByText(/Bávaro Norte · Desde 15 ene 2027/)).toBeVisible();

  // 4. Duplicate + Conflict + Uncertain recovery + Legible history (with actor_name and zone names)
  await page.getByRole("button", { name: "Nuevo lugar" }).click();
  const dupEditor = page.getByRole("region", { name: "Nuevo lugar" });
  await dupEditor.getByLabel("Nombre").fill("Hotel Palladium Punta Cana");
  await dupEditor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Registro duplicado")).toBeVisible();
  await page.getByRole("button", { name: "Abrir registro existente" }).click();
  const editEditor = page.getByRole("region", {
    name: "Editar lugar: Hotel Palladium Punta Cana",
  });

  backend.setReviseConflictOnce();
  await editEditor.getByLabel("Nombre").fill("Hotel Palladium Editado");
  await editEditor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("El registro cambió mientras lo editabas")).toBeVisible();
  await editEditor
    .getByRole("button", { name: "Descartar lo escrito y cargar última versión" })
    .click();
  await editEditor.getByRole("button", { name: "Cancelar" }).click();

  backend.setUncertainOnce();
  await page.getByRole("button", { name: "Nuevo lugar" }).click();
  const uncertEditor = page.getByRole("region", { name: "Nuevo lugar" });
  await uncertEditor.getByLabel("Nombre").fill("Puerto Marina Bayahibe");
  await uncertEditor.getByLabel("Tipo de lugar").selectOption("seaport");
  await uncertEditor.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText("Resultado incierto en el envío anterior")).toBeVisible();
  await uncertEditor.getByRole("button", { name: "Reintentar envío original" }).click();
  await expect(
    page.getByText('Lugar "Puerto Marina Bayahibe" creado correctamente.'),
  ).toBeVisible();

  await page.getByRole("button", { name: "Historial" }).nth(1).click();
  await expect(page.getByText("Ana Pérez").first()).toBeVisible();
  await expect(page.getByText(/hasta el 14 ene 2027/).first()).toBeVisible();
  await page.getByRole("button", { name: "Cerrar historial" }).click();

  // 5. 320px dark theme check & screenshot
  await page.getByLabel("Tema de la interfaz").selectOption("dark");
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow320).toBe(false);
  const dark320Axe = await new AxeBuilder({ page }).analyze();
  expect(dark320Axe.violations).toEqual([]);
  await page.screenshot({
    path: testInfo.outputPath("catalog-places-list-320-dark.png"),
    fullPage: true,
  });

  // 6. Read-only switch clears write buttons
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("banner").getByLabel("Perfil").selectOption(readerMembership.id);
  await expect(page.getByText(/acceso de solo lectura/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nuevo lugar" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Asignar zona" })).toHaveCount(0);
});
