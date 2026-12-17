// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Membership } from "../src/api/identity-response";
import type {
  PartiesApi,
  PartyAgencyProfile,
  PartyAgencyRead,
  PartyContactProfile,
  PartyContactRead,
  PartySupplierProfile,
  PartySupplierRead,
} from "../src/api/parties-api";
import type { AuthGateway, AuthSnapshot } from "../src/app/auth-gateway";
import { hasCatalogTabAccess } from "../src/app/navigation";
import { CatalogPage } from "../src/app/pages/CatalogPage";
import { scopedQueryKey } from "../src/app/query-client";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { AgenciesSection } from "../src/features/catalog/AgenciesSection";
import {
  formatAgencyChangeSummary,
  formatContactChangeSummary,
  formatSupplierChangeSummary,
} from "../src/features/catalog/catalog-format";
import {
  buildCompanyPartnerPayload,
  buildContactPartnerPayload,
  didCompanyCanonicalChange,
  didContactCanonicalChange,
} from "../src/features/catalog/parties-helpers";
import { SuppliersSection } from "../src/features/catalog/SuppliersSection";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  parseCatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../src/lib/url-filters";

afterEach(cleanup);

const adminMembership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 3,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const reservationsMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const operationsMembership: Membership = {
  id: "32345678-1234-1234-1234-123456789abc",
  profile: "operations",
  label: "Operaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const salesMembership: Membership = {
  id: "42345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Comercial",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["sales.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const sampleAgency: PartyAgencyRead = {
  id: "aaaa1111-1111-4111-8111-111111111111",
  partner_id: 101,
  active: true,
  revision: 2,
  reference_policy: "optional",
  name: "Agencia Sol Caribe",
  email: "agencia-sol@example.invalid",
  phone: "809-555-0100",
  tax_id: "101202303",
  partner_version: "a".repeat(64),
  partner_status: "available",
  available: true,
};

const archivedAgency: PartyAgencyRead = {
  id: "aaaa2222-1111-4111-8111-111111111111",
  partner_id: 102,
  active: true,
  revision: 1,
  reference_policy: "unused",
  name: "Agencia Archivada",
  email: null,
  phone: null,
  tax_id: null,
  partner_version: "b".repeat(64),
  partner_status: "archived",
  available: false,
};

const sampleContact: PartyContactRead = {
  id: "bbbb1111-1111-4111-8111-111111111111",
  partner_id: 201,
  active: true,
  revision: 1,
  agency_id: sampleAgency.id,
  name: "María Comercial",
  email: "maria-priv@example.invalid",
  phone: "809-555-0155",
  partner_version: "c".repeat(64),
  partner_status: "available",
  available: true,
};

const sampleSupplier: PartySupplierRead = {
  id: "cccc1111-1111-4111-8111-111111111111",
  partner_id: 301,
  active: true,
  revision: 1,
  services: ["transport"],
  name: "Transporte Bávaro Express",
  email: "ops-transporte@example.invalid",
  phone: "809-555-0199",
  tax_id: "130998877",
  partner_version: "d".repeat(64),
  partner_status: "available",
  available: true,
};

function makePartiesMockApi(overrides?: Partial<PartiesApi>): PartiesApi {
  return {
    listAgencies: vi.fn().mockResolvedValue({
      data: [sampleAgency, archivedAgency],
      page: 1,
      has_more: false,
    }),
    getAgency: vi.fn().mockResolvedValue(sampleAgency),
    createAgency: vi.fn<PartiesApi["createAgency"]>().mockResolvedValue({
      id: "aaaa3333-1111-4111-8111-111111111111",
      partner_id: 109,
      active: true,
      revision: 1,
      reference_policy: "required",
    } satisfies PartyAgencyProfile),
    reviseAgency: vi.fn<PartiesApi["reviseAgency"]>().mockResolvedValue({
      id: sampleAgency.id,
      partner_id: sampleAgency.partner_id,
      active: sampleAgency.active,
      revision: sampleAgency.revision + 1,
      reference_policy: "required",
    } satisfies PartyAgencyProfile),
    getAgencyHistory: vi.fn().mockResolvedValue({
      data: [
        {
          operation_id: "dddd1111-1111-4111-8111-111111111111",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity_id: sampleAgency.id,
          before: {
            id: sampleAgency.id,
            partner_id: sampleAgency.partner_id,
            active: true,
            revision: 1,
            reference_policy: "unused",
          },
          after: {
            id: sampleAgency.id,
            partner_id: sampleAgency.partner_id,
            active: true,
            revision: 2,
            reference_policy: "optional",
          },
          canonical_fields: ["email", "phone"],
          occurred_at: "2026-12-17T06:00:00Z",
        },
      ],
      page: 1,
      has_more: false,
    }),
    listContacts: vi.fn().mockResolvedValue({
      data: [sampleContact],
      page: 1,
      has_more: false,
    }),
    getContact: vi.fn().mockResolvedValue(sampleContact),
    createContact: vi.fn<PartiesApi["createContact"]>().mockResolvedValue({
      id: "bbbb3333-1111-4111-8111-111111111111",
      partner_id: 209,
      active: true,
      revision: 1,
      agency_id: sampleAgency.id,
    } satisfies PartyContactProfile),
    reviseContact: vi.fn<PartiesApi["reviseContact"]>().mockResolvedValue({
      id: sampleContact.id,
      partner_id: sampleContact.partner_id,
      active: false,
      revision: 2,
      agency_id: sampleAgency.id,
    } satisfies PartyContactProfile),
    getContactHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    listSuppliers: vi.fn().mockResolvedValue({
      data: [sampleSupplier],
      page: 1,
      has_more: false,
    }),
    getSupplier: vi.fn().mockResolvedValue(sampleSupplier),
    createSupplier: vi.fn<PartiesApi["createSupplier"]>().mockResolvedValue({
      id: "cccc3333-1111-4111-8111-111111111111",
      partner_id: 309,
      active: true,
      revision: 1,
      services: ["excursion", "transport"],
    } satisfies PartySupplierProfile),
    reviseSupplier: vi.fn<PartiesApi["reviseSupplier"]>().mockResolvedValue({
      id: sampleSupplier.id,
      partner_id: sampleSupplier.partner_id,
      active: true,
      revision: 2,
      services: ["excursion", "transport"],
    } satisfies PartySupplierProfile),
    getSupplierHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    ...overrides,
  };
}

function RouterTestHarness({
  initialTab,
  queryClient,
  uiFactory,
}: {
  initialTab: CatalogUrlSearch["tab"];
  queryClient: QueryClient;
  uiFactory: (ctx: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
    queryClient: QueryClient;
  }) => ReactNode;
}) {
  const [search, setSearch] = useState<CatalogUrlSearch>({
    ...defaultCatalogUrlSearch,
    tab: initialTab,
  });
  return <>{uiFactory({ search, setSearch, queryClient })}</>;
}

function renderWithRouter(
  uiFactory: (ctx: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
    queryClient: QueryClient;
  }) => ReactNode,
  initialTab: CatalogUrlSearch["tab"] = "agencias",
) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });

  const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
  const catalogRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app/catalogo",
    component: () => (
      <RouterTestHarness initialTab={initialTab} queryClient={queryClient} uiFactory={uiFactory} />
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([catalogRoute]),
    history: createMemoryHistory({ initialEntries: [`/app/catalogo?tab=${initialTab}`] }),
  });

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <UnsavedChangesProvider>
          <RouterProvider router={router} />
        </UnsavedChangesProvider>
      </QueryClientProvider>,
    ),
  };
}

describe("catalog parties helpers, history & access rules", () => {
  it("parses and serializes agencias and proveedores filters without PII fields", () => {
    const parsedAgency = parseCatalogUrlSearch(
      "?tab=agencias&q=Sol&status=active&reference_policy=required&page=2&email=bad@example.com",
    );
    expect(parsedAgency).toEqual({
      ...defaultCatalogUrlSearch,
      tab: "agencias",
      q: "Sol",
      status: "active",
      reference_policy: "required",
      page: 2,
    });
    expect(serializeCatalogUrlSearch(parsedAgency)).toEqual({
      tab: "agencias",
      q: "Sol",
      status: "active",
      reference_policy: "required",
      page: 2,
    });

    const parsedSupplier = parseCatalogUrlSearch("?tab=proveedores&service=excursion");
    expect(parsedSupplier.tab).toBe("proveedores");
    expect(parsedSupplier.service).toBe("excursion");
    expect(serializeCatalogUrlSearch(parsedSupplier)).toEqual({
      tab: "proveedores",
      service: "excursion",
    });
  });

  it("enforces exact read capabilities for agencias and proveedores tabs", () => {
    expect(hasCatalogTabAccess(reservationsMembership, "agencias")).toBe(true);
    expect(hasCatalogTabAccess(reservationsMembership, "proveedores")).toBe(false);
    expect(hasCatalogTabAccess(salesMembership, "agencias")).toBe(true);
    expect(hasCatalogTabAccess(salesMembership, "proveedores")).toBe(false);
    expect(hasCatalogTabAccess(operationsMembership, "proveedores")).toBe(true);
    expect(hasCatalogTabAccess(operationsMembership, "agencias")).toBe(false);
    expect(hasCatalogTabAccess(adminMembership, "agencias")).toBe(true);
    expect(hasCatalogTabAccess(adminMembership, "proveedores")).toBe(true);
  });

  it("builds explicit canonical partner payloads and detects canonical edits accurately", () => {
    expect(
      buildCompanyPartnerPayload({
        name: "  Agencia Caribe ",
        tax_id: "",
        email: " ",
        phone: " 809-555-0100 ",
      }),
    ).toEqual({
      name: "Agencia Caribe",
      tax_id: null,
      email: null,
      phone: "809-555-0100",
    });

    const contactPayload = buildContactPartnerPayload({
      name: "Contacto Uno",
      email: "",
      phone: "",
    });
    expect(contactPayload).toEqual({
      name: "Contacto Uno",
      email: null,
      phone: null,
    });
    expect("tax_id" in contactPayload).toBe(false);

    expect(
      didCompanyCanonicalChange(
        {
          name: "Agencia Sol Caribe",
          tax_id: "101-202-303",
          email: "agencia-sol@example.invalid",
          phone: "809-555-0100",
        },
        sampleAgency,
      ),
    ).toBe(false);
    expect(
      didCompanyCanonicalChange(
        {
          name: "Agencia Sol Caribe",
          tax_id: "101202303",
          email: "nuevo@example.invalid",
          phone: "809-555-0100",
        },
        sampleAgency,
      ),
    ).toBe(true);
    expect(
      didContactCanonicalChange(
        { name: "María Comercial", email: "maria-priv@example.invalid", phone: "809-555-0155" },
        sampleContact,
      ),
    ).toBe(false);
  });

  it("formats history without inventing before/after canonical PII values", () => {
    const agencyLines = formatAgencyChangeSummary({
      operation_id: "op-1",
      actor_user_id: 7,
      actor_name: "Ana Pérez",
      entity_id: sampleAgency.id,
      before: {
        id: sampleAgency.id,
        partner_id: sampleAgency.partner_id,
        active: true,
        revision: 1,
        reference_policy: "unused",
      },
      after: {
        id: sampleAgency.id,
        partner_id: sampleAgency.partner_id,
        active: false,
        revision: 2,
        reference_policy: "required",
      },
      canonical_fields: ["email", "phone"],
      occurred_at: "2026-12-17T06:00:00Z",
    });

    expect(agencyLines).toEqual([
      "Cambió: correo, teléfono",
      "Política de referencia: No utilizada → Obligatoria",
      "Estado: Activa → Inactiva",
    ]);

    expect(
      formatContactChangeSummary({
        operation_id: "op-2",
        actor_user_id: 9,
        actor_name: null,
        entity_id: sampleContact.id,
        before: null,
        after: {
          id: sampleContact.id,
          partner_id: 201,
          active: true,
          revision: 1,
          agency_id: sampleAgency.id,
        },
        canonical_fields: ["name", "email"],
        occurred_at: "2026-12-17T06:05:00Z",
      }),
    ).toEqual(["Registro inicial creado", "Cambió: nombre, correo", "Estado: Activo"]);

    expect(
      formatSupplierChangeSummary({
        operation_id: "op-3",
        actor_user_id: 7,
        actor_name: "Ana Pérez",
        entity_id: sampleSupplier.id,
        before: {
          id: sampleSupplier.id,
          partner_id: 301,
          active: true,
          revision: 1,
          services: ["transport"],
        },
        after: {
          id: sampleSupplier.id,
          partner_id: 301,
          active: true,
          revision: 2,
          services: ["excursion", "transport"],
        },
        canonical_fields: [],
        occurred_at: "2026-12-17T06:10:00Z",
      }),
    ).toEqual(["Servicios: Transporte → Excursión, Transporte"]);
  });
});

describe("AgenciesSection, ContactsPanel & SuppliersSection", () => {
  it("omits partner on policy-only edit, sends explicit canonical keys on canonical edit, and refetches after write", async () => {
    const reviseAgency = vi.fn<PartiesApi["reviseAgency"]>().mockResolvedValue({
      id: sampleAgency.id,
      partner_id: sampleAgency.partner_id,
      active: true,
      revision: 3,
      reference_policy: "required",
    });
    const getAgency = vi
      .fn<PartiesApi["getAgency"]>()
      .mockResolvedValue({ ...sampleAgency, revision: 3, reference_policy: "required" });
    const api = makePartiesMockApi({ reviseAgency, getAgency });

    const { queryClient } = renderWithRouter(({ search, setSearch }) => (
      <AgenciesSection
        partiesApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Agencia Sol Caribe");

    // 1. Edit ONLY reference_policy -> partner and expected_partner_version MUST be omitted
    await userEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]);
    const editRegion = screen.getByRole("region", {
      name: es.catalog.agencies.editHeading("Agencia Sol Caribe"),
    });
    await userEvent.selectOptions(
      within(editRegion).getByLabelText(es.catalog.agencies.policyLabel),
      "required",
    );
    await userEvent.click(within(editRegion).getByRole("button", { name: "Guardar" }));

    await screen.findByText(es.catalog.agencies.updatedNotice("Agencia Sol Caribe"));
    expect(reviseAgency).toHaveBeenCalledTimes(1);
    const policyOnlyPayload = reviseAgency.mock.calls[0][3];
    expect(policyOnlyPayload).not.toHaveProperty("partner");
    expect(policyOnlyPayload).not.toHaveProperty("expected_partner_version");
    expect(policyOnlyPayload.reference_policy).toBe("required");
    expect(getAgency).toHaveBeenCalledWith(adminMembership, sampleAgency.id);

    // 2. Edit canonical field (email cleared) -> ALL canonical keys sent explicitly with partner_version
    await userEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]);
    const editRegion2 = screen.getByRole("region", {
      name: es.catalog.agencies.editHeading("Agencia Sol Caribe"),
    });
    const emailInput = within(editRegion2).getByLabelText(es.catalog.parties.emailLabel);
    await userEvent.clear(emailInput);
    await userEvent.click(within(editRegion2).getByRole("button", { name: "Guardar" }));

    expect(reviseAgency).toHaveBeenCalledTimes(2);
    const canonicalPayload = reviseAgency.mock.calls[1][3];
    expect(canonicalPayload).toMatchObject({
      expected_partner_version: sampleAgency.partner_version,
      partner: {
        name: "Agencia Sol Caribe",
        tax_id: "101202303",
        email: null,
        phone: "809-555-0100",
      },
    });

    // 3. Privacy: no email or phone appears in TanStack Query keys
    const allKeysJson = JSON.stringify(
      queryClient
        .getQueryCache()
        .getAll()
        .map((q) => q.queryKey),
    );
    expect(allKeysJson).not.toContain("agencia-sol@example.invalid");
    expect(allKeysJson).not.toContain("809-555-0100");
  });

  it("handles 409 party_duplicate: links with partner_id + new operation_id, and handles repeated duplicate in list", async () => {
    const createAgency = vi
      .fn<PartiesApi["createAgency"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "party_duplicate", "Duplicado", {
          existingPartnerId: 501,
          uncertain: false,
        }),
      )
      .mockResolvedValueOnce({
        id: "aaaa9999-1111-4111-8111-111111111111",
        partner_id: 501,
        active: true,
        revision: 1,
        reference_policy: "optional",
      })
      .mockRejectedValueOnce(
        new ApiRequestError(409, "party_duplicate", "Duplicado", {
          existingPartnerId: 101,
          uncertain: false,
        }),
      )
      .mockRejectedValueOnce(
        new ApiRequestError(409, "party_duplicate", "Ya existe perfil", {
          existingPartnerId: 101,
          uncertain: false,
        }),
      );
    const getAgency = vi.fn<PartiesApi["getAgency"]>().mockResolvedValue({
      ...sampleAgency,
      id: "aaaa9999-1111-4111-8111-111111111111",
      partner_id: 501,
      name: "Socio Reutilizado SA",
      email: "canonico@example.invalid",
      phone: "809-555-0888",
      tax_id: "999888777",
    });

    const listAgencies = vi.fn<PartiesApi["listAgencies"]>().mockResolvedValue({
      data: [sampleAgency],
      page: 1,
      has_more: false,
    });
    const api = makePartiesMockApi({ createAgency, getAgency, listAgencies });

    renderWithRouter(({ search, setSearch }) => (
      <AgenciesSection
        partiesApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Agencia Sol Caribe");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createAgency }));
    const createRegion = screen.getByRole("region", {
      name: es.catalog.agencies.createHeading,
    });
    await userEvent.type(
      within(createRegion).getByLabelText(es.catalog.parties.nameLabel),
      "Socio Nuevo",
    );
    await userEvent.click(within(createRegion).getByRole("button", { name: "Guardar" }));

    expect(await within(createRegion).findByText(es.catalog.parties.duplicateTitle)).toBeTruthy();
    expect(within(createRegion).getByText(es.catalog.parties.duplicateDescription)).toBeTruthy();

    await userEvent.click(
      within(createRegion).getByRole("button", { name: es.catalog.actions.useExistingPartner }),
    );

    await screen.findByText(es.catalog.agencies.createdNotice("Socio Reutilizado SA"));
    expect(createAgency).toHaveBeenCalledTimes(2);
    const firstPayload = createAgency.mock.calls[0][2];
    const linkPayload = createAgency.mock.calls[1][2];
    expect(linkPayload).toMatchObject({ partner_id: 501 });
    expect(linkPayload).not.toHaveProperty("partner");
    expect(linkPayload.operation_id).not.toBe(firstPayload.operation_id);

    // Second scenario: link also responds 409 party_duplicate -> explains already in list + search action
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createAgency }));
    const createRegion2 = screen.getByRole("region", {
      name: es.catalog.agencies.createHeading,
    });
    await userEvent.type(
      within(createRegion2).getByLabelText(es.catalog.parties.nameLabel),
      "Agencia Sol Caribe",
    );
    await userEvent.click(within(createRegion2).getByRole("button", { name: "Guardar" }));
    await userEvent.click(
      await within(createRegion2).findByRole("button", {
        name: es.catalog.actions.useExistingPartner,
      }),
    );

    expect(
      await within(createRegion2).findByText(es.catalog.parties.duplicateAlreadyInListTitle),
    ).toBeTruthy();
    await userEvent.click(
      within(createRegion2).getByRole("button", { name: es.catalog.actions.searchInList }),
    );
    await waitFor(() => {
      expect(listAgencies).toHaveBeenLastCalledWith(
        adminMembership,
        expect.objectContaining({ q: "Agencia Sol Caribe", page: 1 }),
        expect.any(AbortSignal),
      );
    });
  });

  it("shows archived partner_status explanation allowing only Deactivate, and blocks creating contacts when agency is inactive", async () => {
    const inactiveAgency: PartyAgencyRead = {
      ...sampleAgency,
      id: "aaaa4444-1111-4111-8111-111111111111",
      active: false,
      available: false,
      name: "Agencia Inactiva",
    };
    const unavailableContact: PartyContactRead = {
      ...sampleContact,
      agency_id: inactiveAgency.id,
      available: false,
    };
    const api = makePartiesMockApi({
      listAgencies: vi.fn().mockResolvedValue({
        data: [archivedAgency, inactiveAgency],
        page: 1,
        has_more: false,
      }),
      listContacts: vi.fn().mockResolvedValue({
        data: [unavailableContact],
        page: 1,
        has_more: false,
      }),
    });

    renderWithRouter(({ search, setSearch }) => (
      <AgenciesSection
        partiesApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Agencia Archivada");
    expect(screen.getByText(es.catalog.parties.archivedBadge)).toBeTruthy();
    expect(screen.getByText(es.catalog.parties.archivedExplanation)).toBeTruthy();

    // Archived active agency allows Desactivar + Historial + Contactos, NOT Editar
    const archivedRow = screen.getByText("Agencia Archivada").closest("tr") as HTMLTableRowElement;
    expect(within(archivedRow).queryByRole("button", { name: es.catalog.actions.edit })).toBeNull();
    expect(
      within(archivedRow).getByRole("button", { name: es.catalog.actions.deactivate }),
    ).toBeTruthy();

    // Inactive agency does NOT duplicate "Inactiva" + "No disponible" badges
    const inactiveRow = screen.getByText("Agencia Inactiva").closest("tr") as HTMLTableRowElement;
    expect(within(inactiveRow).getByText(es.catalog.agencies.statusInactive)).toBeTruthy();
    expect(within(inactiveRow).queryByText(es.catalog.parties.unavailableBadge)).toBeNull();

    // Open contacts of inactiveAgency -> banner explains unavailable, no "Nuevo contacto", no "Editar"
    await userEvent.click(
      within(inactiveRow).getByRole("button", { name: es.catalog.actions.contacts }),
    );
    expect(await screen.findByText(es.catalog.contacts.agencyInactiveNotice)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.catalog.actions.createContact })).toBeNull();
    expect(await screen.findByText("María Comercial")).toBeTruthy();
    expect(screen.getByText(es.catalog.parties.unavailableBadge)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.catalog.actions.edit })).toBeNull();
  });

  it("supports Suppliers CRUD with services checkboxes and sends no partner on services-only edit", async () => {
    const reviseSupplier = vi.fn<PartiesApi["reviseSupplier"]>().mockResolvedValue({
      id: sampleSupplier.id,
      partner_id: sampleSupplier.partner_id,
      active: true,
      revision: 2,
      services: ["excursion", "transport"],
    });
    const getSupplier = vi.fn<PartiesApi["getSupplier"]>().mockResolvedValue({
      ...sampleSupplier,
      revision: 2,
      services: ["excursion", "transport"],
    });
    const api = makePartiesMockApi({ reviseSupplier, getSupplier });

    renderWithRouter(
      ({ search, setSearch }) => (
        <SuppliersSection
          partiesApi={api}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "proveedores",
    );

    await screen.findByText("Transporte Bávaro Express");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
    const editRegion = screen.getByRole("region", {
      name: es.catalog.suppliers.editHeading("Transporte Bávaro Express"),
    });
    await userEvent.click(within(editRegion).getByLabelText(es.catalog.parties.services.excursion));
    await userEvent.click(within(editRegion).getByRole("button", { name: "Guardar" }));

    await screen.findByText(es.catalog.suppliers.updatedNotice("Transporte Bávaro Express"));
    expect(reviseSupplier).toHaveBeenCalledTimes(1);
    const payload = reviseSupplier.mock.calls[0][3];
    expect(payload.services).toEqual(["excursion", "transport"]);
    expect(payload).not.toHaveProperty("partner");
    expect(payload).not.toHaveProperty("expected_partner_version");
  });

  it("does not pre-check supplier services on create and blocks duplicate linking when no service is selected", async () => {
    const createSupplier = vi.fn<PartiesApi["createSupplier"]>().mockRejectedValueOnce(
      new ApiRequestError(409, "party_duplicate", "Duplicado", {
        existingPartnerId: 901,
        uncertain: false,
      }),
    );
    const api = makePartiesMockApi({ createSupplier });

    renderWithRouter(
      ({ search, setSearch }) => (
        <SuppliersSection
          partiesApi={api}
          membership={adminMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "proveedores",
    );

    await screen.findByText("Transporte Bávaro Express");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.createSupplier }));
    const createRegion = screen.getByRole("region", { name: es.catalog.suppliers.createHeading });

    // Create starts with NO pre-selected service
    const transportBox = within(createRegion).getByLabelText<HTMLInputElement>(
      es.catalog.parties.services.transport,
    );
    const excursionBox = within(createRegion).getByLabelText<HTMLInputElement>(
      es.catalog.parties.services.excursion,
    );
    expect(transportBox.checked).toBe(false);
    expect(excursionBox.checked).toBe(false);

    // Select Excursion -> trigger 409 duplicate -> then uncheck Excursion -> click "Usar el registro existente"
    await userEvent.type(
      within(createRegion).getByLabelText(es.catalog.parties.nameLabel),
      "Operador Existente",
    );
    await userEvent.click(excursionBox);
    await userEvent.click(within(createRegion).getByRole("button", { name: "Guardar" }));
    expect(await within(createRegion).findByText(es.catalog.parties.duplicateTitle)).toBeTruthy();

    await userEvent.click(excursionBox);
    expect(excursionBox.checked).toBe(false);
    await userEvent.click(
      within(createRegion).getByRole("button", { name: es.catalog.actions.useExistingPartner }),
    );
    expect(
      (await within(createRegion).findAllByText(es.catalog.parties.serviceRequired)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(createSupplier).toHaveBeenCalledTimes(1);
  });

  it("hides Proveedores tab for reservations and rejects manual /app/catalogo?tab=proveedores with zero API requests", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: [], page: 1, has_more: false }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchSpy);

    try {
      const authSnapshot: AuthSnapshot = {
        status: "ready",
        csrfToken: "csrf-1",
        identity: {
          user_id: 7,
          operator_id: "alcega-rd",
          memberships: [reservationsMembership],
        },
        membership: reservationsMembership,
      };
      const authGateway: AuthGateway = {
        subscribe: () => () => {},
        getSnapshot: () => authSnapshot,
        bootstrap: async () => authSnapshot,
        selectMembership: async () => reservationsMembership,
        revalidateActiveMembership: async () => true,
        logout: async () => {},
        invalidate: () => {},
        onCacheClear: () => () => {},
        syncFromAccessWorkspace: () => {},
        getLoginUrl: () => "/access",
        navigateToLogin: () => {},
      };

      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
      const catalogRoute = createRoute({
        getParentRoute: () => rootRoute,
        path: "/app/catalogo",
        component: () => (
          <CatalogPage
            authGateway={authGateway}
            search={{ ...defaultCatalogUrlSearch, tab: "proveedores" }}
            onNavigateSearch={() => {}}
          />
        ),
      });
      const router = createRouter({
        routeTree: rootRoute.addChildren([catalogRoute]),
        history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=proveedores"] }),
      });

      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );

      expect(await screen.findByText(es.catalog.tabAccessDeniedTitle)).toBeTruthy();
      const subnav = screen.getByRole("navigation", { name: es.catalog.tabsLabel });
      expect(within(subnav).getByRole("link", { name: es.catalog.tabs.agencias })).toBeTruthy();
      expect(within(subnav).queryByRole("link", { name: es.catalog.tabs.proveedores })).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();

      // Verify scopedQueryKey keeps cache keys clean when invoked for parties
      const sampleKey = scopedQueryKey(adminMembership, "catalog", "agencies", "list", {
        q: "Sol",
        active: "true",
        page: 1,
      });
      expect(JSON.stringify(sampleKey)).toContain(adminMembership.id);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("shows postSaveFetchFailed when post-save GET fails and reopens edit with reloaded revision from list", async () => {
    const revisedAgencyV2: PartyAgencyRead = {
      ...sampleAgency,
      revision: 2,
      reference_policy: "required",
    };
    const revisedAgencyV3: PartyAgencyProfile = {
      id: sampleAgency.id,
      partner_id: sampleAgency.partner_id,
      active: true,
      revision: 3,
      reference_policy: "unused",
    };

    let savedOnce = false;
    const listAgencies = vi.fn<PartiesApi["listAgencies"]>().mockImplementation(async () => ({
      data: [savedOnce ? revisedAgencyV2 : sampleAgency],
      page: 1,
      has_more: false,
    }));
    const reviseAgency = vi.fn<PartiesApi["reviseAgency"]>().mockImplementation(async () => {
      savedOnce = true;
      return {
        id: sampleAgency.id,
        partner_id: sampleAgency.partner_id,
        active: true,
        revision: 2,
        reference_policy: "required",
      };
    });
    reviseAgency.mockResolvedValueOnce({
      id: sampleAgency.id,
      partner_id: sampleAgency.partner_id,
      active: true,
      revision: 2,
      reference_policy: "required",
    });
    reviseAgency.mockResolvedValueOnce(revisedAgencyV3);

    const getAgency = vi
      .fn<PartiesApi["getAgency"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "unavailable", "Sin conexión al recargar"))
      .mockResolvedValueOnce(revisedAgencyV2);

    const api = makePartiesMockApi({ listAgencies, reviseAgency, getAgency });

    renderWithRouter(({ search, setSearch }) => (
      <AgenciesSection
        partiesApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Agencia Sol Caribe");
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.edit }));

    const editRegion1 = await screen.findByRole("region", {
      name: es.catalog.agencies.editHeading("Agencia Sol Caribe"),
    });
    await userEvent.selectOptions(
      within(editRegion1).getByLabelText(es.catalog.agencies.policyLabel),
      "required",
    );
    await userEvent.click(
      within(editRegion1).getByRole("button", { name: es.catalog.actions.save }),
    );

    // Post-save GET failed -> shows base updated notice + postSaveFetchFailed warning
    expect(
      await screen.findByText(new RegExp(es.catalog.parties.postSaveFetchFailed)),
    ).toBeTruthy();

    // List invalidation refetches revisedAgencyV2 -> reopening Edit uses expected_revision: 2
    await userEvent.click(await screen.findByRole("button", { name: es.catalog.actions.edit }));
    const editRegion2 = await screen.findByRole("region", {
      name: es.catalog.agencies.editHeading("Agencia Sol Caribe"),
    });
    await userEvent.selectOptions(
      within(editRegion2).getByLabelText(es.catalog.agencies.policyLabel),
      "unused",
    );
    await userEvent.click(
      within(editRegion2).getByRole("button", { name: es.catalog.actions.save }),
    );

    await waitFor(() => expect(reviseAgency).toHaveBeenCalledTimes(2));
    expect(reviseAgency.mock.calls[1][3]).toMatchObject({ expected_revision: 2 });
  });
});
