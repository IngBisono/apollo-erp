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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CatalogApi,
  type CatalogPlace,
  type CatalogZone,
  loadZonesDirectory,
} from "../src/api/catalog-api";
import type { Membership } from "../src/api/identity-response";
import {
  formatAssignmentWindow,
  formatPlaceChangeSummary,
  previousCalendarDay,
  splitPlaceZoneAssignments,
  todayInSantoDomingo,
} from "../src/features/catalog/catalog-format";
import { PlacesSection } from "../src/features/catalog/PlacesSection";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import { type CatalogUrlSearch, defaultCatalogUrlSearch } from "../src/lib/url-filters";

// The zone assignments below are current or upcoming relative to this day.
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T16:00:00Z") }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const adminMembership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const readerMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Solo Lectura",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const zoneNorte: CatalogZone = {
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  code: "PUJ-NORTE",
  name: "Bávaro Norte",
  active: true,
  revision: 2,
};

const zoneSur: CatalogZone = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2",
  code: "PUJ-SUR",
  name: "Cap Cana Sur",
  active: true,
  revision: 1,
};

const inactiveZone: CatalogZone = {
  id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc3",
  code: "OLD-ZONE",
  name: "Zona Histórica Inactiva",
  active: false,
  revision: 3,
};

const hotelPlace: CatalogPlace = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Hotel Barceló Bávaro",
  active: true,
  type: "lodging",
  iata_code: null,
  aliases: ["Barceló Palace"],
  access_instructions: "Puerta lobby B",
  revision: 3,
  zone_assignments: [
    {
      zone_id: zoneNorte.id,
      starts_on: "2026-12-10",
      ends_on: "2026-12-25",
    },
    {
      zone_id: zoneSur.id,
      starts_on: "2026-12-25",
      ends_on: null,
    },
  ],
};

const airportPlace: CatalogPlace = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Aeropuerto Internacional Punta Cana",
  active: true,
  type: "airport",
  iata_code: "PUJ",
  aliases: ["PUJ Terminal A"],
  access_instructions: null,
  revision: 1,
  zone_assignments: [],
};

function makePlacesMockApi(overrides?: Partial<CatalogApi>): CatalogApi {
  return {
    listZones: vi
      .fn()
      .mockResolvedValue({ data: [zoneNorte, zoneSur, inactiveZone], page: 1, has_more: false }),
    getZone: vi.fn().mockResolvedValue(zoneNorte),
    createZone: vi.fn().mockResolvedValue(zoneNorte),
    reviseZone: vi.fn().mockResolvedValue(zoneNorte),
    getZoneHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    listPlaces: vi.fn().mockResolvedValue({
      data: [hotelPlace, airportPlace],
      page: 1,
      has_more: false,
    }),
    getPlace: vi.fn().mockResolvedValue(hotelPlace),
    createPlace: vi.fn().mockResolvedValue({
      ...hotelPlace,
      id: "33333333-3333-4333-8333-333333333333",
      name: "Hotel Nuevo",
      revision: 1,
    }),
    revisePlace: vi.fn().mockResolvedValue({ ...hotelPlace, revision: 4 }),
    getPlaceHistory: vi.fn().mockResolvedValue({
      data: [
        {
          operation_id: "44444444-4444-4444-8444-444444444444",
          actor_user_id: 7,
          actor_name: "Ana Pérez",
          entity: "places",
          entity_id: hotelPlace.id,
          before: null,
          after: hotelPlace,
          occurred_at: "2026-12-17T04:15:00Z",
        },
        {
          operation_id: "55555555-5555-4555-8555-555555555555",
          actor_user_id: 12,
          actor_name: null,
          entity: "places",
          entity_id: hotelPlace.id,
          before: { ...hotelPlace, active: false },
          after: hotelPlace,
          occurred_at: "2026-12-17T05:00:00Z",
        },
      ],
      page: 1,
      has_more: false,
    }),
    ...overrides,
  };
}

type PlacesHarnessContext = {
  initialSearch: CatalogUrlSearch;
  renderBody: (props: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => ReactNode;
};

const harnessRootRoute = createRootRouteWithContext<PlacesHarnessContext>()({
  component: PlacesHarnessRouteComponent,
});

function PlacesHarnessRouteComponent() {
  const { initialSearch, renderBody } = harnessRootRoute.useRouteContext();
  return <PlacesTestHarness initialSearch={initialSearch} renderBody={renderBody} />;
}

function PlacesTestHarness({ initialSearch, renderBody }: PlacesHarnessContext) {
  const [search, setSearch] = useState<CatalogUrlSearch>(initialSearch);
  return <>{renderBody({ search, setSearch })}</>;
}

function renderPlaces(
  renderBody: (props: {
    search: CatalogUrlSearch;
    setSearch: (next: CatalogUrlSearch) => void;
  }) => ReactNode,
  initialSearch: CatalogUrlSearch = { ...defaultCatalogUrlSearch, tab: "lugares" },
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  const catalogRoute = createRoute({
    getParentRoute: () => harnessRootRoute,
    path: "/app/catalogo",
    component: PlacesHarnessRouteComponent,
  });
  const otherRoute = createRoute({
    getParentRoute: () => harnessRootRoute,
    path: "/app",
    component: PlacesFallbackComponent,
  });
  const router = createRouter({
    routeTree: harnessRootRoute.addChildren([catalogRoute, otherRoute]),
    context: { initialSearch, renderBody },
    history: createMemoryHistory({ initialEntries: ["/app/catalogo?tab=lugares"] }),
  });

  return {
    queryClient,
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

function PlacesFallbackComponent() {
  return <p>Inicio</p>;
}

describe("catalog-places helpers and directory", () => {
  it("computes exclusive end date as day before and splits current vs scheduled assignments", () => {
    expect(previousCalendarDay("2026-12-25")).toBe("2026-12-24");
    expect(previousCalendarDay("2026-01-01")).toBe("2025-12-31");

    const formatted = formatAssignmentWindow({
      zone_id: zoneNorte.id,
      starts_on: "2026-12-10",
      ends_on: "2026-12-25",
    });
    expect(formatted).toBe("Desde 10 dic 2026 hasta el 24 dic 2026");
    expect(formatted).not.toContain("25 dic 2026");

    const split = splitPlaceZoneAssignments(hotelPlace.zone_assignments, "2026-12-17");
    expect(split.current?.zone_id).toBe(zoneNorte.id);
    expect(split.scheduled).toHaveLength(1);
    expect(split.scheduled[0].zone_id).toBe(zoneSur.id);
  });

  it("formats place history diffs in Spanish with resolved zone names and masculine status", () => {
    const lines = formatPlaceChangeSummary(
      {
        operation_id: "66666666-6666-4666-8666-666666666666",
        actor_user_id: 7,
        actor_name: "Ana Pérez",
        entity: "places",
        entity_id: hotelPlace.id,
        before: {
          ...hotelPlace,
          active: false,
          zone_assignments: [{ zone_id: zoneNorte.id, starts_on: "2026-12-10", ends_on: null }],
        },
        after: hotelPlace,
        occurred_at: "2026-12-17T04:15:00Z",
      },
      (zoneId) => (zoneId === zoneNorte.id ? "Bávaro Norte" : "Cap Cana Sur"),
    );

    expect(lines).toContain("Estado: Inactivo → Activo");
    const zoneLine = lines.find((line) => line.startsWith("Asignaciones de zona:")) ?? "";
    expect(zoneLine).toContain("Bávaro Norte");
    expect(zoneLine).toContain("Cap Cana Sur");
    expect(zoneLine).toContain("hasta el 24 dic 2026");
    expect(zoneLine).toContain("Desde 25 dic 2026");
    expect(zoneLine).not.toContain(zoneNorte.id);
    expect(zoneLine).not.toContain("hasta el 25 dic 2026");
  });

  it("loads paginated 25-item zones directory across multiple pages", async () => {
    const listZones = vi
      .fn<CatalogApi["listZones"]>()
      .mockResolvedValueOnce({ data: [zoneNorte], page: 1, has_more: true })
      .mockResolvedValueOnce({ data: [zoneSur], page: 2, has_more: false });
    const api = makePlacesMockApi({ listZones });

    const directory = await loadZonesDirectory(api, adminMembership);
    expect(directory.zones).toHaveLength(2);
    expect(directory.byId.get(zoneSur.id)?.name).toBe("Cap Cana Sur");
    expect(listZones).toHaveBeenCalledTimes(2);
  });
});

describe("PlacesSection", () => {
  it("displays masculine status, exclusive end date as day before, inactive current zone notice, and resolved zone names without N+1", async () => {
    const inactiveAssignedHotel: CatalogPlace = {
      ...hotelPlace,
      id: "99999999-9999-4999-8999-999999999999",
      name: "Hotel Zona Inactiva",
      zone_assignments: [{ zone_id: inactiveZone.id, starts_on: "2026-12-01", ends_on: null }],
    };
    const api = makePlacesMockApi({
      listPlaces: vi.fn().mockResolvedValue({
        data: [hotelPlace, inactiveAssignedHotel, airportPlace],
        page: 1,
        has_more: false,
      }),
    });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");
    expect(screen.getByText("Aeropuerto (PUJ)")).toBeTruthy();
    expect(screen.getAllByText("Activo").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Cap Cana Sur · Desde 25 dic 2026/)).toBeTruthy();
    const listRegion = screen.getByRole("region", { name: "Listado de lugares" });
    expect(within(listRegion).getByText(/Zona Histórica Inactiva/)).toBeTruthy();
    expect(within(listRegion).getAllByText("Zona inactiva").length).toBeGreaterThanOrEqual(1);
    // Zero per-row getZone calls (N+1 avoided via cached directory).
    expect(api.getZone).not.toHaveBeenCalled();

    // Open Asignar zona on Hotel Zona Inactiva -> shows inactive current notice and only fetches active zones in ZonePicker.
    const assignButtons = screen.getAllByRole("button", { name: "Asignar zona" });
    await userEvent.click(assignButtons[1]);
    expect(
      await screen.findByText(
        /La zona vigente \(OLD-ZONE · Zona Histórica Inactiva\) está inactiva/,
      ),
    ).toBeTruthy();
    expect(api.listZones).toHaveBeenCalledWith(
      adminMembership,
      expect.objectContaining({ active: "true", page: 1 }),
      expect.any(AbortSignal),
    );
  });

  it("handles airport IATA auto-uppercase, clears IATA on type change, blocks hub conversion client-side, and preserves server 422 field errors", async () => {
    const revisePlace = vi.fn<CatalogApi["revisePlace"]>().mockRejectedValueOnce(
      new ApiRequestError(422, "validation_failed", "Rechazo real del servidor", {
        fieldErrors: { name: "Nombre reservado por el operador" },
        uncertain: false,
      }),
    );
    const api = makePlacesMockApi({ revisePlace });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");

    // 1. Create form: choose airport, type lowercase IATA -> uppercase, then switch to seaport -> IATA clears with notice.
    await userEvent.click(screen.getByRole("button", { name: "Nuevo lugar" }));
    const createEditor = screen.getByRole("region", { name: "Nuevo lugar" });
    await userEvent.selectOptions(within(createEditor).getByLabelText("Tipo de lugar"), "airport");
    const iataInput = within(createEditor).getByLabelText<HTMLInputElement>("Código IATA");
    await userEvent.type(iataInput, "sdq");
    expect(iataInput.value).toBe("SDQ");
    expect(within(createEditor).getByText(/aeropuertos y puertos/i)).toBeTruthy();

    await userEvent.selectOptions(within(createEditor).getByLabelText("Tipo de lugar"), "seaport");
    expect(within(createEditor).queryByLabelText("Código IATA")).toBeNull();
    expect(within(createEditor).getByText(es.catalog.places.iataClearedNotice)).toBeTruthy();

    await userEvent.click(within(createEditor).getByRole("button", { name: "Cancelar" }));

    // 2. Edit hotel that already has zones, switch to airport -> client blocks without sending request.
    const editButtons = screen.getAllByRole("button", { name: "Editar" });
    await userEvent.click(editButtons[0]);
    const editEditor = screen.getByRole("region", {
      name: es.catalog.places.editHeading(hotelPlace.name),
    });
    await userEvent.selectOptions(within(editEditor).getByLabelText("Tipo de lugar"), "airport");
    expect(within(editEditor).getByText(es.catalog.places.hubZoneChangeRejected)).toBeTruthy();
    await userEvent.click(within(editEditor).getByRole("button", { name: "Guardar" }));
    expect(
      within(editEditor).getAllByText(es.catalog.places.hubZoneChangeRejected).length,
    ).toBeGreaterThanOrEqual(1);
    expect(revisePlace).not.toHaveBeenCalled();

    // 3. Switch to lodging/point_of_interest -> request goes out without zone_assignment, and real 422 fields are preserved.
    await userEvent.selectOptions(
      within(editEditor).getByLabelText("Tipo de lugar"),
      "point_of_interest",
    );
    await userEvent.click(within(editEditor).getByRole("button", { name: "Guardar" }));
    expect(await within(editEditor).findByText("Nombre reservado por el operador")).toBeTruthy();
    expect(within(editEditor).queryByText(es.catalog.places.hubZoneChangeRejected)).toBeNull();
    expect(revisePlace).toHaveBeenCalledWith(
      adminMembership,
      "csrf-1",
      hotelPlace.id,
      expect.not.objectContaining({ zone_assignment: expect.anything() }),
    );
  });

  it("hides Assign Zone on airports and deactivates a place via confirm dialog keeping other fields intact", async () => {
    const revisePlace = vi.fn<CatalogApi["revisePlace"]>().mockResolvedValue({
      ...hotelPlace,
      active: false,
      revision: hotelPlace.revision + 1,
    });
    const api = makePlacesMockApi({ revisePlace });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");
    const airportRow = screen
      .getByText("Aeropuerto Internacional Punta Cana")
      .closest("tr") as HTMLTableRowElement;
    expect(
      within(airportRow).queryByRole("button", { name: es.catalog.actions.assignZone }),
    ).toBeNull();

    const hotelRow = screen.getByText("Hotel Barceló Bávaro").closest("tr") as HTMLTableRowElement;
    await userEvent.click(
      within(hotelRow).getByRole("button", { name: es.catalog.actions.deactivate }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.catalog.places.confirmToggleAction(true) }),
    );

    await screen.findByText(es.catalog.places.updatedNotice(hotelPlace.name));
    expect(revisePlace).toHaveBeenCalledTimes(1);
    const payload = revisePlace.mock.calls[0][3];
    expect(payload).toEqual({
      operation_id: expect.any(String),
      expected_revision: hotelPlace.revision,
      type: hotelPlace.type,
      name: hotelPlace.name,
      iata_code: hotelPlace.iata_code,
      aliases: hotelPlace.aliases,
      access_instructions: hotelPlace.access_instructions,
      active: false,
    });
    expect(payload).not.toHaveProperty("zone_assignment");
  });

  it("supports ZonePicker server search & pagination, creates lodging with zone, warns on same starts_on correction, and rejects earlier starts_on", async () => {
    const pagedListZones = vi
      .fn<CatalogApi["listZones"]>()
      .mockImplementation(async (_actor, filters) => {
        if (filters?.active === "true") {
          if (filters.q === "Sur") {
            return { data: [zoneSur], page: 1, has_more: false };
          }
          if (filters.page === 2) {
            return { data: [zoneSur], page: 2, has_more: false };
          }
          return { data: [zoneNorte], page: 1, has_more: true };
        }
        return { data: [zoneNorte, zoneSur], page: 1, has_more: false };
      });

    const createPlace = vi.fn().mockResolvedValue({
      ...hotelPlace,
      id: "77777777-7777-4777-8777-777777777777",
      name: "Hotel Cap Cana",
      zone_assignments: [{ zone_id: zoneSur.id, starts_on: todayInSantoDomingo(), ends_on: null }],
    });
    const revisePlace = vi.fn().mockResolvedValue({ ...hotelPlace, revision: 4 });
    const api = makePlacesMockApi({
      listZones: pagedListZones,
      createPlace,
      revisePlace,
    });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");

    // 1. Create hotel and use ZonePicker pagination (page 2) + server search.
    await userEvent.click(screen.getByRole("button", { name: "Nuevo lugar" }));
    const createEditor = screen.getByRole("region", { name: "Nuevo lugar" });
    await userEvent.type(within(createEditor).getByLabelText("Nombre"), "Hotel Cap Cana");
    await userEvent.click(within(createEditor).getByRole("button", { name: "Siguientes" }));
    await within(createEditor).findByRole("option", { name: "PUJ-SUR · Cap Cana Sur" });
    await userEvent.selectOptions(
      within(createEditor).getByLabelText("Zona operativa activa"),
      zoneSur.id,
    );
    const dateInput = within(createEditor).getByLabelText<HTMLInputElement>(
      es.catalog.places.startsOnLabel,
    );
    expect(dateInput.value).toBe(todayInSantoDomingo());
    await userEvent.click(within(createEditor).getByRole("button", { name: "Guardar" }));

    await waitFor(() => expect(createPlace).toHaveBeenCalledTimes(1));
    expect(createPlace.mock.calls[0][2]).toMatchObject({
      name: "Hotel Cap Cana",
      type: "lodging",
      zone_assignment: { zone_id: zoneSur.id, starts_on: todayInSantoDomingo() },
    });

    // 2. Open Asignar zona -> lastAssignment.starts_on is 2026-12-25.
    await userEvent.click(screen.getAllByRole("button", { name: "Asignar zona" })[0]);
    const assignEditor = await screen.findByRole("region", {
      name: es.catalog.places.assignZoneHeading(hotelPlace.name),
    });
    const assignZoneSelect = within(assignEditor).getByLabelText("Zona operativa activa");
    await userEvent.type(within(assignEditor).getByLabelText("Buscar zona activa"), "Sur");
    await within(assignEditor).findByRole("option", { name: "PUJ-SUR · Cap Cana Sur" });
    await userEvent.selectOptions(assignZoneSelect, zoneSur.id);

    const assignDate = within(assignEditor).getByLabelText<HTMLInputElement>(
      es.catalog.places.startsOnLabel,
    );
    // Earlier date than 25 dic 2026 -> explains why not admitted and blocks submit.
    await userEvent.clear(assignDate);
    await userEvent.type(assignDate, "2026-12-20");
    expect(
      within(assignEditor).getByText(es.catalog.places.zoneEarlierDateError("25 dic 2026")),
    ).toBeTruthy();
    await userEvent.click(
      within(assignEditor).getByRole("button", { name: es.catalog.actions.saveZoneAssignment }),
    );
    expect(revisePlace).not.toHaveBeenCalled();

    // Same date 25 dic 2026 -> warns correction instead of creating another, and submits!
    await userEvent.clear(assignDate);
    await userEvent.type(assignDate, "2026-12-25");
    expect(
      within(assignEditor).getByText(es.catalog.places.zoneCorrectSameDateWarning("25 dic 2026")),
    ).toBeTruthy();
    await userEvent.click(
      within(assignEditor).getByRole("button", { name: es.catalog.actions.saveZoneAssignment }),
    );
    await waitFor(() => expect(revisePlace).toHaveBeenCalledTimes(1));
  });

  it("shows readable Place history with actor_name and zone names, and hides write controls for read-only profile", async () => {
    const api = makePlacesMockApi();

    const view = renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={readerMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");
    expect(screen.queryByRole("button", { name: "Nuevo lugar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Editar" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Asignar zona" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Desactivar" })).toBeNull();

    await userEvent.click(screen.getAllByRole("button", { name: "Historial" })[0]);
    const historyRegion = await screen.findByRole("region", {
      name: es.catalog.history.title(hotelPlace.name),
    });
    expect(await within(historyRegion).findByText("Ana Pérez")).toBeTruthy();
    expect(within(historyRegion).getByText("Usuario #12")).toBeTruthy();
    expect(within(historyRegion).getByText(/Bávaro Norte/)).toBeTruthy();
    expect(view.container.textContent).not.toContain(zoneNorte.id);
  });

  it("handles duplicate 409 link, revision conflict draft preservation, uncertain retry, and URL filters without dirty-form blocker", async () => {
    const sentOpIds: string[] = [];
    const revisePlace = vi
      .fn<CatalogApi["revisePlace"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "conflict", "Conflicto", { uncertain: false }),
      )
      .mockRejectedValueOnce(
        new ApiRequestError(503, "unavailable", "Temporal", { uncertain: true }),
      )
      .mockResolvedValueOnce({ ...hotelPlace, name: "Barceló Actualizado", revision: 5 });

    const createPlace = vi.fn<CatalogApi["createPlace"]>().mockRejectedValueOnce(
      new ApiRequestError(409, "catalog_duplicate", "Duplicado", {
        existingId: hotelPlace.id,
        uncertain: false,
      }),
    );

    const api = makePlacesMockApi({
      createPlace,
      revisePlace: async (actor, csrf, id, input) => {
        sentOpIds.push(input.operation_id);
        return revisePlace(actor, csrf, id, input);
      },
      getPlace: vi.fn().mockResolvedValue({ ...hotelPlace, name: "Barceló Servidor", revision: 4 }),
    });

    const onSearchSpy = vi.fn();
    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={(next) => {
          onSearchSpy(next);
          setSearch(next);
        }}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");

    // Filter by type & zone updates URL without blocking
    const filterForm = screen.getByRole("form", { name: es.patterns.filters.ariaLabel });
    await userEvent.selectOptions(within(filterForm).getByLabelText("Tipo de lugar"), "lodging");
    expect(onSearchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: "lodging", page: 1 }),
    );
    await userEvent.selectOptions(within(filterForm).getByLabelText("Zona"), zoneNorte.id);
    expect(onSearchSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ zone_id: zoneNorte.id, page: 1 }),
    );

    // Duplicate -> opens existing place
    await userEvent.click(screen.getByRole("button", { name: "Nuevo lugar" }));
    const createRegion = screen.getByRole("region", { name: "Nuevo lugar" });
    await userEvent.type(within(createRegion).getByLabelText("Nombre"), "Hotel Barceló");
    await userEvent.click(within(createRegion).getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(es.catalog.errors.duplicateTitle)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.openExisting }));

    const editRegion = await screen.findByRole("region", {
      name: es.catalog.places.editHeading("Barceló Servidor"),
    });
    const nameInput = within(editRegion).getByLabelText<HTMLInputElement>("Nombre");

    // Editing then filtering does NOT prompt unsaved confirmation or reset typed draft
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Mi Borrador Local");
    await userEvent.selectOptions(within(filterForm).getByLabelText("Estado"), "active");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(nameInput.value).toBe("Mi Borrador Local");

    // Conflict -> preserves typed input and shows server comparison, reload discards on demand
    await userEvent.click(within(editRegion).getByRole("button", { name: "Guardar" }));
    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(nameInput.value).toBe("Mi Borrador Local");
    expect(await within(editRegion).findByText("Barceló Servidor")).toBeTruthy();

    await userEvent.click(
      within(editRegion).getByRole("button", { name: es.patterns.conflict.reloadAction }),
    );
    await screen.findByText(es.catalog.places.reloadedNotice("Barceló Servidor"));

    // Uncertain 503 -> keeps same operation_id on retry
    const reloadedRegion = screen.getByRole("region", {
      name: es.catalog.places.editHeading("Barceló Servidor"),
    });
    await userEvent.click(within(reloadedRegion).getByRole("button", { name: "Guardar" }));
    expect(await within(reloadedRegion).findByText(es.patterns.form.uncertainTitle)).toBeTruthy();
    await userEvent.click(
      within(reloadedRegion).getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await screen.findByText(es.catalog.places.updatedNotice("Barceló Actualizado"));
    expect(sentOpIds[1]).toBe(sentOpIds[2]);
  });

  it("Point 1 & 2: fetches server snapshot ONCE per 409 conflict while typing, and includes access_instructions in conflict comparison", async () => {
    const getPlace = vi.fn<CatalogApi["getPlace"]>().mockResolvedValue({
      ...hotelPlace,
      access_instructions: "Entrada lateral oeste",
      revision: 4,
    });
    const revisePlace = vi
      .fn<CatalogApi["revisePlace"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(409, "conflict", "Conflicto", { uncertain: false }),
      );
    const api = makePlacesMockApi({ getPlace, revisePlace });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");
    await userEvent.click(screen.getAllByRole("button", { name: "Editar" })[0]);
    const editRegion = screen.getByRole("region", {
      name: es.catalog.places.editHeading(hotelPlace.name),
    });

    await userEvent.click(within(editRegion).getByRole("button", { name: "Guardar" }));
    expect(await within(editRegion).findByText(es.patterns.conflict.title)).toBeTruthy();
    expect(await within(editRegion).findByText("Entrada lateral oeste")).toBeTruthy();
    expect(
      within(editRegion).getByRole("rowheader", {
        name: es.catalog.places.fields.access_instructions,
      }),
    ).toBeTruthy();
    expect(getPlace).toHaveBeenCalledTimes(1);

    // Type multiple characters while conflict banner is open -> must NOT repeat GET per keystroke!
    const nameInput = within(editRegion).getByLabelText<HTMLInputElement>("Nombre");
    await userEvent.type(nameInput, " XYZ");
    const instructionsInput = within(editRegion).getByLabelText<HTMLTextAreaElement>(
      es.catalog.places.instructionsLabel,
    );
    await userEvent.type(instructionsInput, " portón 2");
    expect(getPlace).toHaveBeenCalledTimes(1);
  });

  it("Point 3 & 6: debounces ZonePicker search ~300ms, keeps select enabled during search, shows Updated note text and hides page indicator for single page", async () => {
    const pickerRequests: Array<{ q?: string; page?: number }> = [];
    const listZones = vi
      .fn<CatalogApi["listZones"]>()
      .mockImplementation(async (_actor, filters) => {
        if (filters?.active === "true") {
          pickerRequests.push({ q: filters.q, page: filters.page });
          if (filters.q === "Cap") {
            return { data: [zoneSur], page: 1, has_more: false };
          }
          return { data: [zoneNorte, zoneSur], page: 1, has_more: false };
        }
        return { data: [zoneNorte, zoneSur], page: 1, has_more: false };
      });
    const api = makePlacesMockApi({ listZones });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");
    await userEvent.click(screen.getByRole("button", { name: "Nuevo lugar" }));
    const createRegion = screen.getByRole("region", { name: "Nuevo lugar" });

    // Updated text check (point 6) + single-page indicator omitted
    expect(within(createRegion).getByText(es.catalog.places.zoneInitialNote)).toBeTruthy();
    await within(createRegion).findByRole("option", { name: "PUJ-NORTE · Bávaro Norte" });
    expect(within(createRegion).queryByText(/Página 1 de zonas activas/)).toBeNull();

    const beforeSearchCount = pickerRequests.length;
    const searchInput = within(createRegion).getByLabelText("Buscar zona activa");
    const zoneSelect = within(createRegion).getByLabelText<HTMLSelectElement>(
      es.catalog.places.zonePickerSelectLabel,
    );

    // Type multiple chars quickly -> must NOT fire a request immediately on every char, nor disable select
    await userEvent.type(searchInput, "Cap");
    expect(pickerRequests.length).toBe(beforeSearchCount);
    expect(zoneSelect.disabled).toBe(false);

    // Wait past 300ms debounce -> fires 1 query for "Cap"
    await waitFor(() => {
      expect(pickerRequests.slice(beforeSearchCount)).toEqual([{ q: "Cap", page: 1 }]);
    });
    expect(zoneSelect.disabled).toBe(false);
    await within(createRegion).findByRole("option", { name: "PUJ-SUR · Cap Cana Sur" });

    // Select Cap Cana Sur, then search for "Norte" (which excludes Cap Cana Sur):
    // ZonePicker must keep Cap Cana Sur selected and present in options.
    await userEvent.selectOptions(zoneSelect, zoneSur.id);
    expect(zoneSelect.value).toBe(zoneSur.id);
    await userEvent.clear(searchInput);
    await userEvent.type(searchInput, "Norte");
    await waitFor(() => {
      expect(pickerRequests[pickerRequests.length - 1]).toEqual({ q: "Norte", page: 1 });
    });
    expect(zoneSelect.value).toBe(zoneSur.id);
    expect(
      within(createRegion).getByRole("option", { name: "PUJ-SUR · Cap Cana Sur" }),
    ).toBeTruthy();
  });

  it("Point 4: shows error banner with Reintentar when directory fails and warning when directory is truncated", async () => {
    // 1. Directory error -> Retry button refetches and resolves zone name
    const failingThenWorkingZones = vi
      .fn<CatalogApi["listZones"]>()
      .mockRejectedValueOnce(
        new ApiRequestError(503, "unavailable", "Sin conexión", { uncertain: true }),
      )
      .mockResolvedValue({ data: [zoneNorte, zoneSur], page: 1, has_more: false });
    const api = makePlacesMockApi({ listZones: failingThenWorkingZones });

    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={api}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));

    await screen.findByText("Hotel Barceló Bávaro");
    expect(await screen.findByText(es.catalog.places.directoryErrorNotice)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.retry }));
    const placesListRegion = screen.getByRole("region", { name: es.catalog.places.tableTitle });
    expect(await within(placesListRegion).findByText(/Cap Cana Sur/)).toBeTruthy();

    // 2. Truncated directory (> 20 pages) -> displays explicit truncation notice
    cleanup();
    const infiniteHasMore = vi
      .fn<CatalogApi["listZones"]>()
      .mockImplementation(async (_actor, filters) => ({
        data: filters?.page === 1 ? [zoneNorte] : [],
        page: filters?.page ?? 1,
        has_more: true,
      }));
    renderPlaces(({ search, setSearch }) => (
      <PlacesSection
        catalogApi={makePlacesMockApi({ listZones: infiniteHasMore })}
        membership={adminMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    expect(await screen.findByText(es.catalog.places.directoryTruncatedNotice)).toBeTruthy();
  });
});
