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
  actor_membership_id: string;
  entity: "zones";
  entity_id: string;
  fingerprint: string;
  before: ZoneRecord | null;
  after: ZoneRecord;
  occurred_at: string;
};

async function installMockCatalogBackend(
  page: Page,
  initialMembership: MembershipFixture = adminMembership,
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
  ];
  const historyMap = new Map<string, ZoneHistoryEntry[]>([
    [
      zones[0].id,
      [
        {
          operation_id: "99999999-1111-4111-8111-111111111112",
          actor_user_id: 7,
          actor_membership_id: adminMembership.id,
          entity: "zones",
          entity_id: zones[0].id,
          fingerprint: "fp-2",
          before: { ...zones[0], name: "Bávaro Inicial", revision: 1 },
          after: zones[0],
          occurred_at: "2026-12-17T04:10:00Z",
        },
        {
          operation_id: "99999999-1111-4111-8111-111111111111",
          actor_user_id: 7,
          actor_membership_id: adminMembership.id,
          entity: "zones",
          entity_id: zones[0].id,
          fingerprint: "fp-1",
          before: null,
          after: { ...zones[0], name: "Bávaro Inicial", revision: 1 },
          occurred_at: "2026-12-16T18:00:00Z",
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
          actor_membership_id: adminMembership.id,
          entity: "zones",
          entity_id: created.id,
          fingerprint: "fp-created",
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
          actor_membership_id: adminMembership.id,
          entity: "zones",
          entity_id: updated.id,
          fingerprint: "fp-updated",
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
