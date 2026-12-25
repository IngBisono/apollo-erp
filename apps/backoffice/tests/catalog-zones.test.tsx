// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type CatalogApi, type CatalogZone, createCatalogApi } from "../src/api/catalog-api";
import type { Identity, Membership } from "../src/api/identity-response";
import { createApolloAuthGateway, type SessionClient } from "../src/app/auth-gateway";
import { BusinessApp } from "../src/app/BusinessApp";
import { createBusinessQueryClient, scopedQueryKey } from "../src/app/query-client";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import {
  formatCatalogActorLabel,
  formatCatalogInstant,
  formatZoneChangeSummary,
} from "../src/features/catalog/catalog-format";
import { ZonesSection } from "../src/features/catalog/ZonesSection";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  type CatalogUrlSearch,
  defaultCatalogUrlSearch,
  parseCatalogUrlSearch,
  serializeCatalogUrlSearch,
} from "../src/lib/url-filters";

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

const adminMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 4,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const readerMembership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Punta Cana",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const sampleZone: CatalogZone = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  code: "PUJ-NORTE",
  name: "Bávaro Norte",
  active: true,
  revision: 2,
};

function renderWithRouterAndQuery(
  ui: (props: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => React.ReactNode,
  membership: Membership = adminMembership,
) {
  const identity: Identity = {
    user_id: 7,
    operator_id: "alcega-rd",
    memberships: [membership],
  };
  const sessionApi: SessionClient = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf-1" }),
    login: vi.fn(),
    logout: vi.fn(),
  };
  const authGateway = createApolloAuthGateway({
    sessionApi,
    identityApi: {
      identity: vi.fn().mockResolvedValue(identity),
      context: vi.fn().mockResolvedValue(membership),
      area: vi.fn(),
    },
    navigate: vi.fn(),
  });
  authGateway.syncFromAccessWorkspace("csrf-1", identity, membership);
  const queryClient = createBusinessQueryClient(authGateway);

  let currentSearch: CatalogUrlSearch = { ...defaultCatalogUrlSearch };
  let triggerRerender: (() => void) | null = null;

  const rootRoute = createRootRoute({
    component: () => {
      return (
        <UnsavedChangesProvider>
          {ui({
            search: currentSearch,
            setSearch: (next) => {
              currentSearch = next;
              triggerRerender?.();
            },
          })}
        </UnsavedChangesProvider>
      );
    },
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({
        getParentRoute: () => rootRoute,
        path: "/app/catalogo",
        component: () => null,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/app/catalogo"] }),
  });

  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );

  triggerRerender = () =>
    view.rerender(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

  return { queryClient, getSearch: () => currentSearch };
}

describe("Catalog helpers and contract client", () => {
  it("parses and serializes catalog URL search parameters cleanly", () => {
    const parsed = parseCatalogUrlSearch(
      `?tab=lugares&q=%20Hard%20Rock%20&status=inactive&type=lodging&zone_id=${sampleZone.id}&page=3`,
    );
    expect(parsed).toEqual({
      ...defaultCatalogUrlSearch,
      tab: "lugares",
      q: "Hard Rock",
      status: "inactive",
      type: "lodging",
      zone_id: sampleZone.id,
      page: 3,
    });

    expect(serializeCatalogUrlSearch(defaultCatalogUrlSearch)).toEqual({});
    expect(parseCatalogUrlSearch("?tab=invalid&zone_id=not-uuid&page=0")).toEqual(
      defaultCatalogUrlSearch,
    );
  });

  it("formats catalog instants in America/Santo_Domingo and produces Spanish field diffs without JSON", () => {
    const formatted = formatCatalogInstant("2026-12-17T04:15:00Z");
    expect(formatted).not.toContain("2026-12-17T04:15:00Z");
    expect(formatted).toContain("17");

    const initialLines = formatZoneChangeSummary({
      operation_id: "11111111-1111-4111-8111-111111111111",
      actor_user_id: 7,
      actor_name: "Ana Pérez",
      entity: "zones",
      entity_id: sampleZone.id,
      before: null,
      after: sampleZone,
      occurred_at: "2026-12-17T04:15:00Z",
    });
    expect(initialLines[0]).toBe("Registro inicial creado");
    expect(initialLines.join(" ")).not.toContain("{");
    expect(initialLines.join(" ")).toContain("PUJ-NORTE");

    const updateLines = formatZoneChangeSummary({
      operation_id: "22222222-2222-4222-8222-222222222222",
      actor_user_id: 9,
      actor_name: null,
      entity: "zones",
      entity_id: sampleZone.id,
      before: sampleZone,
      after: { ...sampleZone, name: "Bávaro Centro", active: false, revision: 3 },
      occurred_at: "2026-12-17T05:00:00Z",
    });
    expect(updateLines).toContain("Nombre: Bávaro Norte → Bávaro Centro");
    expect(updateLines).toContain("Estado: Activa → Inactiva");

    expect(formatCatalogActorLabel(7, "Ana Pérez")).toBe("Ana Pérez");
    expect(formatCatalogActorLabel(7, "  ")).toBe("Usuario #7");
    expect(formatCatalogActorLabel(7)).toBe("Usuario #7");
  });

  it("sends membership + CSRF headers on catalog mutations and maps 409 catalog_duplicate", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "catalog_duplicate",
            message: "Ya existe una zona igual.",
            existing_id: sampleZone.id,
          },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );
    const api = createCatalogApi("http://localhost", transport);

    await expect(
      api.createZone(adminMembership, "csrf-token-1", {
        operation_id: "33333333-3333-4333-8333-333333333333",
        expected_revision: 0,
        code: "PUJ-NORTE",
        name: "Bávaro Norte",
        active: true,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: "catalog_duplicate",
      existingId: sampleZone.id,
      uncertain: false,
    });

    const firstCall = transport.mock.calls[0]?.[0] as Request;
    expect(firstCall.headers.get("X-Apollo-Membership")).toBe(adminMembership.id);
    expect(firstCall.headers.get("X-CSRF-TOKEN")).toBe("csrf-token-1");
  });
});

describe("ZonesSection", () => {
  function makeMockCatalogApi(overrides?: Partial<CatalogApi>): CatalogApi {
    return {
      listZones: vi.fn().mockResolvedValue({ data: [sampleZone], page: 1, has_more: false }),
      getZone: vi.fn().mockResolvedValue(sampleZone),
      createZone: vi.fn().mockResolvedValue({
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
        code: "PUJ-SUR",
        name: "Punta Cana Sur",
        active: true,
        revision: 1,
      }),
      reviseZone: vi.fn().mockResolvedValue({ ...sampleZone, revision: 3 }),
      getZoneHistory: vi.fn().mockResolvedValue({
        data: [
          {
            operation_id: "44444444-4444-4444-8444-444444444444",
            actor_user_id: 7,
            actor_name: "Ana Pérez",
            entity: "zones",
            entity_id: sampleZone.id,
            before: null,
            after: sampleZone,
            occurred_at: "2026-12-17T04:15:00Z",
          },
        ],
        page: 1,
        has_more: false,
      }),
      listPlaces: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
      getPlace: vi.fn().mockRejectedValue(new Error("not mocked")),
      createPlace: vi.fn().mockRejectedValue(new Error("not mocked")),
      revisePlace: vi.fn().mockRejectedValue(new Error("not mocked")),
      getPlaceHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
      ...overrides,
    };
  }

  it("scopes cache keys by membership id+revision, supports duplicate link and legible history", async () => {
    const existingZone: CatalogZone = {
      id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc3",
      code: "SDQ-ESTE",
      name: "Zona Este",
      active: true,
      revision: 5,
    };
    const api = makeMockCatalogApi({
      createZone: vi.fn().mockRejectedValueOnce(
        new ApiRequestError(409, "catalog_duplicate", "Registro duplicado", {
          existingId: existingZone.id,
          uncertain: false,
        }),
      ),
      getZone: vi.fn().mockResolvedValueOnce(existingZone),
    });

    const { queryClient } = renderWithRouterAndQuery(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Bávaro Norte");
    expect(
      queryClient.getQueryData(scopedQueryKey(adminMembership, "catalog", "zones", "", "all", 1)),
    ).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Nueva zona" }));
    await userEvent.type(screen.getByLabelText("Código"), "SDQ-ESTE");
    await userEvent.type(screen.getByLabelText("Nombre"), "Zona Este");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    expect(await screen.findByText("Registro duplicado")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Abrir registro existente" }));

    await screen.findByRole("heading", { name: "Editar zona: Zona Este" });

    // Open history drawer/panel for existing row and confirm readable Spanish text without raw JSON
    await userEvent.click(screen.getByRole("button", { name: "Historial" }));
    expect(await screen.findByText("Ana Pérez")).toBeTruthy();
    expect(screen.getByText("Registro inicial creado")).toBeTruthy();
  });

  it("points at the field that is wrong and accepts a code typed in lower case", async () => {
    const api = makeMockCatalogApi();
    renderWithRouterAndQuery(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    await userEvent.click(await screen.findByRole("button", { name: "Nueva zona" }));
    const code = screen.getByLabelText("Código");
    await userEvent.type(code, "-puj");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(code.getAttribute("aria-invalid")).toBe("true"));
    expect(screen.getByLabelText("Nombre").getAttribute("aria-invalid")).toBe("true");
    expect(api.createZone).not.toHaveBeenCalled();

    await userEvent.clear(code);
    await userEvent.type(code, "puj-sur");
    await userEvent.type(screen.getByLabelText("Nombre"), "Punta Cana Sur");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(api.createZone).toHaveBeenCalledOnce());
    expect(vi.mocked(api.createZone).mock.calls[0][2].code).toBe("PUJ-SUR");
  });

  it("preserves typed changes on 409 conflict and reloads latest version on demand", async () => {
    const revisedOnServer: CatalogZone = { ...sampleZone, name: "Bávaro Norte v3", revision: 3 };
    const api = makeMockCatalogApi({
      reviseZone: vi
        .fn()
        .mockRejectedValueOnce(
          new ApiRequestError(409, "conflict", "Conflicto", { uncertain: false }),
        )
        .mockResolvedValueOnce({ ...revisedOnServer, name: "Bávaro Editado", revision: 4 }),
      getZone: vi.fn().mockResolvedValueOnce(revisedOnServer),
    });

    renderWithRouterAndQuery(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Bávaro Norte");
    await userEvent.click(screen.getByRole("button", { name: "Editar" }));
    const nameInput = screen.getByLabelText<HTMLInputElement>("Nombre");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Mi borrador");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("El registro cambió mientras lo editabas");
    expect(alert.textContent).toContain("descartará lo escrito");
    expect(nameInput.value).toBe("Mi borrador");
    expect(await screen.findByText("Última versión del servidor")).toBeTruthy();
    expect(screen.getByText("Bávaro Norte v3")).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: "Descartar lo escrito y cargar última versión" }),
    );
    await waitFor(() => {
      expect(screen.getByLabelText<HTMLInputElement>("Nombre").value).toBe("Bávaro Norte v3");
    });
  });

  it("always shows UncertainOperationBanner via ValidatedForm and hides write actions for read-only profiles", async () => {
    const api = makeMockCatalogApi({
      createZone: vi
        .fn()
        .mockRejectedValueOnce(
          new ApiRequestError(503, "unavailable", "Temporal", { uncertain: true }),
        ),
    });

    const first = renderWithRouterAndQuery(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Bávaro Norte");
    await userEvent.click(screen.getByRole("button", { name: "Nueva zona" }));
    await userEvent.type(screen.getByLabelText("Código"), "SDQ-99");
    await userEvent.type(screen.getByLabelText("Nombre"), "Zona 99");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Resultado incierto en el envío anterior");

    // Unsaved changes ask for confirmation when cancelling dirty form
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Salir y descartar" }));
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Nueva zona" })).toBeNull());

    cleanup();
    void first;

    // Read-only profile sees list & history, zero create/edit/toggle actions
    renderWithRouterAndQuery(
      ({ search, setSearch }) => (
        <ZonesSection
          catalogApi={api}
          membership={readerMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      readerMembership,
    );

    await screen.findByText("Bávaro Norte");
    expect(screen.getByText(/acceso de solo lectura/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Nueva zona" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Desactivar" })).toBeNull();
    expect(screen.getByRole("button", { name: "Historial" })).toBeTruthy();
  });

  it("wires /app/catalogo inside BusinessApp and enforces section capability rules", async () => {
    const noCatalogCapability: Membership = {
      ...readerMembership,
      id: "99999999-1234-1234-1234-123456789abc",
      profile: "administrator",
      label: "Solo auditoría de usuarios",
      capabilities: ["administration.view"],
    };
    const identity: Identity = {
      user_id: 7,
      operator_id: "alcega-rd",
      memberships: [noCatalogCapability],
    };
    const authGateway = createApolloAuthGateway({
      sessionApi: {
        read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf-1" }),
        login: vi.fn(),
        logout: vi.fn(),
      },
      identityApi: {
        identity: vi.fn().mockResolvedValue(identity),
        context: vi.fn().mockResolvedValue(noCatalogCapability),
        area: vi.fn(),
      },
      navigate: vi.fn(),
      getCurrentPath: () => "/app/catalogo",
    });

    render(
      <BusinessApp
        authGateway={authGateway}
        onNavigateExternal={vi.fn()}
        currentPath="/app/catalogo"
        history={createMemoryHistory({ initialEntries: ["/app/catalogo"] })}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Sin permiso para esta sección" }),
    ).toBeTruthy();
  });

  function setupRealCatalogApp(other = readerMembership) {
    const identity: Identity = {
      user_id: 7,
      operator_id: "alcega-rd",
      memberships: [adminMembership, other],
    };
    const sessionApi: SessionClient = {
      read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf-1" }),
      login: vi.fn(),
      logout: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "csrf-2" }),
    };
    const navigate = vi.fn();
    const authGateway = createApolloAuthGateway({
      sessionApi,
      identityApi: {
        identity: vi.fn().mockResolvedValue(identity),
        context: vi
          .fn()
          .mockImplementation(async (_id, id) => (id === other.id ? other : adminMembership)),
        area: vi.fn(),
      },
      navigate,
      getCurrentPath: () => "/app/catalogo",
    });
    authGateway.syncFromAccessWorkspace("csrf-1", identity, adminMembership);

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        Response.json({
          data: new Request(input).url.includes("/zones") ? [sampleZone] : [],
          page: 1,
          has_more: false,
        }),
      ),
    );

    window.history.replaceState(null, "", "/app");
    window.history.pushState(null, "", "/app/catalogo");
    const history = createBrowserHistory();

    render(
      <BusinessApp
        authGateway={authGateway}
        onNavigateExternal={navigate}
        currentPath="/app/catalogo"
        history={history}
      />,
    );

    return { authGateway, history, sessionApi, navigate };
  }

  it("mentions suppliers only to a profile that can open them", async () => {
    const { history } = setupRealCatalogApp({
      ...readerMembership,
      profile: "sales",
      capabilities: ["sales.view"],
    });
    expect(await screen.findByText(/agencias y proveedores operativos/)).toBeTruthy();
    await userEvent.selectOptions(screen.getByLabelText("Perfil"), readerMembership.id);
    expect(
      await screen.findByText("Zonas, lugares y agencias para traslados y excursiones."),
    ).toBeTruthy();
    expect(document.querySelector("main")?.textContent).not.toMatch(/proveedor/i);
    history.destroy();
  });

  it("Point 1: prompts ONCE and only once across section switch, sidebar link, history back, profile switch, and logout", async () => {
    const { history, sessionApi } = setupRealCatalogApp();

    await screen.findByText("Bávaro Norte");
    await userEvent.click(screen.getByRole("button", { name: "Nueva zona" }));
    await userEvent.type(screen.getByLabelText("Nombre"), "Zona sin guardar");

    // 1a. Switch section to Lugares -> asks ONCE, proceeding lands in Lugares with NO second dialog
    const lugaresControl =
      screen.queryByRole("link", { name: "Lugares" }) ??
      screen.getByRole("tab", { name: "Lugares" });
    await userEvent.click(lugaresControl);
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Salir y descartar" }));
    await waitFor(() => {
      expect(history.location.href).toContain("tab=lugares");
    });
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // Go back to Zonas and dirty the form again for logout confirmation check
    const zonasControl =
      screen.queryByRole("link", { name: "Zonas" }) ?? screen.getByRole("tab", { name: "Zonas" });
    await userEvent.click(zonasControl);
    await screen.findByText("Bávaro Norte");
    await userEvent.click(screen.getByRole("button", { name: "Nueva zona" }));
    await userEvent.type(screen.getByLabelText("Nombre"), "Pendiente antes de salir");

    // 1b. Browser back asks ONCE (cancel keeps user on form)
    window.history.back();
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Seguir editando" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText<HTMLInputElement>("Nombre").value).toBe(
      "Pendiente antes de salir",
    );

    // 1c. Sidebar link asks ONCE (cancel stays on form)
    await userEvent.click(screen.getByRole("link", { name: "Inicio" }));
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Seguir editando" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    // 1d. Profile switch asks ONCE (cancel keeps current profile)
    await userEvent.selectOptions(screen.getByLabelText("Perfil"), readerMembership.id);
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Seguir editando" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    // 1e. Logout asks ONCE instead of logging out immediately
    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    expect(sessionApi.logout).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Salir y descartar" }));
    await waitFor(() => expect(sessionApi.logout).toHaveBeenCalledTimes(1));
    history.destroy();
  });

  it("Point 2: filtering or paging within Zonas does NOT trigger unsaved dialog or wipe dirty state", async () => {
    const { history } = setupRealCatalogApp();

    await screen.findByText("Bávaro Norte");
    await userEvent.click(screen.getByRole("button", { name: "Nueva zona" }));
    const nameInput = screen.getByLabelText<HTMLInputElement>("Nombre");
    await userEvent.type(nameInput, "Borrador intacto");

    // Apply search filter inside Zonas -> NO dialog, URL updates, draft stays intact!
    await userEvent.type(screen.getByLabelText("Buscar"), "PUJ");
    await userEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
    await waitFor(() => expect(history.location.href).toContain("q=PUJ"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Nombre").value).toBe("Borrador intacto");

    // Leaving to Inicio STILL warns because the form is still open & dirty!
    await userEvent.click(screen.getByRole("link", { name: "Inicio" }));
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    history.destroy();
  });

  it("asks confirmation before discarding unsaved edits when opening an existing duplicate record during edit mode", async () => {
    const secondZone = {
      ...sampleZone,
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      code: "PUJ-SUR",
      name: "Punta Cana Sur",
      revision: 4,
    };
    const mockCatalogApi: CatalogApi = {
      listZones: vi
        .fn()
        .mockResolvedValue({ data: [sampleZone, secondZone], page: 1, has_more: false }),
      getZone: vi.fn().mockResolvedValue(secondZone),
      createZone: vi.fn(),
      reviseZone: vi.fn().mockRejectedValue(
        new ApiRequestError(409, "catalog_duplicate", "Ya existe otra zona con ese código.", {
          existingId: secondZone.id,
        }),
      ),
      getZoneHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
      listPlaces: vi.fn(),
      getPlace: vi.fn(),
      createPlace: vi.fn(),
      revisePlace: vi.fn(),
      getPlaceHistory: vi.fn(),
    };

    renderWithRouterAndQuery(({ search, setSearch }) => (
      <ZonesSection
        catalogApi={mockCatalogApi}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Bávaro Norte");
    await userEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]);

    const codeInput = screen.getByLabelText<HTMLInputElement>("Código");
    await userEvent.clear(codeInput);
    await userEvent.type(codeInput, "PUJ-SUR");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    await screen.findByRole("button", { name: "Abrir registro existente" });

    // Clicking "Abrir registro existente" during edit must warn before discarding edits!
    await userEvent.click(screen.getByRole("button", { name: "Abrir registro existente" }));
    expect(await screen.findByRole("alertdialog", { name: "Cambios sin guardar" })).toBeTruthy();
    expect(mockCatalogApi.getZone).not.toHaveBeenCalled();

    // Cancel keeps current edit draft intact
    await userEvent.click(screen.getByRole("button", { name: "Seguir editando" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(screen.getByLabelText<HTMLInputElement>("Código").value).toBe("PUJ-SUR");

    // Confirm opens the colliding record
    await userEvent.click(screen.getByRole("button", { name: "Abrir registro existente" }));
    await screen.findByRole("alertdialog", { name: "Cambios sin guardar" });
    await userEvent.click(screen.getByRole("button", { name: "Salir y descartar" }));
    await screen.findByRole("heading", { name: "Editar zona: Punta Cana Sur" });
    expect(mockCatalogApi.getZone).toHaveBeenCalledWith(adminMembership, secondZone.id);
  });
});
