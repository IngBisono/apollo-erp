// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Membership } from "../src/api/identity-response";
import {
  createOperationsApi,
  type OperationDriver,
  type OperationDriverChange,
  type OperationVehicle,
  type OperationVehicleChange,
} from "../src/api/operations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessRouter } from "../src/app/router";
import { addCalendarDays, todayInSantoDomingo } from "../src/features/catalog/catalog-format";
import {
  evaluateDriverLicenseStatus,
  formatDriverChangeSummary,
  formatVehicleChangeSummary,
  resolveDriverLanguageOptions,
} from "../src/features/operations/fleet-helpers";
import { es } from "../src/i18n/es";
import { parseFleetUrlSearch, serializeFleetUrlSearch } from "../src/lib/url-filters";

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

const DRIVER_1_ID = "11111111-1111-4111-8111-111111111111";
const DRIVER_2_ID = "22222222-2222-4222-8222-222222222222";
const VEHICLE_1_ID = "33333333-3333-4333-8333-333333333333";

const dispatchMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000001",
  profile: "operations",
  label: "Operaciones Despacho",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["operations.view", "operations.dispatch", "operations.transition"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const viewOnlyMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000002",
  profile: "operations",
  label: "Operaciones Consulta",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const reservationsOnlyMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000003",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

function createFakeAuthGateway(membership: Membership): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "csrf-fleet",
    identity: {
      user_id: 7,
      operator_id: "alcega-rd",
      memberships: [membership],
    },
    membership,
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    onCacheClear: vi.fn(() => () => {}),
    bootstrap: vi.fn(),
    selectMembership: vi.fn().mockResolvedValue(membership),
    revalidateActiveMembership: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    invalidate: vi.fn(),
    syncFromAccessWorkspace: vi.fn(),
    getLoginUrl: vi.fn(() => "/access"),
    navigateToLogin: vi.fn(),
  };
}

function renderFleetApp(membership: Membership, initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const history = createMemoryHistory({ initialEntries: [initialEntry] });
  const router = createBusinessRouter({
    authGateway: createFakeAuthGateway(membership),
    queryClient,
    onNavigateExternal: vi.fn(),
    history,
  });

  return {
    history,
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("F29b fleet helpers and URL privacy", () => {
  it("strips q from FleetUrlSearch and preserves non-personal filters", () => {
    expect(parseFleetUrlSearch("?q=Carlos&status=active&page=2")).toEqual({
      status: "active",
      page: 2,
    });
    expect(serializeFleetUrlSearch({ status: "inactive", page: 3 })).toEqual({
      status: "inactive",
      page: 3,
    });
    expect(serializeFleetUrlSearch({ status: "all", page: 1 })).toEqual({});
  });

  it("evaluates missing, expired, expiring-within-30-days and valid licenses", () => {
    const today = "2026-12-20";
    expect(evaluateDriverLicenseStatus(null, today)).toMatchObject({
      kind: "missing",
      label: es.operations.drivers.license.missing,
    });
    expect(evaluateDriverLicenseStatus("2026-12-19", today).kind).toBe("expired");
    expect(evaluateDriverLicenseStatus("2026-12-20", today)).toMatchObject({
      kind: "expiring_soon",
      daysRemaining: 0,
    });
    expect(evaluateDriverLicenseStatus("2027-01-19", today)).toMatchObject({
      kind: "expiring_soon",
      daysRemaining: 30,
    });
    expect(evaluateDriverLicenseStatus("2027-01-20", today).kind).toBe("valid");
  });

  it("preserves unknown language codes from the server in Spanish", () => {
    const options = resolveDriverLanguageOptions(["es", "pl"]);
    expect(options.some((item) => item.code === "pl")).toBe(true);
    const plOption = options.find((item) => item.code === "pl");
    expect(plOption?.label.toLowerCase()).toContain("polac");
  });

  it("formats driver and vehicle history entries in Spanish", () => {
    const driverEntry: OperationDriverChange = {
      operation_id: "op-d-1",
      entity_id: DRIVER_1_ID,
      actor_user_id: 7,
      actor_name: "Ana Ruiz",
      before: {
        id: DRIVER_1_ID,
        name: "Carlos Vega",
        phone: null,
        languages: ["es"],
        license_expires_on: null,
        active: true,
        unavailability: [],
        revision: 1,
      },
      after: {
        id: DRIVER_1_ID,
        name: "Carlos Vega",
        phone: "809-555-0199",
        languages: ["en", "es"],
        license_expires_on: "2027-06-01",
        active: false,
        unavailability: [
          {
            starts_at: "2026-12-22T08:00:00-04:00",
            ends_at: "2026-12-22T12:00:00-04:00",
            reason: "Trámite personal",
          },
        ],
        revision: 2,
      },
      occurred_at: "2026-12-20T14:00:00Z",
    };
    const driverLines = formatDriverChangeSummary(driverEntry);
    expect(driverLines.some((line) => line.includes("809-555-0199"))).toBe(true);
    expect(driverLines.some((line) => line.includes("Inglés, Español"))).toBe(true);
    expect(driverLines.some((line) => line.includes("Activo → Inactivo"))).toBe(true);
    expect(driverLines.some((line) => line.includes("Periodo añadido"))).toBe(true);

    const vehicleEntry: OperationVehicleChange = {
      operation_id: "op-v-1",
      entity_id: VEHICLE_1_ID,
      actor_user_id: 7,
      actor_name: "Ana Ruiz",
      before: null,
      after: {
        id: VEHICLE_1_ID,
        name: "Van 04",
        plate: "I123456",
        vehicle_type: "Minibús",
        passenger_capacity: 12,
        luggage_capacity: 10,
        active: true,
        unavailability: [],
        revision: 1,
      },
      occurred_at: "2026-12-20T14:00:00Z",
    };
    const vehicleLines = formatVehicleChangeSummary(vehicleEntry);
    expect(vehicleLines).toContain("Registro creado");
    expect(vehicleLines.some((line) => line.includes("12 pasajeros"))).toBe(true);
    expect(vehicleLines.some((line) => line.includes("10 maletas"))).toBe(true);
  });
});

describe("F29b Choferes & Vehículos UI", () => {
  it("enforces permissions: view-only sees list and history without write buttons, unauthorized makes zero requests", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/operations/drivers")) {
        return jsonResponse({
          data: [
            {
              id: DRIVER_1_ID,
              name: "Carlos Vega",
              phone: null,
              languages: ["es"],
              license_expires_on: null,
              active: true,
              unavailability: [],
              revision: 1,
            },
          ],
          page: 1,
          has_more: false,
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderFleetApp(reservationsOnlyMembership, "/app/operaciones/choferes");
    expect(await screen.findByText(es.operations.accessDeniedTitle)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();

    cleanup();

    renderFleetApp(viewOnlyMembership, "/app/operaciones/choferes");
    expect(await screen.findByText("Carlos Vega")).toBeTruthy();
    expect(screen.getByText(es.operations.fleet.readOnlyNotice)).toBeTruthy();
    expect(screen.getByText(es.operations.drivers.license.missing)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.drivers.createAction })).toBeNull();
    expect(screen.queryByRole("button", { name: es.catalog.actions.edit })).toBeNull();
    expect(screen.queryByRole("button", { name: es.catalog.actions.deactivate })).toBeNull();
    expect(screen.getByRole("button", { name: es.catalog.actions.history })).toBeTruthy();
  });

  it("keeps driver name search out of the URL, strips ?q= on direct visit, and clears local storage untouched", async () => {
    const driverQueries: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/operations/drivers")) {
        driverQueries.push(url);
        return jsonResponse({ data: [], page: 1, has_more: false });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    const { history } = renderFleetApp(
      dispatchMembership,
      "/app/operaciones/choferes?q=Secreto&status=active&page=2",
    );

    await waitFor(() => {
      expect(history.location.href).toBe("/app/operaciones/choferes?status=active&page=2");
    });

    const searchInput = screen.getByPlaceholderText(es.operations.drivers.searchPlaceholder);
    await user.type(searchInput, "Mateo");
    await user.click(screen.getByRole("button", { name: es.patterns.filters.apply }));

    await waitFor(() => {
      expect(driverQueries.some((url) => url.includes("q=Mateo"))).toBe(true);
    });
    expect(history.location.href).not.toContain("Mateo");
    expect(history.location.href).not.toContain("q=");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("creates a driver with Spanish languages and unavailability periods, preserves unknown server codes, and shows license warnings", async () => {
    const today = todayInSantoDomingo();
    const soonDate = addCalendarDays(today, 10);
    const expiredDate = addCalendarDays(today, -2);

    const drivers: OperationDriver[] = [
      {
        id: DRIVER_2_ID,
        name: "Elena Cruz",
        phone: "809-555-0102",
        languages: ["es", "pl"],
        license_expires_on: soonDate,
        active: true,
        unavailability: [],
        revision: 1,
      },
      {
        id: "44444444-4444-4444-8444-444444444444",
        name: "Pedro Díaz",
        phone: null,
        languages: [],
        license_expires_on: expiredDate,
        active: true,
        unavailability: [],
        revision: 1,
      },
    ];

    const sentCreateBodies: unknown[] = [];
    const sentEditBodies: unknown[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === "/api/apollo/v1/operations/drivers" && req.method === "GET") {
        return jsonResponse({ data: drivers, page: 1, has_more: false });
      }
      if (url.pathname === "/api/apollo/v1/operations/drivers" && req.method === "POST") {
        const body = JSON.parse(await req.clone().text());
        sentCreateBodies.push(body);
        const created: OperationDriver = {
          id: body.operation_id,
          name: body.name,
          phone: body.phone,
          languages: body.languages,
          license_expires_on: body.license_expires_on,
          active: body.active,
          unavailability: body.unavailability,
          revision: 1,
        };
        drivers.push(created);
        return jsonResponse({ data: created });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/drivers/${DRIVER_2_ID}` &&
        req.method === "PATCH"
      ) {
        const body = JSON.parse(await req.clone().text());
        sentEditBodies.push(body);
        const updated: OperationDriver = {
          ...drivers[0],
          ...body,
          revision: drivers[0].revision + 1,
        };
        drivers[0] = updated;
        return jsonResponse({ data: updated });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, "/app/operaciones/choferes");

    expect(await screen.findByText("Elena Cruz")).toBeTruthy();
    expect(screen.getByText(/Licencia por vencer en 10 días/)).toBeTruthy();
    expect(screen.getByText(/Licencia vencida/)).toBeTruthy();

    // Create new driver with unavailability period
    await user.click(screen.getByRole("button", { name: es.operations.drivers.createAction }));
    expect(screen.getByText(es.operations.drivers.license.missingFormNotice)).toBeTruthy();

    await user.type(screen.getByLabelText(/Nombre completo/), "Luis Soto");
    await user.type(screen.getByLabelText(/Teléfono/), "809-555-0155");
    await user.click(screen.getByRole("checkbox", { name: "Español" }));
    await user.click(screen.getByRole("checkbox", { name: "Inglés" }));

    await user.click(
      screen.getByRole("button", { name: es.operations.fleet.unavailability.addPeriod }),
    );
    expect(screen.getByText(es.operations.fleet.unavailability.reasonMedicalWarning)).toBeTruthy();

    await user.type(screen.getByLabelText(/Fecha de inicio/), "2026-12-28");
    await user.type(screen.getByLabelText(/Hora de inicio/), "09:00");
    await user.type(screen.getByLabelText(/Fecha de fin/), "2026-12-28");
    await user.type(screen.getByLabelText(/Hora de fin/), "13:00");
    await user.type(screen.getByLabelText(/Motivo corto/), "Capacitación interna");

    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => {
      expect(sentCreateBodies).toHaveLength(1);
    });
    expect(sentCreateBodies[0]).toMatchObject({
      expected_revision: 0,
      name: "Luis Soto",
      phone: "809-555-0155",
      languages: ["en", "es"],
      license_expires_on: null,
      active: true,
      unavailability: [
        {
          starts_at: "2026-12-28T09:00:00-04:00",
          ends_at: "2026-12-28T13:00:00-04:00",
          reason: "Capacitación interna",
        },
      ],
    });

    // Edit Elena Cruz: preserves unknown server language code "pl"
    const elenaRow = screen.getByRole("row", { name: /Elena Cruz/ });
    await user.click(within(elenaRow).getByRole("button", { name: es.catalog.actions.edit }));
    expect((screen.getByRole("checkbox", { name: /Polaco/i }) as HTMLInputElement).checked).toBe(
      true,
    );
    await user.click(screen.getByRole("checkbox", { name: "Inglés" }));
    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => {
      expect(sentEditBodies).toHaveLength(1);
    });
    expect(sentEditBodies[0]).toMatchObject({
      expected_revision: 1,
      languages: ["en", "es", "pl"],
    });
  });

  it("handles 409 conflict without losing draft, retries uncertain write with same operation_id, and confirms deactivation with explanation", async () => {
    const driverRecord: OperationDriver = {
      id: DRIVER_1_ID,
      name: "Carlos Vega",
      phone: "809-555-0101",
      languages: ["es"],
      license_expires_on: "2028-01-01",
      active: true,
      unavailability: [],
      revision: 1,
    };
    const updatedServerDriver: OperationDriver = {
      ...driverRecord,
      phone: "809-555-9999",
      revision: 2,
    };

    let patchAttempt = 0;
    const patchOperationIds: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === "/api/apollo/v1/operations/drivers" && req.method === "GET") {
        return jsonResponse({ data: [driverRecord], page: 1, has_more: false });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/drivers/${DRIVER_1_ID}` &&
        req.method === "GET"
      ) {
        return jsonResponse({ data: updatedServerDriver });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/drivers/${DRIVER_1_ID}` &&
        req.method === "PATCH"
      ) {
        patchAttempt += 1;
        const body = JSON.parse(await req.clone().text());
        patchOperationIds.push(body.operation_id);
        if (patchAttempt === 1) {
          return jsonResponse({ error: { code: "conflict" } }, 409);
        }
        if (patchAttempt === 2) {
          return jsonResponse({ error: { code: "server_error" } }, 500);
        }
        return jsonResponse({
          data: {
            ...updatedServerDriver,
            ...body,
            revision: updatedServerDriver.revision + 1,
          },
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, "/app/operaciones/choferes");

    await screen.findByText("Carlos Vega");

    // Deactivation confirmation explains no deletion / existing assignments show warning
    await user.click(screen.getByRole("button", { name: es.catalog.actions.deactivate }));
    const confirmDialog = screen.getByRole("alertdialog");
    expect(
      within(confirmDialog).getByText(
        /No se borra el registro ni su historial ni se quitan las asignaciones ya hechas/,
      ),
    ).toBeTruthy();
    await user.click(
      within(confirmDialog).getByRole("button", { name: es.catalog.actions.cancelForm }),
    );

    // Edit -> 409 conflict preserves draft -> reload latest -> 500 uncertain -> retry reuses same operation_id
    await user.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
    const nameInput = screen.getByLabelText(/Nombre completo/);
    await user.clear(nameInput);
    await user.type(nameInput, "Carlos Vega Jr.");
    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    expect(await screen.findByText(es.patterns.conflict.title)).toBeTruthy();
    expect((screen.getByLabelText(/Nombre completo/) as HTMLInputElement).value).toBe(
      "Carlos Vega Jr.",
    );

    await user.click(screen.getByRole("button", { name: es.patterns.conflict.reloadAction }));
    expect((screen.getByLabelText(/Teléfono/) as HTMLInputElement).value).toBe("809-555-9999");

    const phoneInput = screen.getByLabelText(/Teléfono/);
    await user.clear(phoneInput);
    await user.type(phoneInput, "809-555-7777");
    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }));

    expect(
      await screen.findByText(es.operations.drivers.updatedNotice("Carlos Vega")),
    ).toBeTruthy();
    expect(patchOperationIds).toHaveLength(3);
    expect(patchOperationIds[1]).toBe(patchOperationIds[2]);
  });

  it("creates, edits, removes unavailability periods, and shows history on Vehículos", async () => {
    const vehicles: OperationVehicle[] = [
      {
        id: VEHICLE_1_ID,
        name: "Van 04",
        plate: "I123456",
        vehicle_type: "Minibús",
        passenger_capacity: 12,
        luggage_capacity: 10,
        active: true,
        unavailability: [
          {
            starts_at: "2026-12-25T08:00:00-04:00",
            ends_at: "2026-12-25T11:00:00-04:00",
            reason: "Mantenimiento preventivo",
          },
        ],
        revision: 1,
      },
    ];
    const historyEntries: OperationVehicleChange[] = [
      {
        operation_id: "op-vh-1",
        entity_id: VEHICLE_1_ID,
        actor_user_id: 7,
        actor_name: "Ana Ruiz",
        before: null,
        after: vehicles[0],
        occurred_at: "2026-12-20T12:00:00Z",
      },
    ];

    const sentPatchBodies: unknown[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === "/api/apollo/v1/operations/vehicles" && req.method === "GET") {
        return jsonResponse({ data: vehicles, page: 1, has_more: false });
      }
      if (url.pathname === `/api/apollo/v1/operations/vehicles/${VEHICLE_1_ID}/history`) {
        return jsonResponse({ data: historyEntries, page: 1, has_more: false });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/vehicles/${VEHICLE_1_ID}` &&
        req.method === "PATCH"
      ) {
        const body = JSON.parse(await req.clone().text());
        sentPatchBodies.push(body);
        vehicles[0] = {
          ...vehicles[0],
          ...body,
          revision: vehicles[0].revision + 1,
        };
        return jsonResponse({ data: vehicles[0] });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, "/app/operaciones/vehiculos");

    expect(await screen.findByText("Van 04")).toBeTruthy();
    expect(screen.getByText("12 pasajeros")).toBeTruthy();
    expect(screen.getByText("10 maletas")).toBeTruthy();

    // Remove unavailability period in edit form
    await user.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
    await user.click(
      screen.getByRole("button", {
        name: es.operations.fleet.unavailability.removePeriod(1),
      }),
    );
    await user.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => {
      expect(sentPatchBodies).toHaveLength(1);
    });
    expect(sentPatchBodies[0]).toMatchObject({
      expected_revision: 1,
      unavailability: [],
    });

    // Open history panel
    await user.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText("Registro creado")).toBeTruthy();
    expect(screen.getByText(/Mantenimiento preventivo/)).toBeTruthy();
  });

  it("wires operations-api fleet endpoints directly", async () => {
    const requestedUrls: string[] = [];
    const transport: typeof fetch = vi.fn(async (input) => {
      const req = input instanceof Request ? input : new Request(String(input));
      requestedUrls.push(req.url);
      return jsonResponse({
        data: {
          mission_id: "bbbb1111-1111-4111-8111-111111111111",
          revision: 1,
          scheduled_at: "2026-12-20T10:00:00-04:00",
          passengers: 2,
          overlap_minutes: 60,
          drivers: [],
          vehicles: [],
        },
      });
    });

    const api = createOperationsApi("http://localhost", transport);
    const resources = await api.getMissionResources(
      dispatchMembership,
      "bbbb1111-1111-4111-8111-111111111111",
    );
    expect(resources.overlap_minutes).toBe(60);
    expect(requestedUrls[0]).toContain("/api/apollo/v1/operations/missions/");
  });
});
