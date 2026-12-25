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
  type OperationMissionEvent,
  type OperationMissionResources,
  type OperationTransferService,
  type OperationUnregularizedService,
  type OperationVehicle,
  type OperationVehicleChange,
} from "../src/api/operations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessRouter } from "../src/app/router";
import { addCalendarDays, todayInSantoDomingo } from "../src/features/catalog/catalog-format";
import {
  evaluateDriverLicenseStatus,
  formatDriverChangeSummary,
  formatResourceReason,
  formatUnavailabilityPeriodRange,
  formatVehicleChangeSummary,
  resolveDriverLanguageOptions,
} from "../src/features/operations/fleet-helpers";
import {
  buildRouteReviewCommandBody,
  formatOperationEventLines,
  validateRouteReviewDraft,
} from "../src/features/operations/operations-helpers";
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
    expect(screen.getByText(es.operations.drivers.dispatchOnlyPhoneValue)).toBeTruthy();
    expect(screen.queryByText("Sin teléfono")).toBeNull();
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

describe("F29b validated own-fleet assignment, route review, resource_conflict & history", () => {
  const SERVICE_ID = "aaaa1111-1111-4111-8111-111111111111";
  const MISSION_ID = "bbbb1111-1111-4111-8111-111111111111";
  const DRIVER_ELIGIBLE = "11111111-1111-4111-8111-111111111101";
  const DRIVER_OVERLAP = "11111111-1111-4111-8111-111111111102";
  const DRIVER_EXPIRED = "11111111-1111-4111-8111-111111111103";
  const DRIVER_UNAVAILABLE = "11111111-1111-4111-8111-111111111104";
  const DRIVER_INACTIVE = "11111111-1111-4111-8111-111111111105";
  const VEHICLE_ELIGIBLE = "22222222-2222-4222-8222-222222222201";
  const VEHICLE_SMALL = "22222222-2222-4222-8222-222222222202";

  function makeTransferService(
    overrides?: Partial<OperationTransferService>,
  ): OperationTransferService {
    return {
      id: SERVICE_ID,
      origin: "reservation",
      unplanned: null,
      mission_id: MISSION_ID,
      revision: 1,
      reservation_id: "cccc1111-1111-4111-8111-111111111111",
      type: "transfer",
      route_id: "dddd1111-1111-4111-8111-111111111111",
      branch_id: "puj-01",
      code: "R-0501",
      kind: "arrival",
      lead_name: "Mateo Santana",
      closed: false,
      closed_cause: null,
      holder_name: "Mateo Santana",
      adults: 4,
      children: 2,
      infants: 0,
      language: "es",
      phone: "+1 809 555 0101",
      flight: "AA 1042",
      mode: "private",
      origin_name: "PUJ",
      destination_name: "Hotel Sol",
      scheduled_at: "2026-12-20T14:00:00-04:00",
      business_date: "2026-12-20",
      public_notes: null,
      internal_notes: null,
      planning_status: "unassigned",
      execution_status: "pending",
      no_show: null,
      route_changed: false,
      assignment: null,
      stops: [
        {
          id: "ffff1111-1111-4111-8111-111111111111",
          position: 1,
          stop_type: "pickup",
          place_name: "PUJ",
        },
        {
          id: "ffff2222-2222-4222-8222-222222222222",
          position: 2,
          stop_type: "dropoff",
          place_name: "Hotel Sol",
        },
      ],
      attention: ["unassigned"],
      as_of: "2026-12-20T12:00:00-04:00",
      ...overrides,
    };
  }

  it("orders eligible before non-eligible with every Spanish reason, enforces dynamic overlap_minutes checkbox + reason, and unchecks on resource change", async () => {
    const service = makeTransferService();
    const resources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 1,
      scheduled_at: service.scheduled_at,
      passengers: 6,
      overlap_minutes: 45,
      drivers: [
        {
          id: DRIVER_EXPIRED,
          name: "Pedro Vencido",
          languages: ["es"],
          eligibility: "blocked",
          reasons: ["license_expired"],
          warnings: [],
        },
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana SinFecha",
          languages: ["es", "en"],
          eligibility: "eligible",
          reasons: [],
          warnings: ["license_missing"],
        },
        {
          id: DRIVER_UNAVAILABLE,
          name: "Luis Ausente",
          languages: ["es"],
          eligibility: "blocked",
          reasons: ["resource_unavailable"],
          warnings: [],
        },
        {
          id: DRIVER_OVERLAP,
          name: "Carlos Cercano",
          languages: ["es"],
          eligibility: "reason_required",
          reasons: ["resource_overlap"],
          warnings: [],
        },
        {
          id: DRIVER_INACTIVE,
          name: "Marco Inactivo",
          languages: ["es"],
          eligibility: "blocked",
          reasons: ["resource_inactive"],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_SMALL,
          name: "Sedán 02",
          plate: "A000002",
          vehicle_type: "Sedán",
          passenger_capacity: 3,
          luggage_capacity: 2,
          eligibility: "blocked",
          reasons: ["capacity_exceeded"],
          warnings: [],
        },
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: "I000008",
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: 10,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };

    const assignBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: service });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: resources });
      }
      if (url.pathname === "/api/apollo/v1/operations/suppliers") {
        return jsonResponse({ data: [] });
      }
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}/events`) {
        return jsonResponse({ data: [], page: 1, has_more: false });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/assignment` &&
        req.method === "POST"
      ) {
        const body = JSON.parse(await req.clone().text());
        assignBodies.push(body);
        return jsonResponse({
          data: {
            ...service,
            revision: 2,
            planning_status: "assigned",
            assignment: {
              kind: "own",
              driver_id: body.assignment.driver_id,
              vehicle_id: body.assignment.vehicle_id,
              driver_name: "Carlos Cercano",
              vehicle_label: "Minibús 08",
            },
            attention: [],
          },
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const dialog = await screen.findByRole("alertdialog");

    // No free-text inputs for own fleet
    expect(within(dialog).queryByRole("textbox", { name: /^Chofer/ })).toBeNull();
    expect(within(dialog).queryByRole("textbox", { name: /^Vehículo/ })).toBeNull();

    // Non-eligible group starts collapsed with count and opens on demand, showing disabled items after eligible
    const driverBlockedToggle = within(dialog).getByRole("button", { name: "No elegibles (3)" });
    const vehicleBlockedToggle = within(dialog).getByRole("button", { name: "No elegibles (1)" });
    expect(driverBlockedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(vehicleBlockedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(dialog).queryByText("Pedro Vencido")).toBeNull();
    expect(within(dialog).queryByText("Sedán 02")).toBeNull();

    await user.click(driverBlockedToggle);
    await user.click(vehicleBlockedToggle);
    expect(driverBlockedToggle.getAttribute("aria-expanded")).toBe("true");
    expect(vehicleBlockedToggle.getAttribute("aria-expanded")).toBe("true");

    const driverRadios = within(dialog)
      .getAllByRole("radio")
      .filter((el) => (el as HTMLInputElement).value.startsWith("11111111"));
    expect(driverRadios.map((el) => (el as HTMLInputElement).value)).toEqual([
      DRIVER_ELIGIBLE,
      DRIVER_OVERLAP,
      DRIVER_EXPIRED,
      DRIVER_UNAVAILABLE,
      DRIVER_INACTIVE,
    ]);
    expect((driverRadios[0] as HTMLInputElement).disabled).toBe(false);
    expect((driverRadios[1] as HTMLInputElement).disabled).toBe(false);
    expect((driverRadios[2] as HTMLInputElement).disabled).toBe(true);
    expect((driverRadios[3] as HTMLInputElement).disabled).toBe(true);
    expect((driverRadios[4] as HTMLInputElement).disabled).toBe(true);

    expect(within(dialog).getByText("Sin fecha de licencia")).toBeTruthy();
    expect(within(dialog).getByText("Licencia vencida")).toBeTruthy();
    expect(within(dialog).getByText("No disponible en este horario")).toBeTruthy();
    expect(within(dialog).getByText("Inactivo")).toBeTruthy();
    expect(within(dialog).getByText("Otro servicio a menos de 45 min")).toBeTruthy();
    expect(
      within(dialog).getByText("Capacidad: 12 pax (servicio: 6 pax) · 10 maletas"),
    ).toBeTruthy();
    expect(within(dialog).getByText("Capacidad insuficiente (3 pax para 6 pax)")).toBeTruthy();

    // Select overlap driver + eligible vehicle -> checkbox uses overlap_minutes=45
    await user.click(within(dialog).getByRole("radio", { name: /Carlos Cercano/ }));
    await user.click(within(dialog).getByRole("radio", { name: /Minibús 08/ }));
    const overlapCheckbox = within(dialog).getByRole("checkbox", {
      name: /Acepto que tiene otro servicio a menos de 45 minutos/,
    }) as HTMLInputElement;
    expect(overlapCheckbox.checked).toBe(false);

    // Submitting without checkbox or reason fails client validation
    await user.click(within(dialog).getByRole("button", { name: es.catalog.actions.save }));
    expect(within(dialog).getByText(es.operations.validation.acceptOverlapRequired)).toBeTruthy();
    expect(within(dialog).getByText(es.operations.validation.reasonRequired)).toBeTruthy();
    expect(assignBodies).toHaveLength(0);

    // Check overlap checkbox, then switch driver to Ana SinFecha and back -> checkbox must uncheck!
    await user.click(overlapCheckbox);
    expect(overlapCheckbox.checked).toBe(true);
    await user.click(within(dialog).getByRole("radio", { name: /Ana SinFecha/ }));
    expect(
      within(dialog).queryByRole("checkbox", {
        name: /Acepto que tiene otro servicio a menos de 45 minutos/,
      }),
    ).toBeNull();
    await user.click(within(dialog).getByRole("radio", { name: /Carlos Cercano/ }));
    const reappearedCheckbox = within(dialog).getByRole("checkbox", {
      name: /Acepto que tiene otro servicio a menos de 45 minutos/,
    }) as HTMLInputElement;
    expect(reappearedCheckbox.checked).toBe(false);

    // Check checkbox + fill reason -> sends accept_overlap: true
    await user.click(reappearedCheckbox);
    await user.type(
      within(dialog).getByRole("textbox", { name: /Motivo/ }),
      "Tiene 40 min de margen entre llegadas",
    );
    await user.click(within(dialog).getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => expect(assignBodies).toHaveLength(1));
    expect(assignBodies[0]).toMatchObject({
      expected_revision: 1,
      assignment: {
        kind: "own",
        driver_id: DRIVER_OVERLAP,
        vehicle_id: VEHICLE_ELIGIBLE,
      },
      accept_overlap: true,
      reason: "Tiene 40 min de margen entre llegadas",
    });
  });

  it("handles 409 eligibility refresh, preserves valid choice, requests explicit acceptance when new overlap appears, and renders empty fleet links", async () => {
    const service = makeTransferService();
    let resourcesCall = 0;
    const initialResources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 1,
      scheduled_at: service.scheduled_at,
      passengers: 4,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana Lista",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: null,
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: null,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };
    const overlapAppearedResources: OperationMissionResources = {
      ...initialResources,
      drivers: [
        {
          ...initialResources.drivers[0],
          eligibility: "reason_required",
          reasons: ["resource_overlap"],
        },
      ],
    };

    const assignBodies: unknown[] = [];
    let assignAttempts = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: service });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        resourcesCall += 1;
        return jsonResponse({
          data: resourcesCall === 1 ? initialResources : overlapAppearedResources,
        });
      }
      if (url.pathname === "/api/apollo/v1/operations/suppliers") {
        return jsonResponse({ data: [] });
      }
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}/events`) {
        return jsonResponse({ data: [], page: 1, has_more: false });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/assignment` &&
        req.method === "POST"
      ) {
        assignAttempts += 1;
        const body = JSON.parse(await req.clone().text());
        assignBodies.push(body);
        if (assignAttempts === 1) {
          return jsonResponse({ error: { code: "resource_overlap" } }, 409);
        }
        return jsonResponse({
          data: {
            ...service,
            revision: 2,
            planning_status: "assigned",
            assignment: {
              kind: "own",
              driver_id: DRIVER_ELIGIBLE,
              vehicle_id: VEHICLE_ELIGIBLE,
              driver_name: "Ana Lista",
              vehicle_label: "Minibús 08",
            },
            attention: [],
          },
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const dialog = await screen.findByRole("alertdialog");

    await user.click(within(dialog).getByRole("radio", { name: /Ana Lista/ }));
    await user.click(within(dialog).getByRole("radio", { name: /Minibús 08/ }));
    await user.click(within(dialog).getByRole("button", { name: es.catalog.actions.save }));

    // 409 resource_overlap refreshes options, preserves selection, explains what changed, and requires explicit acceptance (never auto-sends!)
    expect(
      await within(dialog).findByText(es.operations.assignment.eligibility409Title),
    ).toBeTruthy();
    expect(
      (within(dialog).getByRole("radio", { name: /Ana Lista/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (within(dialog).getByRole("radio", { name: /Minibús 08/ }) as HTMLInputElement).checked,
    ).toBe(true);
    const cb = within(dialog).getByRole("checkbox", {
      name: /Acepto que tiene otro servicio a menos de 60 minutos/,
    }) as HTMLInputElement;
    expect(cb.checked).toBe(false);
    expect(assignBodies[0]).not.toHaveProperty("accept_overlap");

    await user.click(cb);
    await user.type(within(dialog).getByRole("textbox", { name: /Motivo/ }), "Cubierto sin atraso");
    await user.click(within(dialog).getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(assignBodies).toHaveLength(2));
    expect(assignBodies[1]).toMatchObject({ accept_overlap: true });

    // Empty fleet state shows links when user has dispatch capability
    cleanup();
    const emptyFetch = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(String(input));
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: service });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({
          data: {
            ...initialResources,
            drivers: [],
            vehicles: [],
          },
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", emptyFetch);

    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);
    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const emptyDialog = await screen.findByRole("alertdialog");
    expect(
      await within(emptyDialog).findByText(es.operations.assignment.emptyBothTitle),
    ).toBeTruthy();
    expect(
      within(emptyDialog)
        .getByRole("link", {
          name: es.operations.assignment.registerDriversLink,
        })
        .getAttribute("href"),
    ).toBe("/app/operaciones/choferes");
    expect(
      within(emptyDialog)
        .getByRole("link", {
          name: es.operations.assignment.registerVehiclesLink,
        })
        .getAttribute("href"),
    ).toBe("/app/operaciones/vehiculos");
    expect(
      (
        within(emptyDialog).getByRole("button", {
          name: es.catalog.actions.save,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      within(emptyDialog).getByText(es.operations.assignment.saveBlockedNoEligibleBoth),
    ).toBeTruthy();
  });

  it("enforces fleet rules in Confirmar cambio de ruta, explains resource_conflict in list & detail, preserves legacy free-text, and renders overlap_accepted in history", async () => {
    const blockedRouteChangedService = makeTransferService({
      revision: 3,
      planning_status: "assigned",
      route_changed: true,
      assignment: {
        kind: "own",
        driver_id: DRIVER_ELIGIBLE,
        vehicle_id: VEHICLE_SMALL,
        driver_name: "Ana Lista",
        vehicle_label: "Sedán 02",
      },
      attention: ["route_changed", "resource_conflict"],
    });
    const legacyService = makeTransferService({
      id: "aaaa9999-9999-4999-8999-999999999999",
      code: "R-0999",
      planning_status: "assigned",
      assignment: {
        kind: "own",
        driver_name: "Chofer Legado",
        vehicle_label: "Van Antigua",
      },
      attention: [],
    });

    const resourcesForBlocked: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 3,
      scheduled_at: blockedRouteChangedService.scheduled_at,
      passengers: 6,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana Lista",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_SMALL,
          name: "Sedán 02",
          plate: null,
          vehicle_type: "Sedán",
          passenger_capacity: 3,
          luggage_capacity: null,
          eligibility: "blocked",
          reasons: ["capacity_exceeded"],
          warnings: [],
        },
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: null,
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: null,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };

    const eventsWithOverlap: OperationMissionEvent[] = [
      {
        operation_id: "op-ov-1",
        mission_id: MISSION_ID,
        event_type: "assigned",
        actor_user_id: 7,
        actor_name: "Despacho",
        reason: "Margen suficiente",
        changed_fields: [],
        evidence: null,
        before: null,
        after: {
          planning_status: "assigned",
          execution_status: "pending",
          route_changed: false,
          closed: false,
          overlap_accepted: true,
          assignment: {
            kind: "own",
            driver_id: DRIVER_ELIGIBLE,
            vehicle_id: VEHICLE_ELIGIBLE,
            driver_name: "Ana Lista",
            vehicle_label: "Minibús 08",
            supplier_name: null,
          },
          revision: 2,
        },
        occurred_at: "2026-12-20T12:00:00Z",
      },
      {
        operation_id: "op-ov-2",
        mission_id: MISSION_ID,
        event_type: "route_reviewed",
        actor_user_id: 7,
        actor_name: "Despacho",
        reason: "Confirmado con nueva hora",
        changed_fields: [],
        evidence: null,
        before: null,
        after: {
          planning_status: "assigned",
          execution_status: "pending",
          route_changed: false,
          closed: false,
          overlap_accepted: true,
          assignment: {
            kind: "own",
            driver_id: DRIVER_ELIGIBLE,
            vehicle_id: VEHICLE_ELIGIBLE,
            driver_name: "Ana Lista",
            vehicle_label: "Minibús 08",
            supplier_name: null,
          },
          revision: 3,
        },
        occurred_at: "2026-12-20T12:30:00Z",
      },
    ];

    expect(formatOperationEventLines(eventsWithOverlap[0])).toContain(
      es.operations.detail.history.overlapAccepted,
    );
    expect(formatOperationEventLines(eventsWithOverlap[1])).toContain(
      es.operations.detail.history.overlapAccepted,
    );

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(String(input));
      const url = new URL(req.url);
      if (url.pathname === "/api/apollo/v1/operations/services") {
        return jsonResponse({
          data: [blockedRouteChangedService, legacyService],
          page: 1,
          has_more: false,
          as_of: "2026-12-20T12:00:00-04:00",
        });
      }
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: blockedRouteChangedService });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: resourcesForBlocked });
      }
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}/events`) {
        return jsonResponse({ data: eventsWithOverlap, page: 1, has_more: false });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    // Board shows legacy free-text assignment and resource_conflict explanation
    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, "/app/operaciones?date=2026-12-20");
    expect(await screen.findByText("Flota propia · Chofer Legado · Van Antigua")).toBeTruthy();
    expect(
      within(screen.getByRole("table")).getByText(es.operations.attention.resource_conflict),
    ).toBeTruthy();
    expect(screen.getByText(es.operations.attention.resource_conflict_help)).toBeTruthy();

    // Detail shows resource_conflict explanation and overlap_accepted in history
    await user.click(screen.getAllByRole("link", { name: es.operations.actions.detail })[0]);
    expect(await screen.findByText(es.operations.detail.resourceConflictTitle)).toBeTruthy();
    expect(screen.getByText(es.operations.detail.resourceConflictDescription)).toBeTruthy();
    expect(await screen.findAllByText(es.operations.detail.history.overlapAccepted)).toHaveLength(
      2,
    );

    // Open route_review: blocked vehicle disables Mantener asignación and offers Cambiar asignación
    await user.click(
      screen.getAllByRole("button", { name: es.operations.actions.reviewChange })[0],
    );
    const reviewDialog = await screen.findByRole("alertdialog");
    expect(
      await within(reviewDialog).findByText(es.operations.assignment.routeReviewBlockedTitle),
    ).toBeTruthy();
    expect(
      within(reviewDialog).getByText(/Sedán 02: Capacidad insuficiente \(3 pax para 6 pax\)/),
    ).toBeTruthy();
    expect(
      (
        within(reviewDialog).getByRole("button", {
          name: es.operations.actions.keepAssignment,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);

    // Clicking Cambiar asignación switches cleanly to Assign dialog
    await user.click(
      within(reviewDialog).getByRole("button", { name: es.operations.actions.changeAssignment }),
    );
    expect(
      await screen.findByRole("heading", { name: /Cambiar asignación · R-0501/ }),
    ).toBeTruthy();
  });

  it("handles 30 drivers + >8 vehicles with local filter, keeps selected option visible, and preserves URL/storage", async () => {
    const service = makeTransferService();
    const drivers = Array.from({ length: 30 }, (_, index) => {
      const n = index + 1;
      const isBlocked = n > 22;
      return {
        id: `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`,
        name: `Chofer ${String(n).padStart(2, "0")}`,
        languages: ["es"] as const,
        eligibility: (isBlocked ? "blocked" : "eligible") as "blocked" | "eligible",
        reasons: isBlocked ? (["license_expired"] as const) : ([] as const),
        warnings: [] as const,
      };
    });
    const vehicles = Array.from({ length: 10 }, (_, index) => {
      const n = index + 1;
      const isBlocked = n > 8;
      return {
        id: `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`,
        name: `Bus ${String(n).padStart(2, "0")}`,
        plate: `P-${900 + n}`,
        vehicle_type: "Minibús",
        passenger_capacity: isBlocked ? 2 : 12,
        luggage_capacity: 6,
        eligibility: (isBlocked ? "blocked" : "eligible") as "blocked" | "eligible",
        reasons: isBlocked ? (["capacity_exceeded"] as const) : ([] as const),
        warnings: [] as const,
      };
    });
    const resources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 1,
      scheduled_at: service.scheduled_at,
      passengers: 4,
      overlap_minutes: 60,
      drivers,
      vehicles,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(String(input));
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: service });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: resources });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);
    localStorage.clear();
    sessionStorage.clear();

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const dialog = await screen.findByRole("alertdialog");

    // Collapsed by default
    const blockedToggle = within(dialog).getByRole("button", { name: "No elegibles (8)" });
    expect(blockedToggle.getAttribute("aria-expanded")).toBe("false");
    expect(within(dialog).queryByText("Chofer 25")).toBeNull();

    // Select Chofer 05, then filter to Chofer 20 -> Chofer 05 stays visible & checked
    await user.click(within(dialog).getByRole("radio", { name: /Chofer 05/ }));
    const driverFilter = within(dialog).getByRole("searchbox", {
      name: es.operations.assignment.filterDriversLabel,
    });
    await user.type(driverFilter, "Chofer 20");
    expect(
      (within(dialog).getByRole("radio", { name: /Chofer 05/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(within(dialog).getByRole("radio", { name: /Chofer 20/ })).toBeTruthy();
    expect(within(dialog).queryByRole("radio", { name: /Chofer 01/ })).toBeNull();

    // Vehicle filter matches by plate too
    const vehicleFilter = within(dialog).getByRole("searchbox", {
      name: es.operations.assignment.filterVehiclesLabel,
    });
    await user.type(vehicleFilter, "P-902");
    expect(within(dialog).getByRole("radio", { name: /Bus 02/ })).toBeTruthy();
    expect(within(dialog).queryByRole("radio", { name: /Bus 01/ })).toBeNull();

    // Nothing leaked to URL or browser storage
    expect(window.location.search).toBe("");
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it("explains assigned non-eligible resource on open without selecting/sending it, and focuses first eligible radio on validation error", async () => {
    const service = makeTransferService({
      revision: 2,
      planning_status: "assigned",
      assignment: {
        kind: "own",
        driver_id: DRIVER_EXPIRED,
        vehicle_id: VEHICLE_ELIGIBLE,
        driver_name: "Pedro Vencido",
        vehicle_label: "Minibús 08",
      },
    });
    const resources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 2,
      scheduled_at: service.scheduled_at,
      passengers: 4,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_EXPIRED,
          name: "Pedro Vencido",
          languages: ["es"],
          eligibility: "blocked",
          reasons: ["license_expired"],
          warnings: [],
        },
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana Lista",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: "I000008",
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: 10,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };

    const assignRequests: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: service });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: resources });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/assignment` &&
        req.method === "POST"
      ) {
        assignRequests.push(req.url);
        return jsonResponse({ data: service });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    await user.click(
      await screen.findByRole("button", { name: es.operations.actions.changeAssignment }),
    );
    const dialog = await screen.findByRole("alertdialog");

    expect(
      await within(dialog).findByText(
        "El chofer asignado (Pedro Vencido) ya no es elegible: Licencia vencida. Elige otro para guardar.",
      ),
    ).toBeTruthy();

    // Expand blocked group and verify Pedro Vencido is NOT checked
    await user.click(within(dialog).getByRole("button", { name: "No elegibles (1)" }));
    const blockedDriverRadio = within(dialog).getByRole("radio", {
      name: /Pedro Vencido/,
    }) as HTMLInputElement;
    expect(blockedDriverRadio.disabled).toBe(true);
    expect(blockedDriverRadio.checked).toBe(false);

    // Valid vehicle remained selected
    expect(
      (within(dialog).getByRole("radio", { name: /Minibús 08/ }) as HTMLInputElement).checked,
    ).toBe(true);

    // Submit does NOT hit server; focuses first eligible driver radio
    await user.click(within(dialog).getByRole("button", { name: es.catalog.actions.save }));
    expect(within(dialog).getByText(es.operations.validation.ownDriverRequired)).toBeTruthy();
    expect(assignRequests).toHaveLength(0);
    const firstEligibleDriver = within(dialog).getByRole("radio", {
      name: /Ana Lista/,
    }) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(firstEligibleDriver));

    // Also test missing vehicle moves focus to first eligible vehicle radio
    cleanup();
    const serviceMissingVehicle = makeTransferService();
    const resourcesTwoVehicles: OperationMissionResources = {
      ...resources,
      drivers: [
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana Lista",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const req = input instanceof Request ? input : new Request(String(input));
        const url = new URL(req.url);
        if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
          return jsonResponse({ data: serviceMissingVehicle });
        }
        if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
          return jsonResponse({ data: resourcesTwoVehicles });
        }
        return jsonResponse({ data: [], page: 1, has_more: false });
      }),
    );

    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);
    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const dialog2 = await screen.findByRole("alertdialog");
    await user.click(within(dialog2).getByRole("radio", { name: /Ana Lista/ }));
    await user.click(within(dialog2).getByRole("button", { name: es.catalog.actions.save }));
    expect(within(dialog2).getByText(es.operations.validation.ownVehicleRequired)).toBeTruthy();
    const firstEligibleVehicle = within(dialog2).getByRole("radio", {
      name: /Minibús 08/,
    }) as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(firstEligibleVehicle));
  });

  it("auto-opens non-eligible group and disables Guardar when no eligible drivers exist while keeping supplier available, and avoids hardcoded 60 fallback", async () => {
    expect(formatResourceReason("resource_overlap", undefined)).toBe("Otro servicio cercano");
    expect(es.operations.fleet.unavailability.description).toBe(
      "No estará disponible desde la hora de inicio y vuelve a estarlo a la hora de fin.",
    );

    const service = makeTransferService();
    const noDriversEligible: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 1,
      scheduled_at: service.scheduled_at,
      passengers: 4,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_EXPIRED,
          name: "Pedro Vencido",
          languages: ["es"],
          eligibility: "blocked",
          reasons: ["license_expired"],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: null,
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: null,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const req = input instanceof Request ? input : new Request(String(input));
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: service });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: noDriversEligible });
      }
      if (url.pathname === "/api/apollo/v1/operations/suppliers") {
        return jsonResponse({
          data: [{ id: "33333333-3333-4333-8333-333333333301", name: "Trans Caribe" }],
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const dialog = await screen.findByRole("alertdialog");

    // Non-eligible section opens automatically when 0 eligible exist
    const blockedToggle = within(dialog).getByRole("button", { name: "No elegibles (1)" });
    expect(blockedToggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(dialog).getByText("Pedro Vencido")).toBeTruthy();

    // Save button is disabled with explanation
    const saveButton = within(dialog).getByRole("button", {
      name: es.catalog.actions.save,
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);
    expect(
      within(dialog).getByText(es.operations.assignment.saveBlockedNoEligibleDrivers),
    ).toBeTruthy();

    // Supplier radio stays enabled and enables Save
    await user.click(
      within(dialog).getByRole("radio", { name: es.operations.assignment.supplierKind }),
    );
    expect(saveButton.disabled).toBe(false);
  });

  it("validates validateRouteReviewDraft with and without overlap acceptance", () => {
    expect(validateRouteReviewDraft({ accept_overlap: false, reason: "" }, false)).toEqual({
      fieldErrors: {},
      acceptOverlap: false,
      reason: null,
    });

    expect(
      validateRouteReviewDraft({ accept_overlap: true, reason: "  Ruta revisada  " }, false),
    ).toEqual({
      fieldErrors: {},
      acceptOverlap: false,
      reason: "Ruta revisada",
    });

    expect(
      validateRouteReviewDraft({ accept_overlap: false, reason: "a".repeat(501) }, false),
    ).toMatchObject({
      fieldErrors: { reason: es.operations.validation.reasonMaxLength },
      acceptOverlap: false,
      reason: "a".repeat(501),
    });

    expect(validateRouteReviewDraft({ accept_overlap: false, reason: "   " }, true)).toEqual({
      fieldErrors: {
        accept_overlap: es.operations.validation.acceptOverlapRequired,
        reason: es.operations.validation.reasonRequired,
      },
      acceptOverlap: false,
      reason: null,
    });

    expect(validateRouteReviewDraft({ accept_overlap: true, reason: "" }, true)).toEqual({
      fieldErrors: {
        reason: es.operations.validation.reasonRequired,
      },
      acceptOverlap: true,
      reason: null,
    });

    expect(
      validateRouteReviewDraft({ accept_overlap: false, reason: "Margen suficiente" }, true),
    ).toEqual({
      fieldErrors: {
        accept_overlap: es.operations.validation.acceptOverlapRequired,
      },
      acceptOverlap: false,
      reason: "Margen suficiente",
    });

    expect(
      validateRouteReviewDraft({ accept_overlap: true, reason: "  Margen suficiente  " }, true),
    ).toEqual({
      fieldErrors: {},
      acceptOverlap: true,
      reason: "Margen suficiente",
    });

    expect(buildRouteReviewCommandBody(3, null, false)).toEqual({ expected_revision: 3 });
    expect(buildRouteReviewCommandBody(3, "Margen suficiente", true)).toEqual({
      expected_revision: 3,
      accept_overlap: true,
      reason: "Margen suficiente",
    });
  });

  it("blocks Confirmar cambio de ruta for a typed assignment and offers Cambiar asignación", async () => {
    const legacyService = makeTransferService({
      revision: 4,
      planning_status: "assigned",
      route_changed: true,
      assignment: { kind: "own", driver_name: "Pedro Manual", vehicle_label: "Van sin registro" },
      attention: ["route_changed"],
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        return new URL(req.url).pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`
          ? jsonResponse({ data: legacyService })
          : jsonResponse({ data: [], page: 1, has_more: false });
      }),
    );

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);
    const reviewButtons = await screen.findAllByRole("button", {
      name: es.operations.actions.reviewChange,
    });
    await user.click(reviewButtons[0]);
    const dialog = await screen.findByRole("alertdialog");

    expect(
      await within(dialog).findByText(
        es.operations.assignment.routeReviewTypedAssignment("Pedro Manual", "Van sin registro"),
      ),
    ).toBeTruthy();
    expect(
      (
        within(dialog).getByRole("button", {
          name: es.operations.actions.keepAssignment,
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      within(dialog).getByRole("button", { name: es.operations.actions.changeAssignment }),
    ).toBeTruthy();
  });

  it("requires overlap checkbox and reason in Confirmar cambio de ruta for reason_required resources and sends accept_overlap: true", async () => {
    const routeChangedService = makeTransferService({
      revision: 4,
      planning_status: "assigned",
      route_changed: true,
      assignment: {
        kind: "own",
        driver_id: DRIVER_OVERLAP,
        vehicle_id: VEHICLE_ELIGIBLE,
        driver_name: "Carlos Cercano",
        vehicle_label: "Minibús 08",
      },
      attention: ["route_changed"],
    });
    const overlapResources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 4,
      scheduled_at: routeChangedService.scheduled_at,
      passengers: 6,
      overlap_minutes: 45,
      drivers: [
        {
          id: DRIVER_OVERLAP,
          name: "Carlos Cercano",
          languages: ["es"],
          eligibility: "reason_required",
          reasons: ["resource_overlap"],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: null,
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: null,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };

    const routeReviewBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: routeChangedService });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: overlapResources });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/route-review` &&
        req.method === "POST"
      ) {
        const body = JSON.parse(await req.clone().text());
        routeReviewBodies.push(body);
        return jsonResponse({
          data: {
            ...routeChangedService,
            revision: 5,
            route_changed: false,
            attention: [],
          },
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    const reviewButtons1 = await screen.findAllByRole("button", {
      name: es.operations.actions.reviewChange,
    });
    await user.click(reviewButtons1[0]);
    const dialog = await screen.findByRole("alertdialog");

    const checkbox = (await within(dialog).findByRole("checkbox", {
      name: /Acepto que tiene otro servicio a menos de 45 minutos/,
    })) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    // Submitting without checkbox and reason blocks client-side and focuses checkbox
    await user.click(
      within(dialog).getByRole("button", { name: es.operations.actions.keepAssignment }),
    );
    expect(within(dialog).getByText(es.operations.validation.acceptOverlapRequired)).toBeTruthy();
    expect(within(dialog).getByText(es.operations.validation.reasonRequired)).toBeTruthy();
    expect(routeReviewBodies).toHaveLength(0);
    await waitFor(() => expect(document.activeElement).toBe(checkbox));

    // Checking box without reason still blocks
    await user.click(checkbox);
    await user.click(
      within(dialog).getByRole("button", { name: es.operations.actions.keepAssignment }),
    );
    expect(within(dialog).getByText(es.operations.validation.reasonRequired)).toBeTruthy();
    expect(routeReviewBodies).toHaveLength(0);

    // Providing reason submits accept_overlap: true
    await user.type(
      within(dialog).getByRole("textbox", { name: /Motivo/ }),
      "Salida ajustada con margen suficiente",
    );
    await user.click(
      within(dialog).getByRole("button", { name: es.operations.actions.keepAssignment }),
    );

    await waitFor(() => expect(routeReviewBodies).toHaveLength(1));
    expect(routeReviewBodies[0]).toMatchObject({
      expected_revision: 4,
      accept_overlap: true,
      reason: "Salida ajustada con margen suficiente",
    });
  });

  it("handles 409 resource_overlap in Confirmar cambio de ruta by refreshing resources without auto-resubmitting and requesting acceptance", async () => {
    const routeChangedService = makeTransferService({
      revision: 4,
      planning_status: "assigned",
      route_changed: true,
      assignment: {
        kind: "own",
        driver_id: DRIVER_ELIGIBLE,
        vehicle_id: VEHICLE_ELIGIBLE,
        driver_name: "Ana Lista",
        vehicle_label: "Minibús 08",
      },
      attention: ["route_changed"],
    });
    const initialResources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 4,
      scheduled_at: routeChangedService.scheduled_at,
      passengers: 6,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana Lista",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: null,
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: null,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };
    const overlapAppearedResources: OperationMissionResources = {
      ...initialResources,
      drivers: [
        {
          ...initialResources.drivers[0],
          eligibility: "reason_required",
          reasons: ["resource_overlap"],
        },
      ],
    };

    let resourcesCalls = 0;
    const routeReviewBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: routeChangedService });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        resourcesCalls += 1;
        return jsonResponse({
          data: resourcesCalls === 1 ? initialResources : overlapAppearedResources,
        });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/route-review` &&
        req.method === "POST"
      ) {
        const body = JSON.parse(await req.clone().text());
        routeReviewBodies.push(body);
        if (routeReviewBodies.length === 1) {
          return jsonResponse({ error: { code: "resource_overlap" } }, 409);
        }
        return jsonResponse({
          data: {
            ...routeChangedService,
            revision: 5,
            route_changed: false,
            attention: [],
          },
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    const reviewButtons1 = await screen.findAllByRole("button", {
      name: es.operations.actions.reviewChange,
    });
    await user.click(reviewButtons1[0]);
    const dialog = await screen.findByRole("alertdialog");

    // Wait for initial eligible resources -> checkbox is hidden
    await waitFor(() => expect(resourcesCalls).toBe(1));
    expect(
      within(dialog).queryByRole("checkbox", { name: /Acepto que tiene otro servicio/ }),
    ).toBeNull();

    // First submit returns 409 resource_overlap -> refreshes resources, does not auto-resubmit, requests explicit acceptance
    await user.click(
      within(dialog).getByRole("button", { name: es.operations.actions.keepAssignment }),
    );

    expect(
      await within(dialog).findByText(es.operations.assignment.eligibility409Title),
    ).toBeTruthy();
    expect(resourcesCalls).toBe(2);
    expect(routeReviewBodies).toHaveLength(1);
    expect(routeReviewBodies[0]).not.toHaveProperty("accept_overlap");

    const checkbox = within(dialog).getByRole("checkbox", {
      name: /Acepto que tiene otro servicio a menos de 60 minutos/,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    // Explicit acceptance + reason succeeds on second submit
    await user.click(checkbox);
    await user.type(
      within(dialog).getByRole("textbox", { name: /Motivo/ }),
      "Horario confirmado con despacho",
    );
    await user.click(
      within(dialog).getByRole("button", { name: es.operations.actions.keepAssignment }),
    );

    await waitFor(() => expect(routeReviewBodies).toHaveLength(2));
    expect(routeReviewBodies[1]).toMatchObject({
      expected_revision: 4,
      accept_overlap: true,
      reason: "Horario confirmado con despacho",
    });
  });

  it("shows only period range and count in driver/vehicle lists while keeping reason in form and history, and handles 409 + uncertain retry on vehicle deactivation", async () => {
    expect(
      formatUnavailabilityPeriodRange({
        starts_at: "2026-12-25T08:00:00-04:00",
        ends_at: "2026-12-25T11:00:00-04:00",
      }),
    ).toBe("25 dic de 2026 · 08:00 → 25 dic de 2026 · 11:00");

    const driverRecord: OperationDriver = {
      id: DRIVER_1_ID,
      name: "Carlos Vega",
      phone: null,
      languages: ["es"],
      license_expires_on: "2028-01-01",
      active: true,
      unavailability: [
        {
          starts_at: "2026-12-26T09:00:00-04:00",
          ends_at: "2026-12-26T12:00:00-04:00",
          reason: "Motivo privado chofer",
        },
      ],
      revision: 1,
    };
    const driverHistory: OperationDriverChange[] = [
      {
        operation_id: "op-dh-1",
        entity_id: DRIVER_1_ID,
        actor_user_id: 7,
        actor_name: "Despacho",
        before: null,
        after: driverRecord,
        occurred_at: "2026-12-20T12:00:00Z",
      },
    ];

    let vehicleListCalls = 0;
    const initialVehicle: OperationVehicle = {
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
          reason: "Mantenimiento privado",
        },
      ],
      revision: 1,
    };
    let serverVehicle: OperationVehicle = { ...initialVehicle };
    const vehicleHistory: OperationVehicleChange[] = [
      {
        operation_id: "op-vh-1",
        entity_id: VEHICLE_1_ID,
        actor_user_id: 7,
        actor_name: "Despacho",
        before: null,
        after: initialVehicle,
        occurred_at: "2026-12-20T12:00:00Z",
      },
    ];
    let vehiclePatchAttempt = 0;
    const vehiclePatchOperationIds: string[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === "/api/apollo/v1/operations/drivers" && req.method === "GET") {
        return jsonResponse({ data: [driverRecord], page: 1, has_more: false });
      }
      if (url.pathname === `/api/apollo/v1/operations/drivers/${DRIVER_1_ID}/history`) {
        return jsonResponse({ data: driverHistory, page: 1, has_more: false });
      }
      if (url.pathname === "/api/apollo/v1/operations/vehicles" && req.method === "GET") {
        vehicleListCalls += 1;
        return jsonResponse({ data: [serverVehicle], page: 1, has_more: false });
      }
      if (url.pathname === `/api/apollo/v1/operations/vehicles/${VEHICLE_1_ID}/history`) {
        return jsonResponse({ data: vehicleHistory, page: 1, has_more: false });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/vehicles/${VEHICLE_1_ID}` &&
        req.method === "PATCH"
      ) {
        vehiclePatchAttempt += 1;
        const body = JSON.parse(await req.clone().text());
        vehiclePatchOperationIds.push(body.operation_id);
        if (vehiclePatchAttempt === 1) {
          serverVehicle = { ...serverVehicle, revision: 2 };
          return jsonResponse({ error: { code: "conflict", message: "El vehículo cambió" } }, 409);
        }
        if (vehiclePatchAttempt === 2) {
          return jsonResponse({ error: { code: "server_error", message: "Error temporal" } }, 500);
        }
        serverVehicle = {
          ...serverVehicle,
          active: body.active,
          revision: serverVehicle.revision + 1,
        };
        return jsonResponse({ data: serverVehicle });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    // 1) Drivers list omits reason, while edit form & history display it
    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, "/app/operaciones/choferes");

    expect(await screen.findByText("Carlos Vega")).toBeTruthy();
    expect(screen.getByText("1 periodo registrado")).toBeTruthy();
    expect(screen.getByText("26 dic de 2026 · 09:00 → 26 dic de 2026 · 12:00")).toBeTruthy();
    expect(screen.queryByText(/Motivo privado chofer/)).toBeNull();

    await user.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
    expect((screen.getByLabelText(/Motivo corto/) as HTMLInputElement).value).toBe(
      "Motivo privado chofer",
    );
    await user.click(screen.getByRole("button", { name: es.catalog.actions.cancelForm }));

    await user.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(/Motivo privado chofer/)).toBeTruthy();

    // 2) Vehicles list omits reason, form & history show it, and vehicle deactivation handles 409 + uncertain retry
    cleanup();
    renderFleetApp(dispatchMembership, "/app/operaciones/vehiculos");

    expect(await screen.findByText("Van 04")).toBeTruthy();
    expect(screen.getByText("1 periodo registrado")).toBeTruthy();
    expect(screen.getByText("25 dic de 2026 · 08:00 → 25 dic de 2026 · 11:00")).toBeTruthy();
    expect(screen.queryByText(/Mantenimiento privado/)).toBeNull();

    await user.click(screen.getByRole("button", { name: es.catalog.actions.edit }));
    expect((screen.getByLabelText(/Motivo corto/) as HTMLInputElement).value).toBe(
      "Mantenimiento privado",
    );
    await user.click(screen.getByRole("button", { name: es.catalog.actions.cancelForm }));

    await user.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(/Mantenimiento privado/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: es.catalog.actions.closeHistory }));

    // 409 conflict on deactivate shows alert error and refreshes list revision
    await user.click(screen.getByRole("button", { name: es.catalog.actions.deactivate }));
    const confirm1 = await screen.findByRole("alertdialog");
    await user.click(
      within(confirm1).getByRole("button", {
        name: es.operations.vehicles.confirmToggleAction(true),
      }),
    );
    expect(await screen.findByRole("alert")).toBeTruthy();
    await waitFor(() => expect(vehicleListCalls).toBeGreaterThanOrEqual(2));

    // Uncertain 500 on deactivate shows uncertain banner and retry reuses the same operation_id
    await user.click(screen.getByRole("button", { name: es.catalog.actions.deactivate }));
    const confirm2 = await screen.findByRole("alertdialog");
    await user.click(
      within(confirm2).getByRole("button", {
        name: es.operations.vehicles.confirmToggleAction(true),
      }),
    );
    expect(await screen.findByText(es.patterns.form.uncertainTitle)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }));
    expect(await screen.findByText(es.operations.vehicles.updatedNotice("Van 04"))).toBeTruthy();
    expect(vehiclePatchOperationIds).toHaveLength(3);
    expect(vehiclePatchOperationIds[1]).toBe(vehiclePatchOperationIds[2]);
  });

  it("assigns own fleet and renders route review cleanly for a go-show service without reservation (null code and holder_name)", async () => {
    let goShowService: OperationUnregularizedService = {
      id: SERVICE_ID,
      mission_id: MISSION_ID,
      revision: 1,
      reservation_id: null,
      type: "transfer",
      route_id: null,
      branch_id: "puj-01",
      code: null,
      holder_name: null,
      adults: 2,
      children: 1,
      infants: 0,
      language: "es",
      phone: "+1 809 555 0144",
      flight: null,
      mode: "private",
      origin_name: "PUJ",
      destination_name: "Hotel Sol",
      scheduled_at: "2026-12-20T14:00:00-04:00",
      business_date: "2026-12-20",
      public_notes: null,
      internal_notes: "Pasajero en mostrador",
      planning_status: "unassigned",
      execution_status: "pending",
      route_changed: false,
      assignment: null,
      no_show: null,
      stops: [
        {
          id: "ffff1111-1111-4111-8111-111111111111",
          position: 1,
          stop_type: "pickup",
          place_name: "PUJ",
        },
        {
          id: "ffff2222-2222-4222-8222-222222222222",
          position: 2,
          stop_type: "dropoff",
          place_name: "Hotel Sol",
        },
      ],
      attention: ["unassigned", "unregularized"],
      as_of: "2026-12-20T12:00:00-04:00",
      kind: "arrival",
      lead_name: "Camila Go-Show",
      closed: false,
      closed_cause: null,
      origin: "go_show",
      unplanned: {
        declared: {
          lead_name: "Camila Go-Show",
          adults: 2,
          children: 1,
          infants: 0,
          origin_name: "PUJ",
          destination_name: "Hotel Sol",
          scheduled_at: "2026-12-20T14:00:00-04:00",
          mode: "private",
          flight: null,
          phone: "+1 809 555 0144",
          language: "es",
          internal_note: "Pasajero en mostrador",
        },
        declared_applies: false,
        differences: [],
        claimed_agency: null,
        authorization: { authorized_by: "Despacho", reason: "Presentación directa" },
        evidence: { available: false, kinds: [], note: null },
        regularization: { status: "pending", resolution: null, revision: 1 },
      },
    };
    const resources: OperationMissionResources = {
      mission_id: MISSION_ID,
      revision: 1,
      scheduled_at: goShowService.scheduled_at,
      passengers: 3,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_ELIGIBLE,
          name: "Ana Lista",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_ELIGIBLE,
          name: "Minibús 08",
          plate: "I000008",
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: 8,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    };

    const assignBodies: unknown[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      const url = new URL(req.url);
      if (url.pathname === `/api/apollo/v1/operations/services/${SERVICE_ID}`) {
        return jsonResponse({ data: goShowService });
      }
      if (url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/resources`) {
        return jsonResponse({ data: { ...resources, revision: goShowService.revision } });
      }
      if (url.pathname === "/api/apollo/v1/operations/suppliers") {
        return jsonResponse({ data: [] });
      }
      if (
        url.pathname === `/api/apollo/v1/operations/missions/${MISSION_ID}/assignment` &&
        req.method === "POST"
      ) {
        const body = JSON.parse(await req.clone().text());
        assignBodies.push(body);
        goShowService = {
          ...goShowService,
          revision: goShowService.revision + 1,
          planning_status: "assigned",
          route_changed: true,
          assignment: {
            kind: "own",
            driver_id: DRIVER_ELIGIBLE,
            vehicle_id: VEHICLE_ELIGIBLE,
            driver_name: "Ana Lista",
            vehicle_label: "Minibús 08",
          },
          attention: ["unregularized", "route_changed"],
        };
        return jsonResponse({ data: goShowService });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(dispatchMembership, `/app/operaciones/${SERVICE_ID}`);

    expect(
      await screen.findByRole("heading", {
        name: es.operations.detail.titleWithoutReservation,
      }),
    ).toBeTruthy();

    await user.click(await screen.findByRole("button", { name: es.operations.actions.assign }));
    const assignDialog = await screen.findByRole("alertdialog");
    expect(
      within(assignDialog).getByRole("heading", {
        name: es.operations.dialogs.assignTitle(es.operations.noReservation, false),
      }),
    ).toBeTruthy();
    expect(
      within(assignDialog).getAllByText(es.operations.noReservation).length,
    ).toBeGreaterThanOrEqual(2);
    expect(within(assignDialog).queryByText("null")).toBeNull();

    await user.click(await within(assignDialog).findByRole("radio", { name: /Ana Lista/ }));
    await user.click(within(assignDialog).getByRole("radio", { name: /Minibús 08/ }));
    await user.click(within(assignDialog).getByRole("button", { name: es.catalog.actions.save }));

    await waitFor(() => expect(assignBodies).toHaveLength(1));
    expect(assignBodies[0]).toMatchObject({
      expected_revision: 1,
      assignment: {
        kind: "own",
        driver_id: DRIVER_ELIGIBLE,
        vehicle_id: VEHICLE_ELIGIBLE,
      },
    });
    expect(await screen.findByText("Flota propia · Ana Lista · Minibús 08")).toBeTruthy();

    // Also verify Confirmar cambio de ruta dialog renders null code/holder_name cleanly
    const reviewBtns = await screen.findAllByRole("button", {
      name: es.operations.actions.reviewChange,
    });
    await user.click(reviewBtns[0]);
    const reviewDialog = await screen.findByRole("alertdialog");
    expect(
      within(reviewDialog).getByRole("heading", {
        name: es.operations.dialogs.reviewTitle(es.operations.noReservation),
      }),
    ).toBeTruthy();
    expect(
      within(reviewDialog).getAllByText(es.operations.noReservation).length,
    ).toBeGreaterThanOrEqual(2);
    expect(within(reviewDialog).queryByText("null")).toBeNull();
  });
});

describe("F29c privacidad del chofer", () => {
  it("formats omitted driver fields as Solo Despacho, distinguishes phone: null, and explains dispatch-only history changes", () => {
    const initialRedacted: OperationDriverChange = {
      operation_id: "op-priv-1",
      entity_id: DRIVER_1_ID,
      actor_user_id: 7,
      actor_name: "Ana Ruiz",
      before: null,
      after: {
        id: DRIVER_1_ID,
        name: "Carlos Vega",
        languages: ["es"],
        license_expires_on: "2027-06-01",
        active: true,
        unavailability: [
          {
            starts_at: "2026-12-22T08:00:00-04:00",
            ends_at: "2026-12-22T12:00:00-04:00",
          },
        ],
        revision: 1,
      },
      occurred_at: "2026-12-20T14:00:00Z",
    };
    const initialLines = formatDriverChangeSummary(initialRedacted);
    expect(
      initialLines.some(
        (line) =>
          line.includes(es.operations.drivers.fields.phone) &&
          line.includes(es.operations.fleet.dispatchOnlyValue),
      ),
    ).toBe(true);
    expect(
      initialLines.some((line) =>
        line.includes(`(${es.operations.fleet.unavailability.dispatchOnlyReason})`),
      ),
    ).toBe(true);
    expect(initialLines.some((line) => line.includes("Sin dato"))).toBe(false);

    const phoneOnlyRedacted: OperationDriverChange = {
      ...initialRedacted,
      operation_id: "op-priv-2",
      before: initialRedacted.after,
      after: { ...initialRedacted.after, revision: 2 },
      restricted_changes: ["phone"],
    };
    expect(formatDriverChangeSummary(phoneOnlyRedacted)).toEqual([
      es.operations.drivers.dispatchOnlyPhoneChanged,
    ]);

    const reasonOnlyRedacted: OperationDriverChange = {
      ...initialRedacted,
      operation_id: "op-priv-3",
      before: { ...initialRedacted.after, revision: 2 },
      after: { ...initialRedacted.after, revision: 3 },
      restricted_changes: ["unavailability_reason"],
    };
    expect(formatDriverChangeSummary(reasonOnlyRedacted)).toEqual([
      es.operations.drivers.dispatchOnlyReasonChanged,
    ]);

    const nullPhoneDispatch: OperationDriverChange = {
      ...initialRedacted,
      operation_id: "op-priv-4",
      after: { ...initialRedacted.after, phone: null, unavailability: [] },
    };
    const dispatchLines = formatDriverChangeSummary(nullPhoneDispatch);
    expect(
      dispatchLines.some(
        (line) =>
          line.includes(es.operations.drivers.fields.phone) &&
          line.includes(es.operations.fleet.historyFieldEmpty),
      ),
    ).toBe(true);
    expect(dispatchLines.some((line) => line.includes(es.operations.fleet.dispatchOnlyValue))).toBe(
      false,
    );
  });

  it("shows Solo Despacho for operations.view in driver list and history while keeping vehicle reasons visible and showing phone/null correctly for dispatch", async () => {
    const viewOnlyDriver: OperationDriver = {
      id: DRIVER_1_ID,
      name: "Carlos Vega",
      languages: ["es"],
      license_expires_on: "2027-06-01",
      active: true,
      unavailability: [
        {
          starts_at: "2026-12-22T08:00:00-04:00",
          ends_at: "2026-12-22T12:00:00-04:00",
        },
      ],
      revision: 3,
    };
    const viewOnlyHistory: OperationDriverChange[] = [
      {
        operation_id: "op-hist-3",
        entity_id: DRIVER_1_ID,
        actor_user_id: 7,
        actor_name: "Ana Ruiz",
        before: { ...viewOnlyDriver, revision: 2 },
        after: viewOnlyDriver,
        restricted_changes: ["unavailability_reason"],
        occurred_at: "2026-12-20T15:00:00Z",
      },
      {
        operation_id: "op-hist-2",
        entity_id: DRIVER_1_ID,
        actor_user_id: 7,
        actor_name: "Ana Ruiz",
        before: { ...viewOnlyDriver, revision: 1 },
        after: { ...viewOnlyDriver, revision: 2 },
        restricted_changes: ["phone"],
        occurred_at: "2026-12-20T14:30:00Z",
      },
      {
        operation_id: "op-hist-1",
        entity_id: DRIVER_1_ID,
        actor_user_id: 7,
        actor_name: "Ana Ruiz",
        before: null,
        after: { ...viewOnlyDriver, revision: 1 },
        occurred_at: "2026-12-20T14:00:00Z",
      },
    ];
    const vehicle: OperationVehicle = {
      id: VEHICLE_1_ID,
      name: "Bus 12",
      plate: "P-901",
      vehicle_type: "Bus",
      passenger_capacity: 12,
      luggage_capacity: 10,
      active: true,
      unavailability: [
        {
          starts_at: "2026-12-22T08:00:00-04:00",
          ends_at: "2026-12-22T12:00:00-04:00",
          reason: "Mantenimiento de frenos",
        },
      ],
      revision: 1,
    };

    let activeHeader: string | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      activeHeader = req.headers.get("X-Apollo-Membership");
      const url = new URL(req.url);
      if (url.pathname === "/api/apollo/v1/operations/drivers") {
        if (activeHeader === dispatchMembership.id) {
          return jsonResponse({
            data: [
              {
                ...viewOnlyDriver,
                phone: "809-555-0188",
                unavailability: [
                  {
                    starts_at: "2026-12-22T08:00:00-04:00",
                    ends_at: "2026-12-22T12:00:00-04:00",
                    reason: "Permiso médico",
                  },
                ],
              },
              {
                id: DRIVER_2_ID,
                name: "Pedro Sin Teléfono",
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
        return jsonResponse({ data: [viewOnlyDriver], page: 1, has_more: false });
      }
      if (url.pathname === `/api/apollo/v1/operations/drivers/${DRIVER_1_ID}/history`) {
        return jsonResponse({
          data:
            activeHeader === dispatchMembership.id
              ? [
                  {
                    operation_id: "op-disp-1",
                    entity_id: DRIVER_1_ID,
                    actor_user_id: 7,
                    actor_name: "Ana Ruiz",
                    before: null,
                    after: {
                      ...viewOnlyDriver,
                      phone: "809-555-0188",
                      unavailability: [
                        {
                          starts_at: "2026-12-22T08:00:00-04:00",
                          ends_at: "2026-12-22T12:00:00-04:00",
                          reason: "Permiso médico",
                        },
                      ],
                    },
                    occurred_at: "2026-12-20T14:00:00Z",
                  },
                ]
              : viewOnlyHistory,
          page: 1,
          has_more: false,
        });
      }
      if (url.pathname === "/api/apollo/v1/operations/vehicles") {
        return jsonResponse({ data: [vehicle], page: 1, has_more: false });
      }
      if (url.pathname === `/api/apollo/v1/operations/vehicles/${VEHICLE_1_ID}/history`) {
        return jsonResponse({
          data: [
            {
              operation_id: "op-veh-1",
              entity_id: VEHICLE_1_ID,
              actor_user_id: 7,
              actor_name: "Ana Ruiz",
              before: null,
              after: vehicle,
              occurred_at: "2026-12-20T14:00:00Z",
            },
          ],
          page: 1,
          has_more: false,
        });
      }
      return jsonResponse({ data: [], page: 1, has_more: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderFleetApp(viewOnlyMembership, "/app/operaciones/choferes");
    expect(await screen.findByText("Carlos Vega")).toBeTruthy();
    expect(screen.getByText(es.operations.drivers.dispatchOnlyPhoneValue)).toBeTruthy();
    expect(screen.queryByText("Sin teléfono")).toBeNull();
    expect(screen.queryByText("Permiso médico")).toBeNull();
    expect(screen.queryByText("809-555-0188")).toBeNull();

    await user.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(es.operations.drivers.dispatchOnlyReasonChanged)).toBeTruthy();
    expect(screen.getByText(es.operations.drivers.dispatchOnlyPhoneChanged)).toBeTruthy();
    expect(
      screen.getByText(
        `${es.operations.drivers.fields.phone}: ${es.operations.fleet.dispatchOnlyValue}`,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        new RegExp(`\\(${es.operations.fleet.unavailability.dispatchOnlyReason}\\)`),
      ),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Cerrar historial/ }));

    // Vehicles retain unavailability reason for operations.view
    await user.click(screen.getByRole("link", { name: es.operations.views.vehicles }));
    expect(await screen.findByText("Bus 12")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: es.catalog.actions.history }));
    expect(await screen.findByText(/Mantenimiento de frenos/)).toBeTruthy();

    cleanup();

    // Dispatch membership renders real phone, unavailability reason, and never Solo Despacho for phone: null
    renderFleetApp(dispatchMembership, "/app/operaciones/choferes");
    expect(await screen.findByText("809-555-0188")).toBeTruthy();
    expect(screen.getByText("Pedro Sin Teléfono")).toBeTruthy();
    expect(screen.queryByText(es.operations.fleet.dispatchOnlyValue)).toBeNull();
    const historyBtns = screen.getAllByRole("button", { name: es.catalog.actions.history });
    await user.click(historyBtns[0]);
    expect(await screen.findByText(/Permiso médico/)).toBeTruthy();
    expect(screen.queryByText(es.operations.fleet.dispatchOnlyValue)).toBeNull();
  });
});
