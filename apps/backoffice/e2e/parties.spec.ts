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

const userId = 7;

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

const reservationsMembership: MembershipFixture = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Punta Cana",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["reservations.view", "reservations.write"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const salesMembership: MembershipFixture = {
  id: "32345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Ventas Comercial",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: userId },
};

type AgencyRecord = {
  id: string;
  partner_id: number;
  active: boolean;
  revision: number;
  reference_policy: "required" | "optional" | "unused";
  name: string | null;
  email: string | null;
  phone: string | null;
  tax_id: string | null;
  partner_version: string | null;
  partner_status: "available" | "archived" | "unavailable";
  available: boolean;
};

type ContactRecord = {
  id: string;
  partner_id: number;
  active: boolean;
  revision: number;
  agency_id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  partner_version: string | null;
  partner_status: "available" | "archived" | "unavailable";
  available: boolean;
};

type SupplierRecord = {
  id: string;
  partner_id: number;
  active: boolean;
  revision: number;
  services: ("transport" | "excursion")[];
  name: string | null;
  email: string | null;
  phone: string | null;
  tax_id: string | null;
  partner_version: string | null;
  partner_status: "available" | "archived" | "unavailable";
  available: boolean;
};

type PartyHistoryEntry = {
  operation_id: string;
  actor_user_id: number;
  actor_name: string | null;
  entity_id: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
  canonical_fields: ("name" | "tax_id" | "email" | "phone")[];
  occurred_at: string;
};

async function installMockPartiesBackend(page: Page) {
  let activeMembership: MembershipFixture = adminMembership;

  const preExistingPartner = {
    partner_id: 901,
    name: "Tour Operador Atlántico",
    tax_id: "131000222",
    email: "atlantico@example.invalid",
    phone: "809-555-0901",
    partner_version: "e".repeat(64),
  };

  const agencies: AgencyRecord[] = [
    {
      id: "aaaa1111-1111-4111-8111-111111111101",
      partner_id: 101,
      active: true,
      revision: 2,
      reference_policy: "optional",
      name: "Agencia Caribe Central",
      email: "caribe@example.invalid",
      phone: "809-555-0101",
      tax_id: "101202303",
      partner_version: "a".repeat(64),
      partner_status: "available",
      available: true,
    },
    {
      id: "aaaa1111-1111-4111-8111-111111111102",
      partner_id: 102,
      active: false,
      revision: 1,
      reference_policy: "unused",
      name: "Agencia Pausada",
      email: "pausa@example.invalid",
      phone: null,
      tax_id: null,
      partner_version: "b".repeat(64),
      partner_status: "available",
      available: false,
    },
  ];

  const contacts: ContactRecord[] = [
    {
      id: "bbbb1111-1111-4111-8111-111111111101",
      partner_id: 201,
      active: true,
      revision: 1,
      agency_id: agencies[0].id,
      name: "Laura Reservas",
      email: "laura@example.invalid",
      phone: "809-555-0201",
      partner_version: "c".repeat(64),
      partner_status: "available",
      available: true,
    },
    {
      id: "bbbb1111-1111-4111-8111-111111111102",
      partner_id: 202,
      active: true,
      revision: 1,
      agency_id: agencies[1].id,
      name: "Carlos Pausado",
      email: "carlos@example.invalid",
      phone: null,
      partner_version: "d".repeat(64),
      partner_status: "available",
      available: false,
    },
  ];

  const suppliers: SupplierRecord[] = [
    {
      id: "cccc1111-1111-4111-8111-111111111101",
      partner_id: 301,
      active: true,
      revision: 1,
      services: ["transport"],
      name: "Transporte Bávaro Express",
      email: "flota@example.invalid",
      phone: "809-555-0301",
      tax_id: "130888777",
      partner_version: "f".repeat(64),
      partner_status: "available",
      available: true,
    },
    {
      id: "cccc1111-1111-4111-8111-111111111102",
      partner_id: 302,
      active: true,
      revision: 1,
      services: ["excursion"],
      name: "Catamarán Histórico Archivado",
      email: null,
      phone: null,
      tax_id: null,
      partner_version: null,
      partner_status: "archived",
      available: false,
    },
  ];

  const agencyHistory = new Map<string, PartyHistoryEntry[]>([
    [
      agencies[0].id,
      [
        {
          operation_id: "99991111-1111-4111-8111-111111111101",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity_id: agencies[0].id,
          before: {
            id: agencies[0].id,
            partner_id: 101,
            active: true,
            revision: 1,
            reference_policy: "unused",
          },
          after: {
            id: agencies[0].id,
            partner_id: 101,
            active: true,
            revision: 2,
            reference_policy: "optional",
          },
          canonical_fields: ["email", "phone"],
          occurred_at: "2026-12-17T06:00:00Z",
        },
      ],
    ],
  ]);

  let nextConflictOnce = false;
  const patchBodies: Array<Record<string, unknown>> = [];
  const createBodies: Array<Record<string, unknown>> = [];
  const supplierGetRequests: string[] = [];
  const supplierPatchBodies: Array<Record<string, unknown>> = [];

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
            user_id: userId,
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
        requestedId === reservationsMembership.id
          ? reservationsMembership
          : requestedId === salesMembership.id
            ? salesMembership
            : adminMembership;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: activeMembership }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/parties/agencies" && request.method() === "GET") {
      const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const policy = url.searchParams.get("reference_policy");
      const active = url.searchParams.get("active");
      const filtered = agencies
        .filter((item) => {
          if (active === "true" && !item.active) return false;
          if (active === "false" && item.active) return false;
          if (policy && item.reference_policy !== policy) return false;
          if (q && !(item.name ?? "").toLowerCase().includes(q)) return false;
          return true;
        })
        .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
      });
      return;
    }

    if (url.pathname === "/api/apollo/v1/parties/agencies" && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      createBodies.push(body);
      if (
        typeof body.partner_id === "number" &&
        body.partner_id === preExistingPartner.partner_id
      ) {
        const linked: AgencyRecord = {
          id: body.operation_id as string,
          partner_id: preExistingPartner.partner_id,
          active: Boolean(body.active),
          revision: 1,
          reference_policy: body.reference_policy as AgencyRecord["reference_policy"],
          name: preExistingPartner.name,
          tax_id: preExistingPartner.tax_id,
          email: preExistingPartner.email,
          phone: preExistingPartner.phone,
          partner_version: preExistingPartner.partner_version,
          partner_status: "available",
          available: Boolean(body.active),
        };
        agencies.push(linked);
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: {
              id: linked.id,
              partner_id: linked.partner_id,
              active: linked.active,
              revision: 1,
              reference_policy: linked.reference_policy,
            },
          }),
        });
        return;
      }

      const partner = body.partner as {
        name: string;
        tax_id?: string | null;
        email?: string | null;
        phone?: string | null;
      };
      if (partner.name.trim().toLowerCase() === preExistingPartner.name.toLowerCase()) {
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({
            error: {
              code: "party_duplicate",
              message: "Ya existe un socio con ese nombre o RNC.",
              existing_partner_id: preExistingPartner.partner_id,
            },
          }),
        });
        return;
      }

      const created: AgencyRecord = {
        id: body.operation_id as string,
        partner_id: 400 + agencies.length,
        active: Boolean(body.active),
        revision: 1,
        reference_policy: body.reference_policy as AgencyRecord["reference_policy"],
        name: partner.name.trim(),
        tax_id: partner.tax_id ? partner.tax_id.replace(/[^A-Za-z0-9]/g, "").toUpperCase() : null,
        email: partner.email ?? null,
        phone: partner.phone ?? null,
        partner_version: "1".repeat(64),
        partner_status: "available",
        available: Boolean(body.active),
      };
      agencies.push(created);
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            id: created.id,
            partner_id: created.partner_id,
            active: created.active,
            revision: 1,
            reference_policy: created.reference_policy,
          },
        }),
      });
      return;
    }

    const agencyDetailMatch = url.pathname.match(/^\/api\/apollo\/v1\/parties\/agencies\/([^/]+)$/);
    if (agencyDetailMatch && request.method() === "GET") {
      const agency = agencies.find((item) => item.id === agencyDetailMatch[1]);
      await route.fulfill({
        status: agency ? 200 : 404,
        headers,
        body: JSON.stringify(agency ? { data: agency } : { error: { code: "not_found" } }),
      });
      return;
    }

    if (agencyDetailMatch && request.method() === "PATCH") {
      const idx = agencies.findIndex((item) => item.id === agencyDetailMatch[1]);
      if (idx === -1) {
        await route.fulfill({
          status: 404,
          headers,
          body: JSON.stringify({ error: { code: "not_found" } }),
        });
        return;
      }
      if (nextConflictOnce) {
        nextConflictOnce = false;
        agencies[idx] = {
          ...agencies[idx],
          name: `${agencies[idx].name} (servidor)`,
          revision: agencies[idx].revision + 1,
        };
        await route.fulfill({
          status: 409,
          headers,
          body: JSON.stringify({ error: { code: "conflict", message: "Conflicto" } }),
        });
        return;
      }
      const body = request.postDataJSON() as Record<string, unknown>;
      patchBodies.push(body);
      const before = agencies[idx];
      const partner = body.partner as
        | { name: string; tax_id?: string | null; email?: string | null; phone?: string | null }
        | undefined;
      const updated: AgencyRecord = {
        ...before,
        active: Boolean(body.active),
        revision: before.revision + 1,
        reference_policy: body.reference_policy as AgencyRecord["reference_policy"],
        name: partner ? partner.name.trim() : before.name,
        tax_id: partner
          ? partner.tax_id
            ? partner.tax_id.replace(/[^A-Za-z0-9]/g, "").toUpperCase()
            : null
          : before.tax_id,
        email: partner ? (partner.email ?? null) : before.email,
        phone: partner ? (partner.phone ?? null) : before.phone,
        available: Boolean(body.active) && before.partner_status === "available",
      };
      agencies[idx] = updated;
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            id: updated.id,
            partner_id: updated.partner_id,
            active: updated.active,
            revision: updated.revision,
            reference_policy: updated.reference_policy,
          },
        }),
      });
      return;
    }

    const agencyHistMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/parties\/agencies\/([^/]+)\/history$/,
    );
    if (agencyHistMatch && request.method() === "GET") {
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: agencyHistory.get(agencyHistMatch[1]) ?? [],
          page: 1,
          has_more: false,
        }),
      });
      return;
    }

    const contactsCollectionMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/parties\/agencies\/([^/]+)\/contacts$/,
    );
    if (contactsCollectionMatch && request.method() === "GET") {
      const filtered = contacts
        .filter((item) => item.agency_id === contactsCollectionMatch[1])
        .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
      });
      return;
    }

    if (contactsCollectionMatch && request.method() === "POST") {
      const body = request.postDataJSON() as Record<string, unknown>;
      const partner = body.partner as {
        name: string;
        email?: string | null;
        phone?: string | null;
      };
      const created: ContactRecord = {
        id: body.operation_id as string,
        partner_id: 500 + contacts.length,
        active: Boolean(body.active),
        revision: 1,
        agency_id: contactsCollectionMatch[1],
        name: partner.name.trim(),
        email: partner.email ?? null,
        phone: partner.phone ?? null,
        partner_version: "2".repeat(64),
        partner_status: "available",
        available: Boolean(body.active),
      };
      contacts.push(created);
      await route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          data: {
            id: created.id,
            partner_id: created.partner_id,
            active: created.active,
            revision: 1,
            agency_id: created.agency_id,
          },
        }),
      });
      return;
    }

    const contactDetailMatch = url.pathname.match(
      /^\/api\/apollo\/v1\/parties\/agencies\/([^/]+)\/contacts\/([^/]+)$/,
    );
    if (contactDetailMatch && request.method() === "GET") {
      const found = contacts.find(
        (item) => item.agency_id === contactDetailMatch[1] && item.id === contactDetailMatch[2],
      );
      await route.fulfill({
        status: found ? 200 : 404,
        headers,
        body: JSON.stringify(found ? { data: found } : { error: { code: "not_found" } }),
      });
      return;
    }

    if (url.pathname.startsWith("/api/apollo/v1/parties/suppliers")) {
      if (url.pathname === "/api/apollo/v1/parties/suppliers" && request.method() === "GET") {
        supplierGetRequests.push(url.toString());
        const filtered = [...suppliers].sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ data: filtered, page: 1, has_more: false }),
        });
        return;
      }

      if (url.pathname === "/api/apollo/v1/parties/suppliers" && request.method() === "POST") {
        const body = request.postDataJSON() as Record<string, unknown>;
        const partner = body.partner as {
          name: string;
          tax_id?: string | null;
          email?: string | null;
          phone?: string | null;
        };
        const created: SupplierRecord = {
          id: body.operation_id as string,
          partner_id: 600 + suppliers.length,
          active: Boolean(body.active),
          revision: 1,
          services: body.services as SupplierRecord["services"],
          name: partner.name.trim(),
          tax_id: partner.tax_id ?? null,
          email: partner.email ?? null,
          phone: partner.phone ?? null,
          partner_version: "3".repeat(64),
          partner_status: "available",
          available: Boolean(body.active),
        };
        suppliers.push(created);
        await route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            data: {
              id: created.id,
              partner_id: created.partner_id,
              active: created.active,
              revision: 1,
              services: created.services,
            },
          }),
        });
        return;
      }

      const supplierDetailMatch = url.pathname.match(
        /^\/api\/apollo\/v1\/parties\/suppliers\/([^/]+)$/,
      );
      if (supplierDetailMatch && request.method() === "PATCH") {
        const found = suppliers.find((item) => item.id === supplierDetailMatch[1]);
        const body = request.postDataJSON() as Record<string, unknown>;
        supplierPatchBodies.push(body);
        if (!found) {
          await route.fulfill({ status: 404, headers, json: { error: { code: "not_found" } } });
          return;
        }
        if (
          request.headers()["x-apollo-membership"] === reservationsMembership.id &&
          body.partner
        ) {
          await route.fulfill({
            status: 403,
            headers,
            json: {
              error: {
                code: "access_denied",
                message:
                  "Solo Configuración puede cambiar los datos compartidos de este proveedor. Puedes guardar los servicios sin modificar esos datos.",
              },
            },
          });
          return;
        }
        found.services = body.services as SupplierRecord["services"];
        found.active = body.active as boolean;
        found.revision += 1;
        const { id, partner_id, active, revision, services } = found;
        await route.fulfill({
          status: 200,
          headers,
          json: { data: { id, partner_id, active, revision, services } },
        });
        return;
      }
      if (supplierDetailMatch && request.method() === "GET") {
        const found = suppliers.find((item) => item.id === supplierDetailMatch[1]);
        await route.fulfill({
          status: found ? 200 : 404,
          headers,
          body: JSON.stringify(found ? { data: found } : { error: { code: "not_found" } }),
        });
        return;
      }
    }

    await route.fulfill({
      status: 200,
      headers,
      body: JSON.stringify({ data: [], page: 1, has_more: false }),
    });
  });

  return {
    setConflictOnce: () => {
      nextConflictOnce = true;
    },
    getPatchBodies: () => patchBodies,
    getCreateBodies: () => createBodies,
    getSupplierPatchBodies: () => supplierPatchBodies,
    getSupplierGetCount: () => supplierGetRequests.length,
    clearSupplierGetCount: () => {
      supplierGetRequests.length = 0;
    },
  };
}

test("catalog parties: agencies, duplicate link, policy-only edit, conflict, contacts, suppliers, capability isolation & 320px/dark axe", async ({
  page,
}, testInfo) => {
  const backend = await installMockPartiesBackend(page);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/catalogo?tab=agencias");
  await page.getByLabel("Perfil disponible").selectOption(adminMembership.id);
  await expect(page.getByText("Agencia Caribe Central")).toBeVisible();
  await expect(page.getByRole("link", { name: "Proveedores" })).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath("catalog-agencies-list-1440.png"),
    fullPage: true,
  });

  // 1. Create Agency & verify GET hydration with normalized RNC
  await page.getByRole("button", { name: "Nueva agencia" }).click();
  const createAgency = page.getByRole("region", { name: "Nueva agencia" });
  await createAgency.getByLabel("Nombre").fill("Agencia Coral Dorado");
  await createAgency.getByLabel("RNC").fill("101-888-999");
  await createAgency.getByLabel("Correo electrónico").fill("coral@example.invalid");
  await createAgency.getByLabel("Teléfono").fill("809-555-0404");
  await createAgency.getByLabel("Política de referencia").selectOption("required");
  await createAgency.getByRole("button", { name: "Guardar" }).click();

  await expect(
    page.getByText('Agencia "Agencia Coral Dorado" registrada correctamente.'),
  ).toBeVisible();
  await expect(page.getByText("RNC: 101888999")).toBeVisible();

  // 2. Duplicate 409 -> "Usar el registro existente" sends partner_id and no partner
  await page.getByRole("button", { name: "Nueva agencia" }).click();
  const dupAgency = page.getByRole("region", { name: "Nueva agencia" });
  await dupAgency.getByLabel("Nombre").fill("Tour Operador Atlántico");
  await dupAgency.getByRole("button", { name: "Guardar" }).click();
  await expect(
    dupAgency.getByText("Ya existe un registro con el mismo nombre o RNC"),
  ).toBeVisible();
  await dupAgency.getByRole("button", { name: "Usar el registro existente" }).click();
  await expect(
    page.getByText('Agencia "Tour Operador Atlántico" registrada correctamente.'),
  ).toBeVisible();

  const creates = backend.getCreateBodies();
  const linkBody = creates[creates.length - 1];
  expect(linkBody.partner_id).toBe(901);
  expect(linkBody.partner).toBeUndefined();

  // 3. Edit ONLY policy on Agencia Caribe Central -> partner MUST NOT travel in PATCH
  const caribeRow = page.locator("tr", { hasText: "Agencia Caribe Central" });
  await caribeRow.getByRole("button", { name: "Editar" }).click();
  const editCaribe = page.getByRole("region", { name: "Editar agencia: Agencia Caribe Central" });
  await editCaribe.getByLabel("Política de referencia").selectOption("required");
  await editCaribe.getByRole("button", { name: "Guardar" }).click();
  await expect(
    page.getByText('Agencia "Agencia Caribe Central" actualizada correctamente.'),
  ).toBeVisible();

  const patches = backend.getPatchBodies();
  expect(patches).toHaveLength(1);
  expect(patches[0].partner).toBeUndefined();
  expect(patches[0].expected_partner_version).toBeUndefined();

  // 4. 409 conflict preserves draft and shows side-by-side comparison + reload latest
  await caribeRow.getByRole("button", { name: "Editar" }).click();
  const editConflict = page.getByRole("region", {
    name: "Editar agencia: Agencia Caribe Central",
  });
  backend.setConflictOnce();
  await editConflict.getByLabel("Nombre").fill("Agencia Caribe Borrador");
  await editConflict.getByRole("button", { name: "Guardar" }).click();
  await expect(editConflict.getByText("El registro cambió mientras lo editabas")).toBeVisible();
  await expect(editConflict.getByText("Agencia Caribe Central (servidor)")).toBeVisible();
  await editConflict
    .getByRole("button", { name: "Descartar lo escrito y cargar última versión" })
    .click();
  await editConflict.getByRole("button", { name: "Cancelar" }).click();

  // 5. History displays canonical_fields cleanly ("Cambió: correo, teléfono")
  await caribeRow.getByRole("button", { name: "Historial" }).click();
  await expect(page.getByText("Ana Pérez")).toBeVisible();
  await expect(page.getByText("Cambió: correo, teléfono")).toBeVisible();
  await page.getByRole("button", { name: "Cerrar historial" }).click();

  // 6. Contacts flow: create on active agency, verify inactive agency blocks new contacts
  await caribeRow.getByRole("button", { name: "Contactos" }).click();
  await expect(page.getByText("Laura Reservas")).toBeVisible();
  await page.getByRole("button", { name: "Nuevo contacto" }).click();
  const createContact = page.getByRole("region", { name: "Nuevo contacto" });
  await createContact.getByLabel("Nombre").fill("Diego Ventas");
  await createContact.getByLabel("Correo electrónico").fill("diego@example.invalid");
  await createContact.getByRole("button", { name: "Guardar" }).click();
  await expect(page.getByText('Contacto "Diego Ventas" registrado correctamente.')).toBeVisible();
  await page.getByRole("button", { name: "Volver a agencias" }).click();

  const pausedRow = page.locator("tr", { hasText: "Agencia Pausada" });
  await pausedRow.getByRole("button", { name: "Contactos" }).click();
  await expect(page.getByText(/sus contactos aparecen como no disponibles/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Nuevo contacto" })).toHaveCount(0);
  await expect(page.getByText("No disponible", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Volver a agencias" }).click();

  // 7. Suppliers tab & archived partner explanation + 320px dark/light axe check
  await page.getByRole("link", { name: "Proveedores" }).click();
  await expect(page.getByText("Transporte Bávaro Express")).toBeVisible();
  await expect(page.getByText("Archivado en AureusERP", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Este registro está archivado en AureusERP. Solo puedes desactivarlo."),
  ).toBeVisible();

  const lightAxe = await new AxeBuilder({ page }).analyze();
  expect(lightAxe.violations).toEqual([]);

  await page.setViewportSize({ width: 320, height: 640 });
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    .toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("catalog-agencies-suppliers-320-light.png"),
    fullPage: true,
  });

  await page.getByLabel("Tema de la interfaz").selectOption("dark");
  const darkAxe = await new AxeBuilder({ page }).analyze();
  expect(darkAxe.violations).toEqual([]);

  // 8. Sales profile: Proveedores tab hidden & manual URL fires ZERO supplier API requests
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("banner").getByLabel("Perfil").selectOption(salesMembership.id);
  await expect(page.getByRole("link", { name: "Proveedores" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Agencias" })).toBeVisible();

  backend.clearSupplierGetCount();
  await page.goto("/app/catalogo?tab=proveedores");
  await page.getByLabel("Perfil disponible").selectOption(salesMembership.id);
  await expect(page.getByText("No tienes permiso para ver este apartado")).toBeVisible();
  expect(backend.getSupplierGetCount()).toBe(0);
  expect(page.url()).not.toContain("@");
  expect(page.url()).not.toContain("809-555");
});

test("Reservas puede editar servicios y conserva el borrador si se deniega un cambio compartido", async ({
  page,
}) => {
  const backend = await installMockPartiesBackend(page);
  await page.goto("/app/catalogo?tab=proveedores");
  await page.getByLabel("Perfil disponible").selectOption(reservationsMembership.id);
  await expect(page.getByRole("link", { name: "Proveedores" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Nuevo proveedor" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Activar|Desactivar)/ })).toHaveCount(0);

  const name = "Transporte Bávaro Express";
  const row = page.getByRole("row").filter({ hasText: name });
  await row.getByRole("button", { name: /Editar/ }).click();
  const editor = page.getByRole("region", { name: `Editar proveedor: ${name}` });
  await expect(editor.getByLabel("Proveedor activo para asignaciones operativas")).toHaveCount(0);
  const nameInput = editor.getByRole("textbox", { name: "Nombre", exact: true });
  const excursion = editor.getByRole("checkbox", { name: "Excursión", exact: true });
  await nameInput.fill("Nombre de borrador");
  await excursion.check();
  const save = editor.getByRole("button", { name: "Guardar", exact: true });
  await save.click();
  await expect(editor.getByRole("alert")).toContainText(
    "Solo Configuración puede cambiar los datos compartidos de este proveedor.",
  );
  await expect(nameInput).toHaveValue("Nombre de borrador");
  await expect(excursion).toBeChecked();
  expect(backend.getSupplierPatchBodies()[0]).toMatchObject({ active: true, expected_revision: 1 });

  await nameInput.fill(name);
  await save.click();
  await expect(page.getByText(`Proveedor "${name}" actualizado correctamente.`)).toBeVisible();
  expect(backend.getSupplierPatchBodies()[1]).toMatchObject({
    active: true,
    expected_revision: 1,
    services: ["excursion", "transport"],
  });
  expect(backend.getSupplierPatchBodies()[1]).not.toHaveProperty("partner");
});
