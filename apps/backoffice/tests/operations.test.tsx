// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Membership } from "../src/api/identity-response";
import type {
  OperationDayIndicators,
  OperationDayPage,
  OperationExcursionService,
  OperationMissionEvent,
  OperationService,
  OperationSupplier,
  OperationsApi,
  OperationTransferService,
  OperationUnregularizedService,
} from "../src/api/operations-api";
import type { AuthGateway } from "../src/app/auth-gateway";
import { visibleBusinessSections } from "../src/app/navigation";
import { OperationsPage } from "../src/app/pages/OperationsPage";
import { createBusinessRouter } from "../src/app/router";
import { UnsavedChangesProvider } from "../src/app/unsaved-changes";
import { todayInSantoDomingo } from "../src/features/catalog/catalog-format";
import { OperationDetailView } from "../src/features/operations/OperationDetailView";
import { OperationsListView } from "../src/features/operations/OperationsListView";
import {
  computeNoShowWaitMinutes,
  findPendingRouteChangeEvent,
  formatOperationAsOf,
  formatOperationChangedFields,
  formatOperationEventLines,
  formatOperationLanguage,
  formatOperationTime,
  validateNoShowDraft,
} from "../src/features/operations/operations-helpers";
import { es } from "../src/i18n/es";
import { ApiRequestError } from "../src/lib/server-errors";
import {
  createDefaultOperationsUrlSearch,
  type OperationsUrlSearch,
  parseOperationsUrlSearch,
  serializeOperationsUrlSearch,
} from "../src/lib/url-filters";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  cleanup();
});

const fullOpsMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000001",
  profile: "operations",
  label: "Despacho Completo",
  package_version: 1,
  revision: 3,
  additional_package: null,
  capabilities: ["operations.view", "operations.dispatch", "operations.transition"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const fullWithResViewMembership: Membership = {
  ...fullOpsMembership,
  id: "10000000-0000-4000-8000-000000000002",
  capabilities: [
    "operations.view",
    "operations.dispatch",
    "operations.transition",
    "reservations.view",
  ],
};

const viewOnlyMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000003",
  profile: "operations",
  label: "Consulta Operaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const dispatchOnlyMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000004",
  profile: "operations",
  label: "Solo Despacho",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view", "operations.dispatch"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const transitionOnlyMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000005",
  profile: "operations",
  label: "Solo Ejecución",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view", "operations.transition"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const reservationsOnlyMembership: Membership = {
  id: "10000000-0000-4000-8000-000000000006",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view", "reservations.write"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const SALES_MEM: Membership = {
  ...reservationsOnlyMembership,
  id: "10000000-0000-4000-8000-000000000007",
  profile: "sales",
  capabilities: ["sales.view"],
};

const FINANCE_MEM: Membership = {
  ...reservationsOnlyMembership,
  id: "10000000-0000-4000-8000-000000000008",
  profile: "finance",
  capabilities: ["finance.view"],
};

const SERVICE_1_ID = "aaaa1111-1111-4111-8111-111111111111";
const MISSION_1_ID = "bbbb1111-1111-4111-8111-111111111111";
const RES_1_ID = "cccc1111-1111-4111-8111-111111111111";
const ROUTE_1_ID = "dddd1111-1111-4111-8111-111111111111";
const SUPPLIER_ACTIVE_ID = "eeee1111-1111-4111-8111-111111111111";
const SUPPLIER_MISSING_ID = "eeee2222-2222-4222-8222-222222222222";

const activeSuppliers: readonly OperationSupplier[] = [
  { id: SUPPLIER_ACTIVE_ID, name: "Transporte Este" },
];

const rejectedUnplanned: OperationUnregularizedService["unplanned"] = {
  declared: {
    lead_name: "Pasajero sin reserva",
    adults: 2,
    children: 0,
    infants: 0,
    origin_name: "Aeropuerto",
    destination_name: "Hotel",
    scheduled_at: "2033-01-15T14:00:00-04:00",
    mode: "private",
    flight: null,
    phone: null,
    language: null,
    internal_note: null,
  },
  declared_applies: false,
  differences: [],
  claimed_agency: null,
  authorization: { authorized_by: "Despacho", reason: "Vuelo esperando" },
  evidence: { available: false, kinds: [], note: null },
  regularization: { status: "rejected", resolution: "Sin respaldo", revision: 2 },
};

const baseService: OperationTransferService = {
  id: SERVICE_1_ID,
  origin: "reservation",
  mission_id: MISSION_1_ID,
  revision: 1,
  reservation_id: RES_1_ID,
  type: "transfer",
  unplanned: null,
  route_id: ROUTE_1_ID,
  branch_id: "puj-01",
  code: "R-0101",
  kind: "arrival",
  lead_name: "Titular sintético",
  closed: false,
  closed_cause: null,
  holder_name: "Mateo Santana",
  adults: 2,
  children: 1,
  infants: 0,
  language: "es",
  phone: "+1 809 555 0101",
  flight: "AA 1042",
  mode: "private",
  origin_name: "Aeropuerto Punta Cana",
  destination_name: "Hotel Sol Bávaro",
  scheduled_at: "2026-12-21T03:45:00Z", // 2026-12-20 23:45 in America/Santo_Domingo (-04:00)
  business_date: todayInSantoDomingo(),
  public_notes: "Cartel en puerta 3",
  internal_notes: "Silla infantil confirmada",
  planning_status: "unassigned",
  execution_status: "pending",
  no_show: null,
  route_changed: false,
  assignment: null,
  stops: [
    {
      id: "ffff2222-2222-4222-8222-222222222222",
      position: 2,
      stop_type: "dropoff",
      place_name: "Hotel Sol Bávaro",
    },
    {
      id: "ffff1111-1111-4111-8111-111111111111",
      position: 1,
      stop_type: "pickup",
      place_name: "Aeropuerto Punta Cana",
    },
  ],
  attention: ["unassigned", "next_60"],
  as_of: "2026-12-20T18:05:00Z", // 14:05 RD
};

const sampleEvents: readonly OperationMissionEvent[] = [
  {
    operation_id: "op-evt-1",
    mission_id: MISSION_1_ID,
    event_type: "route_changed",
    actor_user_id: 9,
    actor_name: "Clara Gómez",
    reason: "Actualización desde reserva",
    changed_fields: ["scheduled_at", "passengers"],
    evidence: null,
    before: {
      closed: false,
      planning_status: "assigned",
      execution_status: "pending",
      route_changed: false,
      assignment: {
        kind: "supplier",
        supplier_id: SUPPLIER_ACTIVE_ID,
        supplier_name: "Transporte Este",
        driver_name: null,
        vehicle_label: null,
      },
      revision: 1,
    },
    after: {
      closed: false,
      planning_status: "assigned",
      execution_status: "pending",
      route_changed: true,
      assignment: {
        kind: "supplier",
        supplier_id: SUPPLIER_ACTIVE_ID,
        supplier_name: "Transporte Este",
        driver_name: null,
        vehicle_label: null,
      },
      revision: 2,
    },
    occurred_at: "2026-12-20T17:30:00Z",
  },
];

function createFakeAuthGateway(membership: Membership): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "csrf-ops",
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
    bootstrap: vi.fn(),
    selectMembership: vi.fn(),
    logout: vi.fn(),
    revalidateActiveMembership: vi.fn(),
    invalidate: vi.fn(),
    syncFromAccessWorkspace: vi.fn(),
    getLoginUrl: vi.fn(() => "/access"),
    navigateToLogin: vi.fn(),
    onCacheClear: vi.fn(() => () => {}),
  };
}

function OperationsRouterHarness({
  initialSearch,
  renderUi,
}: {
  initialSearch: OperationsUrlSearch;
  renderUi: (ctx: {
    search: OperationsUrlSearch;
    setSearch: (next: OperationsUrlSearch) => void;
  }) => ReactNode;
}) {
  const [search, setSearch] = useState<OperationsUrlSearch>(initialSearch);
  return <>{renderUi({ search, setSearch })}</>;
}

function renderWithOpsRouter(
  ui: (ctx: {
    search: OperationsUrlSearch;
    setSearch: (next: OperationsUrlSearch) => void;
  }) => ReactNode,
  initialEntry = "/app/operaciones",
  initialSearch = createDefaultOperationsUrlSearch(),
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  const rootRoute = createRootRouteWithContext<Record<string, never>>()({});
  const comp = () => <OperationsRouterHarness initialSearch={initialSearch} renderUi={ui} />;
  const routes = [
    createRoute({ getParentRoute: () => rootRoute, path: "/app/operaciones", component: comp }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/operaciones/$serviceId",
      component: comp,
    }),
    createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/reservaciones/$reservationId",
      component: () => <div>Reserva detalle destino</div>,
    }),
  ];
  const router = createRouter({
    routeTree: rootRoute.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });

  return {
    queryClient,
    router,
    ...render(
      <QueryClientProvider client={queryClient}>
        <UnsavedChangesProvider>
          <RouterProvider router={router} />
        </UnsavedChangesProvider>
      </QueryClientProvider>,
    ),
  };
}

const noIndicators: OperationDayIndicators = {
  next_60: 0,
  next_120: 0,
  unassigned: 0,
  route_changed: 0,
  resource_conflict: 0,
  overdue: 0,
  unregularized: 0,
  no_show: 0,
  unplanned: 0,
};
const quietDay = { indicators: noIndicators, assignees: [] };
const DRIVER_LUIS_ID = "55555555-5555-4555-8555-555555555555";
const DRIVER_PEDRO_ID = "77777777-7777-4777-8777-777777777777";
const VEHICLE_VAN04_ID = "66666666-6666-4666-8666-666666666666";

function buildMockOpsApi(overrides?: Partial<OperationsApi>): OperationsApi {
  return {
    listServices: vi.fn().mockResolvedValue({
      data: [baseService],
      page: 1,
      has_more: false,
      ...quietDay,
      as_of: baseService.as_of,
    }),
    getService: vi.fn().mockResolvedValue(baseService),
    getServiceEvents: vi.fn().mockResolvedValue({
      data: sampleEvents,
      page: 1,
      has_more: false,
    }),
    listSuppliers: vi.fn().mockResolvedValue(activeSuppliers),
    assignMission: vi.fn().mockResolvedValue({
      ...baseService,
      revision: 2,
      planning_status: "assigned",
      attention: ["next_60"],
      assignment: { kind: "own", driver_name: "Carlos Vega", vehicle_label: "Bus 12" },
    }),
    transitionMission: vi.fn().mockResolvedValue({
      ...baseService,
      revision: 2,
      planning_status: "assigned",
      execution_status: "in_progress",
      attention: [],
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
    }),
    reviewRoute: vi.fn().mockResolvedValue({
      ...baseService,
      revision: 3,
      planning_status: "assigned",
      route_changed: false,
      attention: [],
    }),
    recordNoShow: vi.fn().mockResolvedValue({
      ...baseService,
      revision: 3,
      planning_status: "assigned",
      execution_status: "no_show",
      no_show: {
        arrived_at: "2026-12-21T03:40:00-04:00",
        wait_ended_at: "2026-12-21T04:00:00-04:00",
        wait_minutes: 20,
        contact_attempts: [
          {
            channel: "phone",
            attempted_at: "2026-12-21T03:50:00-04:00",
            result: "no_answer",
          },
        ],
        reason: "Pasajero no se presentó",
        recorded_at: "2026-12-21T04:01:00-04:00",
      },
      attention: [],
    }),
    listUnplannedServices: vi.fn(),
    registerUnplannedService: vi.fn(),
    regularizeUnplannedService: vi.fn(),
    getRegularizationEvents: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    getMissionResources: vi.fn().mockResolvedValue({
      mission_id: MISSION_1_ID,
      revision: 1,
      scheduled_at: baseService.scheduled_at,
      passengers: 3,
      overlap_minutes: 60,
      drivers: [
        {
          id: DRIVER_LUIS_ID,
          name: "Luis Soto",
          languages: ["es"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
        {
          id: DRIVER_PEDRO_ID,
          name: "Pedro Martínez",
          languages: ["es", "en"],
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
      vehicles: [
        {
          id: VEHICLE_VAN04_ID,
          name: "Van 04",
          plate: "I123456",
          vehicle_type: "Minibús",
          passenger_capacity: 12,
          luggage_capacity: 10,
          eligibility: "eligible",
          reasons: [],
          warnings: [],
        },
      ],
    }),
    listDrivers: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    getDriver: vi.fn(),
    createDriver: vi.fn(),
    reviseDriver: vi.fn(),
    getDriverHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    listVehicles: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    getVehicle: vi.fn(),
    createVehicle: vi.fn(),
    reviseVehicle: vi.fn(),
    getVehicleHistory: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
    ...overrides,
  };
}

describe("Operations daily board and detail UI (#17)", () => {
  it("enforces permissions per capability with zero requests when unauthorized", async () => {
    for (const mem of [reservationsOnlyMembership, SALES_MEM, FINANCE_MEM]) {
      expect(visibleBusinessSections(mem).some((s) => s.id === "operations")).toBe(false);
    }

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const { unmount } = renderWithOpsRouter(
        ({ search, setSearch }) => (
          <OperationsPage
            authGateway={createFakeAuthGateway(reservationsOnlyMembership)}
            view={{ kind: "list", search, onNavigateSearch: setSearch }}
          />
        ),
        "/app/operaciones",
      );
      expect(await screen.findByText(es.operations.accessDeniedTitle)).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
      unmount();

      renderWithOpsRouter(
        () => (
          <OperationsPage
            authGateway={createFakeAuthGateway(SALES_MEM)}
            view={{ kind: "detail", serviceId: SERVICE_1_ID }}
          />
        ),
        `/app/operaciones/${SERVICE_1_ID}`,
      );
      expect(await screen.findByText(es.operations.accessDeniedTitle)).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("hides dispatch/transition/reservation buttons strictly by capability and omits pricing/email", async () => {
    const viewOnlyApi = buildMockOpsApi();
    const { unmount } = renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={viewOnlyApi}
          membership={viewOnlyMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "/app/operaciones",
    );

    expect(await screen.findByText("Mateo Santana")).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.actions.assign })).toBeNull();
    expect(screen.queryByRole("button", { name: es.operations.actions.start })).toBeNull();
    expect(screen.queryByRole("link", { name: es.operations.actions.viewReservation })).toBeNull();
    expect(viewOnlyApi.listSuppliers).not.toHaveBeenCalled();
    // Never leaks notes text in list (only badge), phone/language, pricing/agency/email
    expect(screen.getByText(es.operations.notesBadge)).toBeTruthy();
    expect(screen.queryByText("Silla infantil confirmada")).toBeNull();
    expect(screen.queryByText(/\bUSD\b|Tarifa|Agencia|@/)).toBeNull();
    unmount();

    // dispatch-only vs transition-only in detail
    const detailNoResApi = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue({
        ...baseService,
        planning_status: "assigned",
        assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      }),
    });
    const detailView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={detailNoResApi}
          membership={dispatchOnlyMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    expect(
      await screen.findByRole("button", { name: es.operations.actions.changeAssignment }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: es.operations.actions.unassign })).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.actions.start })).toBeNull();
    expect(screen.queryByRole("link", { name: es.operations.actions.viewReservation })).toBeNull();
    detailView.unmount();

    // transition-only + reservations.view -> transition actions without dispatch or suppliers query
    const transitionApi = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue({
        ...baseService,
        planning_status: "assigned",
        execution_status: "in_progress",
        assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      }),
    });
    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={transitionApi}
          membership={{
            ...transitionOnlyMembership,
            capabilities: [...transitionOnlyMembership.capabilities, "reservations.view"],
          }}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    expect(
      await screen.findByRole("button", { name: es.operations.actions.complete }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: es.operations.actions.returnToPending }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.actions.assign })).toBeNull();
    expect(screen.getByRole("link", { name: es.operations.actions.viewReservation })).toBeTruthy();
    expect(transitionApi.listSuppliers).not.toHaveBeenCalled();
  });

  it.each([
    { execution: "pending", planning: "unassigned", routeChanged: false },
    { execution: "pending", planning: "assigned", routeChanged: false },
    { execution: "pending", planning: "assigned", routeChanged: true },
    { execution: "in_progress", planning: "assigned", routeChanged: false },
    { execution: "completed", planning: "assigned", routeChanged: false },
  ] as const)(
    "hides actions for a retired $execution/$planning service (route changed: $routeChanged)",
    async ({ execution, planning, routeChanged }) => {
      const service: OperationService = {
        ...baseService,
        closed: true,
        execution_status: execution,
        planning_status: planning,
        route_changed: routeChanged,
        assignment:
          planning === "assigned"
            ? { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" }
            : null,
      };
      const api = buildMockOpsApi({
        listServices: vi.fn().mockResolvedValue({
          data: [service],
          page: 1,
          has_more: false,
          ...quietDay,
          as_of: service.as_of,
        }),
        getService: vi.fn().mockResolvedValue(service),
      });
      const board = renderWithOpsRouter(
        ({ search, setSearch }) => (
          <OperationsListView
            operationsApi={api}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            search={search}
            onSearchChange={setSearch}
          />
        ),
        "/app/operaciones",
      );
      const row = within(await screen.findByRole("row", { name: /R-0101/ }));
      expect(row.getByText("Retirado")).toBeTruthy();
      expect(row.getByRole("link", { name: es.operations.actions.detail })).toBeTruthy();
      expect(row.queryAllByRole("button")).toHaveLength(0);
      board.unmount();

      renderWithOpsRouter(
        () => (
          <OperationDetailView
            operationsApi={api}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            serviceId={SERVICE_1_ID}
          />
        ),
        `/app/operaciones/${SERVICE_1_ID}`,
      );
      expect(await screen.findByText("Retirado")).toBeTruthy();
      expect(await screen.findByText("Actualización desde reserva")).toBeTruthy();
      const actions = es.operations.actions;
      for (const name of [
        actions.assign,
        actions.changeAssignment,
        actions.unassign,
        actions.reviewChange,
        actions.start,
        actions.complete,
        actions.returnToPending,
        actions.reopen,
      ]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
    },
  );

  it("handles URL filters without personal data and formats Santo Domingo midnight crossings consistently", async () => {
    const parsed = parseOperationsUrlSearch(
      "?date=2026-12-20&planning_status=assigned&execution_status=in_progress&mode=shared&page=2&holder=leak&phone=809",
    );
    expect(parsed).toEqual({
      date: "2026-12-20",
      type: "all",
      planning_status: "assigned",
      execution_status: "in_progress",
      mode: "shared",
      indicator: "all",
      sort: "time",
      assignee: "all",
      closed: false,
      page: 2,
    });
    const serialized = serializeOperationsUrlSearch(parsed);
    expect(JSON.stringify(serialized)).not.toContain("leak");
    expect(JSON.stringify(serialized)).not.toContain("809");

    // 2026-12-21T03:45:00Z is 2026-12-20 23:45 in America/Santo_Domingo (-04:00) regardless of local tz
    expect(formatOperationTime("2026-12-21T03:45:00Z")).toBe("23:45");
    expect(formatOperationAsOf("2026-12-21T03:55:00Z")).toBe("Actualizado a las 23:55");
    expect(formatOperationChangedFields(["scheduled_at", "passengers"])).toBe(
      "Cambió la hora y los pasajeros",
    );
    expect(formatOperationChangedFields(["flight"])).toBe("Cambió el vuelo");
    expect(formatOperationEventLines(sampleEvents[0])).toContain("Cambió la hora y los pasajeros");
    for (const [event_type, label] of [
      ["reservation_suspended", "Retirado: se suspendió la reservación"],
      ["reservation_cancelled", "Retirado: se canceló la reservación"],
      ["reservation_reactivated", "Vuelve a la planificación: se reactivó la reservación"],
    ] as const) {
      expect(formatOperationEventLines({ ...sampleEvents[0], event_type })).toEqual([label]);
    }

    const api = buildMockOpsApi();
    const onNavigate = vi.fn();
    renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={api}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={(next) => {
            onNavigate(next);
            setSearch(next);
          }}
        />
      ),
      "/app/operaciones",
      {
        date: "2026-12-20",
        type: "all",
        planning_status: "all",
        execution_status: "all",
        mode: "all",
        indicator: "all",
        sort: "time",
        assignee: "all",
        closed: false,
        page: 1,
      },
    );

    expect(await screen.findByText("23:45")).toBeTruthy();
    expect(screen.getByText("Actualizado a las 14:05")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: es.operations.filters.nextDay }));
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ date: "2026-12-21" })),
    );
    await userEvent.selectOptions(
      screen.getByLabelText(es.operations.filters.executionStatus),
      "in_progress",
    );
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(
        expect.objectContaining({ execution_status: "in_progress", page: 1 }),
      ),
    );
    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.mode), "shared");
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ mode: "shared", page: 1 })),
    );
  });

  it("renders attention indicators verbatim without repeating Sin asignar/Cambió la reservación, hides En N min when overdue, and limits row to Detalle + 1 action", async () => {
    const first: OperationService = {
      ...baseService,
      id: "aaaa1111-1111-4111-8111-000000000001",
      code: "R-FIRST",
      scheduled_at: "2026-12-20T09:00:00-04:00",
      attention: ["unassigned", "route_changed", "next_60", "next_120"],
      route_changed: true,
    };
    const second: OperationService = {
      ...baseService,
      id: "aaaa1111-1111-4111-8111-000000000002",
      code: "R-SECOND",
      scheduled_at: "2026-12-20T10:00:00-04:00",
      planning_status: "assigned",
      execution_status: "pending",
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      attention: ["overdue", "next_60", "next_120"],
    };
    const third: OperationService = {
      ...baseService,
      id: "aaaa1111-1111-4111-8111-000000000003",
      code: "R-THIRD",
      scheduled_at: "2026-12-20T11:00:00-04:00",
      planning_status: "assigned",
      execution_status: "in_progress",
      assignment: { kind: "own", driver_name: "Ana Díaz", vehicle_label: "Van 08" },
      attention: [],
    };
    const api = buildMockOpsApi({
      listServices: vi.fn().mockResolvedValue({
        data: [first, second, third],
        page: 1,
        has_more: true,
        ...quietDay,
        as_of: baseService.as_of,
      }),
    });

    renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={api}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "/app/operaciones",
    );

    expect(await screen.findByText("R-FIRST")).toBeTruthy();
    expect(
      screen.getByRole("columnheader", { name: es.operations.columns.assignmentOrSupplier }),
    ).toBeTruthy();
    const rows = screen.getAllByRole("row");
    // Row 1: R-FIRST -> route_changed takes priority over Assign; Sin asignar appears ONCE, Asignación shows —, Estado shows ONLY Pendiente
    expect(rows[1]?.textContent).toContain("R-FIRST");
    expect(within(rows[1] as HTMLElement).getAllByText("Sin asignar")).toHaveLength(1);
    expect(within(rows[1] as HTMLElement).getByText("—")).toBeTruthy();
    expect(within(rows[1] as HTMLElement).getAllByText("Cambió la reservación")).toHaveLength(1);
    expect(within(rows[1] as HTMLElement).getByText("Pendiente")).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).getByRole("button", {
        name: es.operations.actions.reviewChange,
      }),
    ).toBeTruthy();
    expect(
      within(rows[1] as HTMLElement).queryByRole("button", { name: es.operations.actions.assign }),
    ).toBeNull();
    expect(
      within(rows[1] as HTMLElement).queryByRole("button", { name: es.operations.actions.start }),
    ).toBeNull();

    // Row 2: R-SECOND -> overdue hides En 60 min / Entre 60 y 120 min on this row; only Iniciar + Detalle
    expect(rows[2]?.textContent).toContain("R-SECOND");
    expect(within(rows[2] as HTMLElement).getByText("Atrasado")).toBeTruthy();
    expect(within(rows[2] as HTMLElement).queryByText("En 60 min")).toBeNull();
    expect(within(rows[2] as HTMLElement).queryByText("Entre 60 y 120 min")).toBeNull();
    expect(
      within(rows[2] as HTMLElement).getByRole("button", { name: es.operations.actions.start }),
    ).toBeTruthy();
    expect(
      within(rows[2] as HTMLElement).queryByRole("button", {
        name: es.operations.actions.unassign,
      }),
    ).toBeNull();

    // Row 3: R-THIRD (in_progress) -> only Completar + Detalle, no Volver a pendiente
    expect(
      within(rows[3] as HTMLElement).getByRole("button", { name: es.operations.actions.complete }),
    ).toBeTruthy();
    expect(
      within(rows[3] as HTMLElement).queryByRole("button", {
        name: es.operations.actions.returnToPending,
      }),
    ).toBeNull();

    expect(
      (screen.getByRole("button", { name: es.patterns.table.nextPage }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it("assigns own fleet & supplier (unavailable fallback + 422), requires reason in progress, blocks completed, unassigns in pending", async () => {
    const unavailableService: OperationService = {
      ...baseService,
      revision: 4,
      planning_status: "assigned",
      execution_status: "in_progress",
      assignment: {
        kind: "supplier",
        supplier_id: SUPPLIER_MISSING_ID,
        supplier_name: "Proveedor Inactivo S.A.",
        driver_name: null,
        vehicle_label: null,
      },
      attention: [],
    };
    const assignMock = vi
      .fn<OperationsApi["assignMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(422, "validation_failed", "Invalid supplier"))
      .mockResolvedValueOnce({ ...unavailableService, revision: 5 });

    const api = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(unavailableService),
      assignMission: assignMock,
    });

    const view1 = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={api}
          membership={fullWithResViewMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );

    expect(
      await screen.findByText(es.operations.detail.title(unavailableService.code)),
    ).toBeTruthy();
    // Detail checks: stops in order 1 then 2, internal notes, phone, language, reservation link
    const stopsList = screen.getAllByRole("listitem");
    expect(stopsList[0]?.textContent).toContain("Parada 1 · Recogida");
    expect(stopsList[1]?.textContent).toContain("Parada 2 · Entrega");
    expect(screen.getByText("Silla infantil confirmada")).toBeTruthy();
    expect(screen.getByText("+1 809 555 0101")).toBeTruthy();
    expect(screen.getByText(formatOperationLanguage("es"))).toBeTruthy();
    expect(formatOperationLanguage("en")).toBe("inglés");
    expect(await screen.findByText("Cambió la hora y los pasajeros")).toBeTruthy();
    expect(screen.getByText("Actualización desde reserva")).toBeTruthy();

    await userEvent.click(
      screen.getByRole("button", { name: es.operations.actions.changeAssignment }),
    );
    // Point 2: Assign dialog includes service summary (code, RD time, route, passengers, mode, flight)
    const assignDialog = await screen.findByRole("alertdialog");
    expect(within(assignDialog).getByText("20 dic de 2026 · 23:45")).toBeTruthy();
    expect(within(assignDialog).getByText("3 pax (2 ad, 1 ni)")).toBeTruthy();
    expect(within(assignDialog).getByText("AA 1042")).toBeTruthy();
    expect(await screen.findByText("Proveedor Inactivo S.A. (no disponible)")).toBeTruthy();
    expect(screen.getByText(es.operations.dialogs.supplierUnavailableHint)).toBeTruthy();

    // Missing reason when in_progress -> client validation blocks submit
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.operations.validation.reasonRequired)).toBeTruthy();
    expect(assignMock).not.toHaveBeenCalled();

    // Fill reason -> submit with unavailable supplier -> 422 mapped next to supplier field
    await userEvent.type(
      screen.getByLabelText(new RegExp(es.operations.dialogs.reasonLabel)),
      "Cambio operativo en curso",
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    expect(await screen.findByText(es.operations.validation.supplierUnavailable422)).toBeTruthy();

    // Choose valid active supplier -> succeeds with expected_revision: 4 & reason
    await userEvent.selectOptions(
      screen.getByLabelText(/Proveedor de transporte \*/),
      SUPPLIER_ACTIVE_ID,
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(assignMock).toHaveBeenCalledTimes(2));
    expect(assignMock.mock.calls[1]?.[3]).toMatchObject({
      expected_revision: 4,
      assignment: {
        kind: "supplier",
        supplier_id: SUPPLIER_ACTIVE_ID,
        driver_name: null,
        vehicle_label: null,
      },
      reason: "Cambio operativo en curso",
    });
    view1.unmount();

    // Own fleet assign & unassign in pending; completed omits assign button
    const pendingAssigned: OperationService = {
      ...baseService,
      revision: 2,
      planning_status: "assigned",
      execution_status: "pending",
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      attention: [],
    };
    const assignPendingMock = vi.fn().mockResolvedValue(baseService);
    const pendingApi = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(pendingAssigned),
      assignMission: assignPendingMock,
    });
    const view2 = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={pendingApi}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.unassign }),
    );
    await screen.findByText(es.operations.dialogs.unassignDescription);
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: es.operations.actions.unassign,
      }),
    );
    await waitFor(() => expect(assignPendingMock).toHaveBeenCalledTimes(1));
    expect(assignPendingMock.mock.calls[0]?.[3]).toMatchObject({
      expected_revision: 2,
      assignment: null,
    });
    view2.unmount();

    const completedService: OperationService = {
      ...pendingAssigned,
      execution_status: "completed",
    };
    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(completedService),
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    expect(await screen.findByRole("button", { name: es.operations.actions.reopen })).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.actions.assign })).toBeNull();
    expect(
      screen.queryByRole("button", { name: es.operations.actions.changeAssignment }),
    ).toBeNull();
  });

  it("handles route_changed blocking Start, route review options, complete, and both corrections with required reason", async () => {
    const routeChangedService: OperationService = {
      ...baseService,
      revision: 3,
      planning_status: "assigned",
      execution_status: "pending",
      route_changed: true,
      assignment: {
        kind: "supplier",
        supplier_id: SUPPLIER_ACTIVE_ID,
        supplier_name: "Transporte Este",
        driver_name: null,
        vehicle_label: null,
      },
      attention: ["route_changed"],
    };
    const reviewMock = vi.fn().mockResolvedValue({
      ...routeChangedService,
      revision: 4,
      route_changed: false,
      attention: [],
    });
    const transitionMock = vi.fn().mockResolvedValue({
      ...routeChangedService,
      revision: 5,
      route_changed: false,
      execution_status: "completed",
    });

    const api = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(routeChangedService),
      reviewRoute: reviewMock,
      transitionMission: transitionMock,
    });

    const view1 = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={api}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );

    const startBtn = await screen.findByRole("button", { name: es.operations.actions.start });
    expect((startBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(es.operations.startBlockedRouteChanged)).toBeTruthy();

    await userEvent.click(
      screen.getAllByRole("button", { name: es.operations.actions.reviewChange })[0] as HTMLElement,
    );
    expect(
      await screen.findByRole("button", { name: es.operations.actions.changeAssignment }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: es.operations.actions.keepAssignment }),
    );
    await waitFor(() => expect(reviewMock).toHaveBeenCalledTimes(1));
    expect(reviewMock.mock.calls[0]?.[3]).toMatchObject({ expected_revision: 3 });
    view1.unmount();

    // Complete & Volver a pendiente (from in_progress)
    const inProgressService: OperationService = {
      ...routeChangedService,
      revision: 4,
      route_changed: false,
      execution_status: "in_progress",
      attention: [],
    };
    const api2 = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(inProgressService),
      transitionMission: transitionMock,
    });
    const view2 = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={api2}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.returnToPending }),
    );
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: es.operations.actions.returnToPending,
      }),
    );
    expect(await screen.findByText(es.operations.validation.reasonRequired)).toBeTruthy();
    await userEvent.type(
      screen.getByLabelText(new RegExp(es.operations.dialogs.reasonLabel)),
      "Vuelo retrasado 2 horas",
    );
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: es.operations.actions.returnToPending,
      }),
    );
    await waitFor(() => expect(transitionMock).toHaveBeenCalledTimes(1));
    expect(transitionMock.mock.calls[0]?.[3]).toMatchObject({
      expected_revision: 4,
      target_status: "pending",
      reason: "Vuelo retrasado 2 horas",
    });
    view2.unmount();

    // Reopen from completed with required reason
    const completedService: OperationService = {
      ...inProgressService,
      revision: 6,
      execution_status: "completed",
    };
    const reopenApi = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(completedService),
      transitionMission: transitionMock,
    });
    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={reopenApi}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.reopen }),
    );
    await userEvent.type(
      screen.getByLabelText(new RegExp(es.operations.dialogs.reasonLabel)),
      "Pasajero extravió equipaje y vuelve unidad",
    );
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: es.operations.actions.reopen,
      }),
    );
    await waitFor(() => expect(transitionMock).toHaveBeenCalledTimes(2));
    expect(transitionMock.mock.calls[1]?.[3]).toMatchObject({
      expected_revision: 6,
      target_status: "in_progress",
      reason: "Pasajero extravió equipaje y vuelve unidad",
    });
  });

  it("handles 409 conflict (reloads state, keeps draft), 409 invalid_transition, 404 branch loss, uncertain single-button retry & double-click lock", async () => {
    const assignable: OperationService = {
      ...baseService,
      revision: 1,
      planning_status: "assigned",
      execution_status: "pending",
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      attention: [],
    };
    const serverChanged: OperationService = {
      ...assignable,
      revision: 2,
      scheduled_at: "2026-12-21T04:15:00Z", // 00:15 RD next day
      adults: 4,
      children: 0,
      flight: "JB 205",
      assignment: {
        kind: "supplier",
        supplier_id: SUPPLIER_ACTIVE_ID,
        supplier_name: "Transporte Este",
        driver_name: null,
        vehicle_label: null,
      },
    };
    const getServiceConflict = vi
      .fn<OperationsApi["getService"]>()
      .mockResolvedValueOnce(assignable) // initial detail load
      .mockResolvedValueOnce(assignable) // dialog freshQuery on open
      .mockResolvedValue(serverChanged); // reloaded after 409 conflict + detail refetch

    const assignConflictMock = vi
      .fn<OperationsApi["assignMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(409, "conflict", "Conflicto"))
      .mockResolvedValueOnce({ ...serverChanged, revision: 3 });

    const conflictView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: getServiceConflict,
            assignMission: assignConflictMock,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.changeAssignment }),
    );
    await userEvent.click(await screen.findByRole("radio", { name: /Pedro Martínez/ }));
    await userEvent.click(screen.getByRole("radio", { name: /Van 04/ }));
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));

    // Conflict banner shows only changed server rows titled "Lo que veías al abrir" while keeping "Pedro Martínez" selected
    expect(await screen.findByText(es.operations.dialogs.conflictTitle)).toBeTruthy();
    const conflictDialog = screen.getByRole("alertdialog");
    expect(await within(conflictDialog).findByText("Transporte Este")).toBeTruthy();
    expect(
      within(conflictDialog).getByRole("columnheader", {
        name: es.operations.dialogs.conflictInitialColumn,
      }),
    ).toBeTruthy();
    expect(
      within(conflictDialog).queryByRole("columnheader", {
        name: es.patterns.conflict.draftColumn,
      }),
    ).toBeNull();
    expect(
      within(conflictDialog).getByRole("rowheader", {
        name: es.operations.detail.scheduledAtLabel,
      }),
    ).toBeTruthy();
    expect(
      within(conflictDialog).getByRole("rowheader", { name: es.operations.columns.passengers }),
    ).toBeTruthy();
    expect(
      within(conflictDialog).getByRole("rowheader", { name: es.operations.columns.flight }),
    ).toBeTruthy();
    expect(
      within(conflictDialog).getByRole("rowheader", { name: es.operations.columns.assignment }),
    ).toBeTruthy();
    expect(within(conflictDialog).getByText("Flota propia · Luis Soto · Van 04")).toBeTruthy();
    expect(
      within(conflictDialog).queryByRole("rowheader", { name: es.operations.columns.route }),
    ).toBeNull();
    expect(
      within(conflictDialog).queryByRole("rowheader", { name: es.operations.columns.mode }),
    ).toBeNull();
    expect(
      within(conflictDialog).queryByRole("rowheader", { name: es.operations.detail.planningLabel }),
    ).toBeNull();
    expect(
      within(conflictDialog).queryByRole("rowheader", {
        name: es.operations.detail.executionLabel,
      }),
    ).toBeNull();
    expect(
      within(conflictDialog).queryByRole("rowheader", { name: es.operations.routeChangedBadge }),
    ).toBeNull();
    expect(within(conflictDialog).getByText("21 dic de 2026 · 00:15")).toBeTruthy();
    expect(within(conflictDialog).getByText("4 pax (4 ad)")).toBeTruthy();
    expect(within(conflictDialog).getByText("JB 205")).toBeTruthy();
    expect(
      (screen.getByRole("radio", { name: /Pedro Martínez/ }) as HTMLInputElement).checked,
    ).toBe(true);

    await userEvent.click(
      screen.getByRole("button", { name: es.operations.dialogs.applyLatestRevision }),
    );
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.save }));
    await waitFor(() => expect(assignConflictMock).toHaveBeenCalledTimes(2));
    expect(assignConflictMock.mock.calls[1]?.[3]).toMatchObject({
      expected_revision: 2,
      assignment: { kind: "own", driver_id: DRIVER_PEDRO_ID, vehicle_id: VEHICLE_VAN04_ID },
    });
    conflictView.unmount();

    // 409 invalid_transition & 404 branch error in action dialog
    const invalidTransMock = vi
      .fn<OperationsApi["transitionMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(409, "invalid_transition", "No permitido"));
    const invalidView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi
              .fn()
              .mockResolvedValueOnce({ ...assignable, execution_status: "in_progress" })
              .mockResolvedValueOnce({ ...assignable, execution_status: "in_progress" })
              .mockResolvedValueOnce({ ...assignable, execution_status: "completed" }),
            transitionMission: invalidTransMock,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.complete }),
    );
    await userEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: es.operations.actions.complete,
      }),
    );
    expect(
      await screen.findByText(new RegExp(es.operations.dialogs.invalidTransitionTitle)),
    ).toBeTruthy();
    invalidView.unmount();

    // Single-button Start: double click guard + 500 uncertain retry with exact same operation_id
    let resolveStartPost!: (value: OperationService) => void;
    const startPostPromise = new Promise<OperationService>((res) => {
      resolveStartPost = res;
    });
    const getStartServiceMock = vi.fn().mockResolvedValue(assignable);
    const startPostMock = vi
      .fn<OperationsApi["transitionMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(500, "unavailable", "Corte de red"))
      .mockImplementationOnce(() => startPostPromise);

    renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={buildMockOpsApi({
            listServices: vi.fn().mockResolvedValue({
              data: [assignable],
              page: 1,
              has_more: false,
              ...quietDay,
              as_of: baseService.as_of,
            }),
            getService: getStartServiceMock,
            transitionMission: startPostMock,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "/app/operaciones",
    );

    const rowStartBtn = await screen.findByRole("button", { name: es.operations.actions.start });
    await userEvent.click(rowStartBtn);
    expect(await screen.findByText(es.operations.startUncertainTitle("R-0101"))).toBeTruthy();
    const firstOpId = startPostMock.mock.calls[0]?.[3].operation_id;
    expect(firstOpId).toBeTruthy();

    const retryBtn = screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal });
    // Double click retry button -> only ONE additional POST sent, exact same operation_id
    await userEvent.dblClick(retryBtn);
    await waitFor(() => expect(startPostMock).toHaveBeenCalledTimes(2));
    expect(startPostMock.mock.calls[1]?.[3].operation_id).toBe(firstOpId);
    expect(getStartServiceMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStartPost({ ...assignable, revision: 2, execution_status: "in_progress" });
    });
    await waitFor(() =>
      expect(screen.queryByText(es.operations.startUncertainTitle("R-0101"))).toBeNull(),
    );
  });

  it("auto-refreshes every 60s, refreshes on visibility return after >60s, keeps auto-refresh after midnight with 'Ver hoy' prompt, and preserves open dialog draft when refetch fails", async () => {
    const listMock = vi
      .fn<OperationsApi["listServices"]>()
      .mockResolvedValueOnce({
        data: [baseService],
        page: 1,
        has_more: false,
        ...quietDay,
        as_of: "2026-12-20T18:05:00Z",
      })
      .mockRejectedValueOnce(new ApiRequestError(503, "unavailable", "Temporal"))
      .mockResolvedValue({
        data: [baseService],
        page: 1,
        has_more: false,
        ...quietDay,
        as_of: "2026-12-20T18:06:00Z",
      });

    const getDialogServiceMock = vi
      .fn<OperationsApi["getService"]>()
      .mockResolvedValueOnce(baseService)
      .mockRejectedValueOnce(new ApiRequestError(500, "unavailable", "Error al reconectar"));

    const api = buildMockOpsApi({
      listServices: listMock,
      getService: getDialogServiceMock,
    });
    const origVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    let hidden = false;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => (hidden ? "hidden" : "visible"),
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-20T18:05:00Z"));
    try {
      const { queryClient } = renderWithOpsRouter(
        ({ search, setSearch }) => (
          <OperationsListView
            operationsApi={api}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            search={search}
            onSearchChange={setSearch}
          />
        ),
        "/app/operaciones",
        {
          date: "2026-12-20",
          type: "all",
          planning_status: "all",
          execution_status: "all",
          mode: "all",
          indicator: "all",
          sort: "time",
          assignee: "all",
          closed: false,
          page: 1,
        },
      );

      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(1));
      expect(screen.getByText("Mateo Santana")).toBeTruthy();

      // 60s passes on today & visible -> triggers refetch #2 which fails -> keeps table rows & shows stale warning
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));
      expect(await screen.findByText(es.operations.refresh.staleTitle)).toBeTruthy();
      expect(screen.getByText("Mateo Santana")).toBeTruthy();

      // Tab hidden -> 120s passes without firing any refetch while hidden
      hidden = true;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
        vi.advanceTimersByTime(120_000);
      });
      expect(listMock).toHaveBeenCalledTimes(2);

      // Visible again with data >60s old -> triggers immediate refetch #3 cleanly
      hidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(3));
      expect(await screen.findByText("Actualizado a las 14:06")).toBeTruthy();

      // Point 1: open Assign dialog, select a driver, fail background freshQuery refetch -> dialog keeps selection and stays mounted!
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(screen.getByRole("button", { name: es.operations.actions.assign }));
      const driverRadio = await screen.findByRole<HTMLInputElement>("radio", {
        name: /Luis Soto/,
      });
      await user.click(driverRadio);

      await act(async () => {
        await queryClient.refetchQueries({
          predicate: (q) => q.queryKey.includes("operations-action-fresh"),
        });
      });
      expect(screen.queryByText(es.operations.dialogs.freshError)).toBeNull();
      expect(screen.getByRole<HTMLInputElement>("radio", { name: /Luis Soto/ }).checked).toBe(true);

      await act(async () => {
        vi.advanceTimersByTime(120_000);
      });
      expect(listMock).toHaveBeenCalledTimes(3);

      // Close dialog, advance across Santo Domingo midnight (2026-12-20 23:59 -> 2026-12-21 00:00)
      await user.click(screen.getByRole("button", { name: es.patterns.dialog.defaultCancel }));
      vi.setSystemTime(new Date("2026-12-21T03:59:30Z")); // 2026-12-20 23:59:30 RD
      await act(async () => {
        vi.advanceTimersByTime(60_000); // crosses midnight to 2026-12-21 00:00:30 RD
      });
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(4));
      expect(
        await screen.findByRole("button", { name: es.operations.refresh.viewToday }),
      ).toBeTruthy();
      // Auto-refresh STILL runs on yesterday (2026-12-20) without auto-changing date!
      await act(async () => {
        vi.advanceTimersByTime(60_000);
      });
      await waitFor(() => expect(listMock).toHaveBeenCalledTimes(5));

      // Clicking "Ver hoy" switches to new date
      await user.click(screen.getByRole("button", { name: es.operations.refresh.viewToday }));
      await waitFor(() => expect(listMock.mock.calls.at(-1)?.[1].date).toBe("2026-12-21"));
    } finally {
      vi.useRealTimers();
      if (origVisibilityDescriptor) {
        Object.defineProperty(document, "visibilityState", origVisibilityDescriptor);
      }
    }
  });

  it.each<[string, Partial<OperationTransferService>, string]>([
    ["already started", { execution_status: "in_progress" }, es.operations.startNotPending],
    [
      "withdrawn",
      { closed: true, closed_cause: "reservation_cancelled" },
      es.operations.startWithdrawn,
    ],
    ["to be reviewed", { route_changed: true }, es.operations.startBlockedRouteChanged],
  ])(
    "does not ask to press Iniciar again on a service that another person left %s",
    async (_name, change, message) => {
      const assigned: OperationTransferService = {
        ...baseService,
        planning_status: "assigned",
        assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      };
      renderWithOpsRouter(
        ({ search, setSearch }) => (
          <OperationsListView
            operationsApi={buildMockOpsApi({
              listServices: vi.fn().mockResolvedValue({
                data: [assigned],
                page: 1,
                has_more: false,
                ...quietDay,
                as_of: baseService.as_of,
              }),
              getService: vi
                .fn()
                .mockResolvedValue({ ...assigned, revision: assigned.revision + 1, ...change }),
            })}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            search={search}
            onSearchChange={setSearch}
          />
        ),
        "/app/operaciones",
      );
      await userEvent.click(
        await screen.findByRole("button", { name: es.operations.actions.start }),
      );
      expect((await screen.findByRole("alert")).textContent).toContain(message);
      expect(screen.queryByText(es.operations.startServiceChangedNotice)).toBeNull();
    },
  );

  it("blocks Iniciar with zero POSTs when server revision changed (Point 3), invalidates on discard (Point 9), and shows supplier_name in event history (Point 10)", async () => {
    const assignable: OperationService = {
      ...baseService,
      revision: 1,
      planning_status: "assigned",
      execution_status: "pending",
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      attention: [],
    };
    const listMock = vi.fn().mockResolvedValue({
      data: [assignable],
      page: 1,
      has_more: false,
      ...quietDay,
      as_of: baseService.as_of,
    });
    const transitionMock = vi
      .fn<OperationsApi["transitionMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(500, "unavailable", "Corte de red"));
    const getServiceMock = vi
      .fn<OperationsApi["getService"]>()
      // Point 3: fresh service has newer revision 2 -> Iniciar must NOT POST
      .mockResolvedValueOnce({ ...assignable, revision: 2 })
      // Point 9: matches revision 1 so POST attempts & hits 500 uncertain -> Discard invalidates list
      .mockResolvedValueOnce(assignable);

    renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={buildMockOpsApi({
            listServices: listMock,
            getService: getServiceMock,
            transitionMission: transitionMock,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "/app/operaciones",
    );

    const startBtn = await screen.findByRole("button", { name: es.operations.actions.start });
    await userEvent.click(startBtn);
    expect(await screen.findByText(es.operations.startServiceChangedNotice)).toBeTruthy();
    expect(transitionMock).not.toHaveBeenCalled();
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(2));

    // Point 9: triggers 500 uncertain then Discard invalidates operations list queries
    await userEvent.click(startBtn);
    expect(await screen.findByText(es.operations.startUncertainTitle("R-0101"))).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: es.patterns.form.uncertainDiscard }));
    await waitFor(() => expect(listMock).toHaveBeenCalledTimes(3));

    // Point 10: supplier_name present vs null/missing in mission events
    const evtWithSupplier: OperationMissionEvent = {
      ...sampleEvents[0],
      event_type: "assigned",
      changed_fields: [],
      before: null,
      after: {
        closed: false,
        planning_status: "assigned",
        execution_status: "pending",
        route_changed: false,
        assignment: {
          kind: "supplier",
          supplier_id: SUPPLIER_ACTIVE_ID,
          supplier_name: "Transporte Este",
          driver_name: null,
          vehicle_label: null,
        },
        revision: 2,
      },
    };
    expect(formatOperationEventLines(evtWithSupplier)[0]).toContain("Transporte Este");
    const evtWithoutSupplier: OperationMissionEvent = {
      ...evtWithSupplier,
      after: {
        ...evtWithSupplier.after,
        assignment: {
          kind: "supplier",
          supplier_id: SUPPLIER_ACTIVE_ID,
          supplier_name: null,
          driver_name: null,
          vehicle_label: null,
        },
      },
    };
    expect(formatOperationEventLines(evtWithoutSupplier)[0]).toContain(
      es.operations.assignment.supplierKind,
    );
  });

  it("shows 'Ver hoy' after midnight ONLY when viewing the date that was today on open, not a future date", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const origVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, "visibilityState");
    try {
      let currentVisibility: DocumentVisibilityState = "visible";
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => currentVisibility,
      });

      // Board opens on 2026-12-20 RD while looking at a future date 2026-12-25
      vi.setSystemTime(new Date("2026-12-20T18:05:00Z"));
      const futureListMock = vi.fn().mockImplementation(async (_actor, filters) => ({
        data: [],
        page: 1,
        has_more: false,
        ...quietDay,
        as_of: `${filters.date}T18:05:00Z`,
      }));

      renderWithOpsRouter(
        ({ search, setSearch }) => (
          <OperationsListView
            operationsApi={buildMockOpsApi({ listServices: futureListMock })}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            search={search}
            onSearchChange={setSearch}
          />
        ),
        "/app/operaciones?date=2026-12-25",
        { ...createDefaultOperationsUrlSearch(), date: "2026-12-25" },
      );

      await waitFor(() => expect(futureListMock).toHaveBeenCalledTimes(1));
      expect(futureListMock.mock.calls[0]?.[1].date).toBe("2026-12-25");

      // Cross Santo Domingo midnight to 2026-12-21 and return to tab visibility
      currentVisibility = "hidden";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      vi.setSystemTime(new Date("2026-12-21T04:01:00Z")); // 2026-12-21 00:01 RD
      currentVisibility = "visible";
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });

      // Viewing 2026-12-25 must NOT show the misleading "día anterior" / "Ver hoy" prompt
      expect(screen.queryByText(es.operations.refresh.dayChangedDescription)).toBeNull();
      expect(screen.queryByRole("button", { name: es.operations.refresh.viewToday })).toBeNull();
    } finally {
      vi.useRealTimers();
      if (origVisibilityDescriptor) {
        Object.defineProperty(document, "visibilityState", origVisibilityDescriptor);
      }
    }
  });
});

describe("F25b withdrawn services", () => {
  const copy = es.operations.withdrawn;
  const withdrawn: OperationService = {
    ...baseService,
    closed: true,
    closed_cause: "reservation_suspended",
    planning_status: "assigned",
    assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
    attention: [],
  };

  it("keeps withdrawn services out of the default board and shows cause and last assignment on demand", async () => {
    expect(parseOperationsUrlSearch("?closed=true").closed).toBe(true);
    expect(parseOperationsUrlSearch("?closed=1").closed).toBe(false);
    expect(
      serializeOperationsUrlSearch({ ...createDefaultOperationsUrlSearch(), closed: true }),
    ).toMatchObject({ closed: true });

    const listServices = vi
      .fn<OperationsApi["listServices"]>()
      .mockImplementation(async (_actor, filters) => ({
        data: filters.closed
          ? [
              withdrawn,
              { ...withdrawn, id: "w-2", code: "R-0102", closed_cause: "route_removed" },
              { ...withdrawn, id: "w-3", code: "R-0103", closed_cause: "reservation_cancelled" },
              { ...withdrawn, id: "w-4", code: "R-0104", closed_cause: "unplanned_linked" },
              {
                ...withdrawn,
                id: "w-5",
                origin: "go_show",
                reservation_id: null,
                route_id: null,
                code: null,
                holder_name: null,
                public_notes: null,
                closed_cause: "unplanned_rejected",
                unplanned: rejectedUnplanned,
              },
            ]
          : [baseService],
        page: 1,
        has_more: false,
        ...quietDay,
        as_of: baseService.as_of,
      }));
    renderWithOpsRouter(({ search, setSearch }) => (
      <OperationsListView
        operationsApi={buildMockOpsApi({ listServices })}
        membership={fullOpsMembership}
        csrfToken="csrf-1"
        search={search}
        onSearchChange={setSearch}
      />
    ));
    expect(await screen.findByRole("button", { name: es.operations.actions.assign })).toBeTruthy();
    expect(listServices.mock.calls[0][1].closed).toBeFalsy();
    expect(screen.queryByText(copy.causes.reservation_suspended)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: copy.show }));
    for (const cause of Object.values(copy.causes)) {
      expect(await screen.findByText(cause)).toBeTruthy();
    }
    expect(listServices.mock.lastCall?.[1].closed).toBe(true);
    expect(screen.getByRole("columnheader", { name: copy.assignmentLabel })).toBeTruthy();
    expect(screen.getAllByText(/Luis Soto/)).toHaveLength(5);
    expect(screen.getAllByText(es.operations.noReservation).length).toBeGreaterThan(0);
    for (const name of [
      es.operations.actions.assign,
      es.operations.actions.changeAssignment,
      es.operations.actions.start,
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    await userEvent.click(screen.getByRole("button", { name: copy.showActive }));
    await waitFor(() => expect(listServices.mock.lastCall?.[1].closed).toBeFalsy());
  });

  it.each([
    ["route_removed", copy.causes.route_removed],
    ["reservation_suspended", copy.causes.reservation_suspended],
    ["reservation_cancelled", copy.causes.reservation_cancelled],
    [null, es.operations.retired],
  ] as const)(
    "explains in the detail why a service was withdrawn (%s) without offering actions",
    async (closed_cause, label) => {
      renderWithOpsRouter(
        () => (
          <OperationDetailView
            operationsApi={buildMockOpsApi({
              getService: vi.fn().mockResolvedValue({ ...withdrawn, closed_cause }),
            })}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            serviceId={SERVICE_1_ID}
          />
        ),
        `/app/operaciones/${SERVICE_1_ID}`,
      );
      expect(await screen.findByText(copy.detailTitle(label))).toBeTruthy();
      expect(screen.getByText(copy.assignmentLabel)).toBeTruthy();
      for (const name of [
        es.operations.actions.assign,
        es.operations.actions.changeAssignment,
        es.operations.actions.unassign,
        es.operations.actions.start,
      ]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
    },
  );
});

describe("F27b excursion operations UI", () => {
  const EXCURSION_ID = "eeee3333-3333-4333-8333-333333333331";
  const EXC_SERVICE_ID = "aaaa4444-4444-4444-8444-444444444441";
  const EXC_MISSION_ID = "bbbb4444-4444-4444-8444-444444444441";
  const EXC_SUPPLIER_1 = "eeee4444-4444-4444-8444-444444444401";
  const EXC_SUPPLIER_2 = "eeee4444-4444-4444-8444-444444444402";

  const baseExcursion: OperationExcursionService = {
    id: EXC_SERVICE_ID,
    origin: "reservation",
    mission_id: EXC_MISSION_ID,
    revision: 1,
    reservation_id: "cccc4444-4444-4444-8444-444444444441",
    type: "excursion",
    branch_id: "puj-01",
    code: "R-EX-201",
    holder_name: "Sofía Rey",
    adults: 2,
    children: 1,
    infants: 0,
    language: "fr",
    phone: "809-555-0244",
    excursion_id: EXCURSION_ID,
    excursion_name: "Isla Saona Catamarán",
    shift_id: "eeee5555-5555-4555-8555-555555555551",
    shift_name: "Mañana",
    shift_time: "08:00",
    pickup: {
      lodging_id: "eeee6666-6666-4666-8666-666666666661",
      lodging_name: "Hotel Sol Bávaro",
      time: "07:20",
      location: "Lobby principal",
      instructions: "Esperar 10 minutos antes",
      pending: false,
    },
    details: "Grupo familia Rey",
    scheduled_at: "2026-12-20T07:20:00-04:00",
    business_date: "2026-12-20",
    public_notes: "Llevar protector solar",
    internal_notes: "NOTA-INTERNA-EXC",
    planning_status: "unassigned",
    execution_status: "pending",
    no_show: null,
    route_changed: false,
    closed: false,
    closed_cause: null,
    assignment: null,
    attention: ["unassigned", "next_60"],
    as_of: "2026-12-20T07:00:00-04:00",
  };

  it("parses and serializes type filter and clears mode when type=excursion", async () => {
    expect(parseOperationsUrlSearch("?type=excursion&mode=private")).toEqual({
      date: todayInSantoDomingo(),
      type: "excursion",
      planning_status: "all",
      execution_status: "all",
      mode: "all",
      indicator: "all",
      sort: "time",
      assignee: "all",
      closed: false,
      page: 1,
    });
    expect(
      serializeOperationsUrlSearch({
        ...createDefaultOperationsUrlSearch(),
        type: "excursion",
        mode: "shared",
      }),
    ).toEqual({ type: "excursion" });
    expect(
      serializeOperationsUrlSearch({
        ...createDefaultOperationsUrlSearch(),
        type: "transfer",
        mode: "private",
      }),
    ).toEqual({ type: "transfer", mode: "private" });

    const listServices = vi.fn<OperationsApi["listServices"]>().mockResolvedValue({
      data: [baseExcursion, baseService],
      page: 1,
      has_more: false,
      ...quietDay,
      as_of: baseExcursion.as_of,
    });
    const onNavigate = vi.fn();

    renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={buildMockOpsApi({ listServices })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={(next) => {
            onNavigate(next);
            setSearch(next);
          }}
        />
      ),
      "/app/operaciones",
      {
        ...createDefaultOperationsUrlSearch(),
        date: "2026-12-20",
        mode: "private",
      },
    );

    expect(await screen.findByText("Isla Saona Catamarán")).toBeTruthy();
    const rows = screen.getAllByRole("row");
    // Row 1 is excursion (07:20) and shows icon+text type, product, shift, pickup, holder, pax, status
    expect(rows[1]?.textContent).toContain("Excursión");
    expect(rows[1]?.textContent).toContain("Isla Saona Catamarán");
    expect(rows[1]?.textContent).toContain("Turno: Mañana (08:00)");
    expect(rows[1]?.textContent).toContain("07:20");
    expect(rows[1]?.textContent).toContain("Hotel Sol Bávaro · 07:20 · Lobby principal");
    expect(rows[1]?.textContent).toContain("Sofía Rey");
    expect(rows[1]?.textContent).toContain("3 pax (2 ad, 1 ni)");
    // Row 2 is transfer
    expect(rows[2]?.textContent).toContain("Traslado");
    // Never shows internal notes content or prices in list
    expect(screen.queryByText("NOTA-INTERNA-EXC")).toBeNull();
    expect(screen.queryByText(/\bUSD\b|Tarifa/)).toBeNull();

    const modeSelect = screen.getByLabelText<HTMLSelectElement>(es.operations.filters.mode);
    expect(modeSelect.disabled).toBe(false);
    expect(modeSelect.value).toBe("private");

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.type), "excursion");
    await waitFor(() =>
      expect(onNavigate).toHaveBeenCalledWith(
        expect.objectContaining({ type: "excursion", mode: "all", page: 1 }),
      ),
    );
    expect(modeSelect.disabled).toBe(true);
    expect(modeSelect.value).toBe("all");
  });

  it("renders excursion detail with pickup pending notice and without stops, driver, or vehicle", async () => {
    const pendingPickupExcursion: OperationExcursionService = {
      ...baseExcursion,
      scheduled_at: "2026-12-20T08:00:00-04:00",
      pickup: {
        lodging_id: null,
        lodging_name: null,
        time: null,
        location: null,
        instructions: null,
        pending: true,
      },
      planning_status: "assigned",
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
    };

    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(pendingPickupExcursion),
            getServiceEvents: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
          })}
          membership={fullWithResViewMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );

    expect(await screen.findByText(es.operations.detail.title("R-EX-201"))).toBeTruthy();
    expect(screen.getByText("Isla Saona Catamarán")).toBeTruthy();
    expect(screen.getByText("Mañana (08:00)")).toBeTruthy();
    expect(screen.getByText(/08:00 \(hora del turno/)).toBeTruthy();
    expect(screen.getByText(es.operations.excursion.pickupPendingTitle)).toBeTruthy();
    expect(screen.getByText("Grupo familia Rey")).toBeTruthy();
    expect(screen.getByText("Llevar protector solar")).toBeTruthy();
    expect(screen.getByText("NOTA-INTERNA-EXC")).toBeTruthy();
    expect(screen.getByText("809-555-0244")).toBeTruthy();
    expect(screen.getByText("francés")).toBeTruthy();
    expect(screen.getByText("Operadora Saona")).toBeTruthy();

    // Stops, driver and vehicle never appear even empty
    expect(screen.queryByText(es.operations.detail.stopsHeading)).toBeNull();
    expect(screen.queryByText(/Parada 1/)).toBeNull();
    expect(screen.queryByText(es.operations.assignment.driverLabel)).toBeNull();
    expect(screen.queryByText(es.operations.assignment.vehicleLabel)).toBeNull();
    expect(screen.queryByText(/\bUSD\b|Tarifa/)).toBeNull();
  });

  it("assigns excursion supplier only: handles loading, error+retry, empty catalog hint, and in-progress reason", async () => {
    const listSuppliers = vi
      .fn<OperationsApi["listSuppliers"]>()
      .mockRejectedValueOnce(new ApiRequestError(503, "unavailable", "Error temporal"))
      .mockResolvedValueOnce([])
      .mockResolvedValue([{ id: EXC_SUPPLIER_1, name: "Operadora Saona" }]);
    const assignMission = vi.fn<OperationsApi["assignMission"]>().mockResolvedValue({
      ...baseExcursion,
      revision: 2,
      planning_status: "assigned",
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
    });

    const api = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(baseExcursion),
      listSuppliers,
      assignMission,
    });

    const view1 = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={api}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.assignSupplier }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).queryByText(es.operations.assignment.ownKind)).toBeNull();
    expect(within(dialog).queryByLabelText(/Chofer/)).toBeNull();
    expect(within(dialog).queryByLabelText(/Vehículo/)).toBeNull();
    expect(listSuppliers).toHaveBeenCalledWith(
      fullOpsMembership,
      { service: "excursion", excursion_id: EXCURSION_ID },
      expect.anything(),
    );

    // Error -> Retry -> Empty notice explaining catalog config -> Retry/reload -> Active supplier
    expect(
      await within(dialog).findByText(es.operations.dialogs.excursionSuppliersError),
    ).toBeTruthy();
    await userEvent.click(within(dialog).getByRole("button", { name: es.catalog.actions.retry }));
    expect(
      await within(dialog).findByText(es.operations.dialogs.excursionSuppliersEmpty),
    ).toBeTruthy();
    view1.unmount();

    // In-progress excursion requires reason to reassign supplier
    const inProgressExcursion: OperationExcursionService = {
      ...baseExcursion,
      revision: 3,
      planning_status: "assigned",
      execution_status: "in_progress",
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
    };
    const api2 = buildMockOpsApi({
      getService: vi.fn().mockResolvedValue(inProgressExcursion),
      listSuppliers: vi.fn().mockResolvedValue([
        { id: EXC_SUPPLIER_1, name: "Operadora Saona" },
        { id: EXC_SUPPLIER_2, name: "Catamarán Caribe" },
      ]),
      assignMission,
    });
    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={api2}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.changeSupplier }),
    );
    const reassignDialog = await screen.findByRole("alertdialog");
    expect(
      within(reassignDialog).getByText(es.operations.dialogs.assignInProgressExcursionNotice),
    ).toBeTruthy();
    await userEvent.selectOptions(
      within(reassignDialog).getByLabelText(/Proveedor \*/),
      EXC_SUPPLIER_2,
    );
    await userEvent.click(
      within(reassignDialog).getByRole("button", { name: es.catalog.actions.save }),
    );
    expect(
      await within(reassignDialog).findByText(es.operations.validation.reasonRequired),
    ).toBeTruthy();
    expect(assignMission).not.toHaveBeenCalled();

    await userEvent.type(
      within(reassignDialog).getByLabelText(new RegExp(es.operations.dialogs.reasonLabel)),
      "Cambio por capacidad del catamarán",
    );
    await userEvent.click(
      within(reassignDialog).getByRole("button", { name: es.catalog.actions.save }),
    );
    await waitFor(() => expect(assignMission).toHaveBeenCalledTimes(1));
    expect(assignMission.mock.calls[0]?.[3]).toMatchObject({
      expected_revision: 3,
      assignment: { kind: "supplier", supplier_id: EXC_SUPPLIER_2 },
      reason: "Cambio por capacidad del catamarán",
    });
  });

  it("reviews excursion reservation changes in Spanish, clarifies kept supplier, and handles transitions, history, withdrawals, 409 and uncertain retry", async () => {
    expect(
      formatOperationChangedFields([
        "excursion",
        "service_date",
        "shift",
        "lodging",
        "pickup",
        "passengers",
        "supplier",
      ]),
    ).toBe(
      "Cambió la excursión, la fecha, el turno, el alojamiento, la recogida, los pasajeros y el proveedor",
    );

    const changedExcursion: OperationExcursionService = {
      ...baseExcursion,
      revision: 4,
      planning_status: "assigned",
      route_changed: true,
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
      attention: ["route_changed"],
    };
    const excEvents: readonly OperationMissionEvent[] = [
      {
        operation_id: "op-exc-rc",
        mission_id: EXC_MISSION_ID,
        event_type: "route_changed",
        actor_user_id: 9,
        actor_name: "Clara Gómez",
        reason: null,
        changed_fields: ["excursion", "service_date", "shift", "lodging", "pickup", "supplier"],
        evidence: null,
        before: {
          closed: false,
          planning_status: "assigned",
          execution_status: "pending",
          route_changed: false,
          assignment: {
            kind: "supplier",
            supplier_id: EXC_SUPPLIER_1,
            supplier_name: "Operadora Saona",
            driver_name: null,
            vehicle_label: null,
          },
          revision: 3,
        },
        after: {
          closed: false,
          planning_status: "assigned",
          execution_status: "pending",
          route_changed: true,
          assignment: {
            kind: "supplier",
            supplier_id: EXC_SUPPLIER_1,
            supplier_name: "Operadora Saona",
            driver_name: null,
            vehicle_label: null,
          },
          revision: 4,
        },
        occurred_at: "2026-12-20T06:40:00Z",
      },
      {
        operation_id: "op-exc-unassign",
        mission_id: EXC_MISSION_ID,
        event_type: "unassigned",
        actor_user_id: 7,
        actor_name: "Despacho",
        reason: "Ajuste previo",
        changed_fields: [],
        evidence: null,
        before: {
          closed: false,
          planning_status: "assigned",
          execution_status: "pending",
          route_changed: false,
          assignment: {
            kind: "supplier",
            supplier_id: EXC_SUPPLIER_2,
            supplier_name: "Catamarán Caribe",
            driver_name: null,
            vehicle_label: null,
          },
          revision: 2,
        },
        after: {
          closed: false,
          planning_status: "unassigned",
          execution_status: "pending",
          route_changed: false,
          assignment: null,
          revision: 3,
        },
        occurred_at: "2026-12-20T06:30:00Z",
      },
    ];

    const reviewRoute = vi.fn<OperationsApi["reviewRoute"]>().mockResolvedValue({
      ...changedExcursion,
      revision: 5,
      route_changed: false,
      attention: [],
    });

    const detailView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(changedExcursion),
            getServiceEvents: vi
              .fn()
              .mockResolvedValue({ data: excEvents, page: 1, has_more: false }),
            reviewRoute,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );

    expect(await screen.findByText(es.operations.routeChangedSupplierNotice)).toBeTruthy();
    expect(screen.getByText(/Se quitó el proveedor \(Catamarán Caribe\)/)).toBeTruthy();
    // In the notice and in the history.
    expect(
      screen.getAllByText(
        "Cambió la excursión, la fecha, el turno, el alojamiento, la recogida y el proveedor",
      ),
    ).toHaveLength(2);

    await userEvent.click(
      screen.getAllByRole("button", { name: es.operations.actions.reviewChange })[0] as HTMLElement,
    );
    const reviewDialog = await screen.findByRole("alertdialog");
    expect(within(reviewDialog).getByText(es.operations.routeChangedSupplierNotice)).toBeTruthy();
    expect(
      within(reviewDialog).getByRole("button", { name: es.operations.actions.changeSupplier }),
    ).toBeTruthy();
    await userEvent.click(
      within(reviewDialog).getByRole("button", { name: es.operations.actions.keepSupplier }),
    );
    await waitFor(() => expect(reviewRoute).toHaveBeenCalledTimes(1));
    detailView.unmount();

    // 409 conflict on excursion assign preserves supplier selection + uncertain start preserves operation_id
    const serverUpdatedExcursion: OperationExcursionService = {
      ...baseExcursion,
      revision: 2,
      shift_name: "Tarde",
      shift_time: "13:30",
      planning_status: "assigned",
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
    };
    const assignConflict = vi
      .fn<OperationsApi["assignMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(409, "conflict", "Conflicto"))
      .mockResolvedValueOnce({ ...serverUpdatedExcursion, revision: 3 });
    const getExcursionConflict = vi
      .fn<OperationsApi["getService"]>()
      .mockResolvedValueOnce(baseExcursion)
      .mockResolvedValueOnce(baseExcursion)
      .mockResolvedValue(serverUpdatedExcursion);

    const conflictView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: getExcursionConflict,
            listSuppliers: vi.fn().mockResolvedValue([
              { id: EXC_SUPPLIER_1, name: "Operadora Saona" },
              { id: EXC_SUPPLIER_2, name: "Catamarán Caribe" },
            ]),
            assignMission: assignConflict,
            getServiceEvents: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.assignSupplier }),
    );
    const conflictDialog = await screen.findByRole("alertdialog");
    await userEvent.selectOptions(
      within(conflictDialog).getByLabelText(/Proveedor \*/),
      EXC_SUPPLIER_2,
    );
    await userEvent.click(
      within(conflictDialog).getByRole("button", { name: es.catalog.actions.save }),
    );
    expect(
      await within(conflictDialog).findByText(es.operations.dialogs.conflictTitle),
    ).toBeTruthy();
    expect(within(conflictDialog).getByText("Tarde (13:30)")).toBeTruthy();
    expect(within(conflictDialog).getByLabelText<HTMLSelectElement>(/Proveedor \*/).value).toBe(
      EXC_SUPPLIER_2,
    );
    await userEvent.click(
      within(conflictDialog).getByRole("button", {
        name: es.operations.dialogs.applyLatestRevision,
      }),
    );
    await userEvent.click(
      within(conflictDialog).getByRole("button", { name: es.catalog.actions.save }),
    );
    await waitFor(() => expect(assignConflict).toHaveBeenCalledTimes(2));
    expect(assignConflict.mock.calls[1]?.[3]).toMatchObject({
      expected_revision: 2,
      assignment: { kind: "supplier", supplier_id: EXC_SUPPLIER_2 },
    });
    conflictView.unmount();

    // Withdrawn excursion hides actions and labels Proveedor que tenía
    const withdrawnExc: OperationExcursionService = {
      ...serverUpdatedExcursion,
      closed: true,
      closed_cause: "reservation_suspended",
      attention: [],
    };
    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(withdrawnExc),
            getServiceEvents: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );
    expect(
      await screen.findByText(
        es.operations.withdrawn.detailTitle(es.operations.withdrawn.causes.reservation_suspended),
      ),
    ).toBeTruthy();
    expect(screen.getByText(es.operations.withdrawn.supplierLabel)).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.actions.start })).toBeNull();
    expect(screen.queryByRole("button", { name: es.operations.actions.changeSupplier })).toBeNull();
  });

  it("handles excursion execution lifecycle, capabilities, and uncertain start retry with the same operation_id", async () => {
    const assignedExcursion: OperationExcursionService = {
      ...baseExcursion,
      revision: 2,
      planning_status: "assigned",
      execution_status: "pending",
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
      attention: [],
    };

    // View-only omits dispatch and transition buttons on excursion
    const viewOnly = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(assignedExcursion),
            getServiceEvents: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
          })}
          membership={viewOnlyMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );
    expect(await screen.findByText("Operadora Saona")).toBeTruthy();
    expect(screen.queryByRole("button", { name: es.operations.actions.changeSupplier })).toBeNull();
    expect(screen.queryByRole("button", { name: es.operations.actions.start })).toBeNull();
    viewOnly.unmount();

    // Uncertain 500 on excursion Start retries with exact same operation_id
    const startMock = vi
      .fn<OperationsApi["transitionMission"]>()
      .mockRejectedValueOnce(new ApiRequestError(500, "unavailable", "Corte de red"))
      .mockResolvedValueOnce({
        ...assignedExcursion,
        revision: 3,
        execution_status: "in_progress",
      });
    const listView = renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={buildMockOpsApi({
            listServices: vi.fn().mockResolvedValue({
              data: [assignedExcursion],
              page: 1,
              has_more: false,
              ...quietDay,
              as_of: assignedExcursion.as_of,
            }),
            getService: vi.fn().mockResolvedValue(assignedExcursion),
            transitionMission: startMock,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "/app/operaciones",
    );

    await userEvent.click(await screen.findByRole("button", { name: es.operations.actions.start }));
    expect(await screen.findByText(es.operations.startUncertainTitle("R-EX-201"))).toBeTruthy();
    const firstOpId = startMock.mock.calls[0]?.[3].operation_id;
    expect(firstOpId).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    await waitFor(() => expect(startMock).toHaveBeenCalledTimes(2));
    expect(startMock.mock.calls[1]?.[3].operation_id).toBe(firstOpId);
    listView.unmount();

    // Complete -> Reopen excursion with excursion dialog titles
    const transitionMock = vi
      .fn<OperationsApi["transitionMission"]>()
      .mockResolvedValueOnce({
        ...assignedExcursion,
        revision: 4,
        execution_status: "completed",
      })
      .mockResolvedValueOnce({
        ...assignedExcursion,
        revision: 5,
        execution_status: "in_progress",
      });
    renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi
              .fn()
              .mockResolvedValueOnce({
                ...assignedExcursion,
                revision: 3,
                execution_status: "in_progress",
              })
              .mockResolvedValueOnce({
                ...assignedExcursion,
                revision: 3,
                execution_status: "in_progress",
              })
              .mockResolvedValue({
                ...assignedExcursion,
                revision: 4,
                execution_status: "completed",
              }),
            getServiceEvents: vi.fn().mockResolvedValue({ data: [], page: 1, has_more: false }),
            transitionMission: transitionMock,
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.complete }),
    );
    const completeDialog = await screen.findByRole("alertdialog");
    expect(
      within(completeDialog).getByText(es.operations.dialogs.completeExcursionTitle("R-EX-201")),
    ).toBeTruthy();
    await userEvent.click(
      within(completeDialog).getByRole("button", { name: es.operations.actions.complete }),
    );
    await waitFor(() => expect(transitionMock).toHaveBeenCalledTimes(1));

    await userEvent.click(
      await screen.findByRole("button", { name: es.operations.actions.reopen }),
    );
    const reopenDialog = await screen.findByRole("alertdialog");
    expect(
      within(reopenDialog).getByText(es.operations.dialogs.reopenExcursionTitle("R-EX-201")),
    ).toBeTruthy();
    await userEvent.type(
      within(reopenDialog).getByLabelText(new RegExp(es.operations.dialogs.reasonLabel)),
      "Reapertura por confirmación del proveedor",
    );
    await userEvent.click(
      within(reopenDialog).getByRole("button", { name: es.operations.actions.reopen }),
    );
    await waitFor(() => expect(transitionMock).toHaveBeenCalledTimes(2));
    expect(transitionMock.mock.calls[1]?.[3]).toMatchObject({
      target_status: "in_progress",
      reason: "Reapertura por confirmación del proveedor",
    });
  });

  it("accumulates pending changed_fields across consecutive changes, stops on clean states, and flags incomplete first pages", async () => {
    const makeEvt = (
      id: string,
      eventType: OperationMissionEvent["event_type"],
      routeChangedAfter: boolean,
      changedFields: OperationMissionEvent["changed_fields"] = [],
    ): OperationMissionEvent => ({
      operation_id: id,
      mission_id: EXC_MISSION_ID,
      event_type: eventType,
      actor_user_id: 9,
      actor_name: "Clara Gómez",
      reason: null,
      changed_fields: changedFields,
      evidence: null,
      before: {
        closed: false,
        planning_status: "assigned",
        execution_status: "pending",
        route_changed: eventType === "route_changed" && changedFields[0] !== "supplier",
        assignment: {
          kind: "supplier",
          supplier_id: EXC_SUPPLIER_1,
          supplier_name: "Operadora Saona",
          driver_name: null,
          vehicle_label: null,
        },
        revision: 2,
      },
      after: {
        closed: false,
        planning_status: "assigned",
        execution_status: "pending",
        route_changed: routeChangedAfter,
        assignment: {
          kind: "supplier",
          supplier_id: EXC_SUPPLIER_1,
          supplier_name: "Operadora Saona",
          driver_name: null,
          vehicle_label: null,
        },
        revision: 3,
      },
      occurred_at: "2026-12-20T06:40:00Z",
    });

    // 1. Two consecutive changes before review (supplier first, then shift & pickup with duplicate)
    const twoChanges = findPendingRouteChangeEvent(
      [
        makeEvt("e2", "route_changed", true, ["shift", "pickup"]),
        makeEvt("e1", "route_changed", true, ["supplier", "pickup"]),
        makeEvt("e0", "mission_created", false),
      ],
      false,
    );
    expect(twoChanges).toEqual({
      changed_fields: ["supplier", "pickup", "shift"],
      complete: true,
    });

    // 2. Intermediate route_reviewed stops accumulation before prior supplier change
    const afterReview = findPendingRouteChangeEvent(
      [
        makeEvt("e3", "route_changed", true, ["pickup"]),
        makeEvt("e2", "route_reviewed", false),
        makeEvt("e1", "route_changed", true, ["supplier"]),
      ],
      false,
    );
    expect(afterReview).toEqual({
      changed_fields: ["pickup"],
      complete: true,
    });

    // 3. Intermediate reassignment (assigned with after.route_changed = false) stops accumulation
    const afterReassign = findPendingRouteChangeEvent(
      [
        makeEvt("e3", "route_changed", true, ["shift"]),
        makeEvt("e2", "assigned", false),
        makeEvt("e1", "route_changed", true, ["supplier"]),
      ],
      false,
    );
    expect(afterReassign).toEqual({
      changed_fields: ["shift"],
      complete: true,
    });

    // 4. Intermediate reactivation with after.route_changed = false stops accumulation
    const afterReactivate = findPendingRouteChangeEvent(
      [
        makeEvt("e3", "route_changed", true, ["lodging"]),
        makeEvt("e2", "reservation_reactivated", false),
        makeEvt("e1", "route_changed", true, ["supplier"]),
      ],
      false,
    );
    expect(afterReactivate).toEqual({
      changed_fields: ["lodging"],
      complete: true,
    });

    // 5. First page has_more = true without reaching any after.route_changed = false event
    const partialWithFields = findPendingRouteChangeEvent(
      [
        makeEvt("e2", "route_changed", true, ["pickup"]),
        makeEvt("e1", "route_changed", true, ["shift"]),
      ],
      true,
    );
    expect(partialWithFields).toEqual({
      changed_fields: ["shift", "pickup"],
      complete: false,
    });
    expect(
      findPendingRouteChangeEvent([makeEvt("e1", "execution_transition", true)], true),
    ).toEqual({
      changed_fields: [],
      complete: false,
    });

    // 6. UI check: two consecutive changes render supplier notice & accumulated summary in dialog;
    // intermediate review or reassignment omits earlier supplier change; partial page adds caveat.
    const changedExcursion: OperationExcursionService = {
      ...baseExcursion,
      revision: 4,
      planning_status: "assigned",
      route_changed: true,
      assignment: {
        kind: "supplier",
        supplier_id: EXC_SUPPLIER_1,
        supplier_name: "Operadora Saona",
        driver_name: null,
        vehicle_label: null,
      },
      attention: ["route_changed"],
    };

    const twoChangesView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(changedExcursion),
            getServiceEvents: vi.fn().mockResolvedValue({
              data: [
                makeEvt("e2", "route_changed", true, ["shift"]),
                makeEvt("e1", "route_changed", true, ["supplier"]),
                makeEvt("e0", "assigned", false),
              ],
              page: 1,
              has_more: false,
            }),
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );
    expect(await screen.findByText(es.operations.routeChangedSupplierNotice)).toBeTruthy();
    await userEvent.click(
      screen.getAllByRole("button", { name: es.operations.actions.reviewChange })[0] as HTMLElement,
    );
    const twoChangesDialog = await screen.findByRole("alertdialog");
    expect(within(twoChangesDialog).getByText("Cambió el proveedor y el turno")).toBeTruthy();
    expect(
      within(twoChangesDialog).getByText(es.operations.routeChangedSupplierNotice),
    ).toBeTruthy();
    twoChangesView.unmount();

    for (const separatorEvent of ["route_reviewed", "assigned"] as const) {
      const isolatedView = renderWithOpsRouter(
        () => (
          <OperationDetailView
            operationsApi={buildMockOpsApi({
              getService: vi.fn().mockResolvedValue(changedExcursion),
              getServiceEvents: vi.fn().mockResolvedValue({
                data: [
                  makeEvt("e2", "route_changed", true, ["pickup"]),
                  makeEvt("e1", separatorEvent, false),
                  makeEvt("e0", "route_changed", true, ["supplier"]),
                ],
                page: 1,
                has_more: false,
              }),
            })}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            serviceId={EXC_SERVICE_ID}
          />
        ),
        `/app/operaciones/${EXC_SERVICE_ID}`,
      );
      await userEvent.click(
        (
          await screen.findAllByRole("button", {
            name: es.operations.actions.reviewChange,
          })
        )[0] as HTMLElement,
      );
      expect(screen.queryByText(es.operations.routeChangedSupplierNotice)).toBeNull();
      const dialog = await screen.findByRole("alertdialog");
      expect(within(dialog).getByText("Cambió la recogida")).toBeTruthy();
      expect(within(dialog).queryByText(es.operations.routeChangedSupplierNotice)).toBeNull();
      isolatedView.unmount();
    }

    const partialView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(changedExcursion),
            getServiceEvents: vi.fn().mockResolvedValue({
              data: [makeEvt("e2", "route_changed", true, ["pickup"])],
              page: 1,
              has_more: true,
            }),
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={EXC_SERVICE_ID}
        />
      ),
      `/app/operaciones/${EXC_SERVICE_ID}`,
    );
    expect(await screen.findByText(es.operations.routeChangedPartialNotice)).toBeTruthy();
    await userEvent.click(
      screen.getAllByRole("button", { name: es.operations.actions.reviewChange })[0] as HTMLElement,
    );
    const partialDialog = await screen.findByRole("alertdialog");
    expect(
      within(partialDialog).getByText(
        es.operations.routeChangedPartialSummary("Cambió la recogida"),
      ),
    ).toBeTruthy();
    expect(formatOperationChangedFields(["details"], "excursion")).toBe("Cambió los detalles");
    expect(within(partialDialog).getByText(es.operations.routeChangedPartialNotice)).toBeTruthy();
    partialView.unmount();
  });
});

describe("F33a no-show UI", () => {
  it("supports execution_status=no_show in URL filters and board filter dropdown", async () => {
    expect(parseOperationsUrlSearch("?execution_status=no_show").execution_status).toBe("no_show");
    expect(
      serializeOperationsUrlSearch({
        ...createDefaultOperationsUrlSearch(),
        execution_status: "no_show",
      }),
    ).toMatchObject({ execution_status: "no_show" });

    const listMock = vi.fn().mockResolvedValue({
      data: [
        {
          ...baseService,
          revision: 3,
          planning_status: "assigned",
          execution_status: "no_show",
          no_show: {
            arrived_at: "2026-12-20T23:40:00-04:00",
            wait_ended_at: "2026-12-21T00:00:00-04:00",
            wait_minutes: 20,
            contact_attempts: [
              {
                channel: "whatsapp",
                attempted_at: "2026-12-20T23:50:00-04:00",
                result: "left_message",
              },
            ],
            reason: "Cliente no respondió en el punto",
            recorded_at: "2026-12-21T00:02:00-04:00",
          },
          assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
          attention: [],
        },
      ],
      page: 1,
      has_more: false,
      ...quietDay,
      as_of: baseService.as_of,
    });

    const view = renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={buildMockOpsApi({ listServices: listMock })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      `/app/operaciones?date=${todayInSantoDomingo()}&execution_status=no_show`,
      { ...createDefaultOperationsUrlSearch(), execution_status: "no_show" },
    );

    expect(
      await screen.findByRole("option", { name: es.operations.executionStatuses.no_show }),
    ).toBeTruthy();
    expect(listMock).toHaveBeenLastCalledWith(
      fullOpsMembership,
      expect.objectContaining({ execution_status: "no_show" }),
      expect.anything(),
    );
    const select = screen.getByLabelText(
      es.operations.filters.executionStatus,
    ) as HTMLSelectElement;
    expect(Array.from(select.options).some((opt) => opt.value === "no_show")).toBe(true);
    view.unmount();
  });

  it("computes expected minutes (including 0) and validates no-show drafts cleanly", () => {
    expect(computeNoShowWaitMinutes("", "", "", "")).toEqual({
      status: "incomplete",
      minutes: null,
    });
    expect(computeNoShowWaitMinutes("2026-12-20", "10:15", "2026-12-20", "10:00")).toEqual({
      status: "invalid_order",
      minutes: null,
    });
    expect(computeNoShowWaitMinutes("2026-12-20", "10:00", "2026-12-20", "10:00")).toEqual({
      status: "valid",
      minutes: 0,
    });
    const zeroCheck = validateNoShowDraft(
      {
        arrived_date: "2026-12-20",
        arrived_time: "10:00",
        wait_ended_date: "2026-12-20",
        wait_ended_time: "10:00",
        contact_attempts: [
          { channel: "phone", date: "2026-12-20", time: "10:00", result: "no_answer" },
        ],
        reason: "Sin espera mínima impuesta",
      },
      "2026-12-20T10:00:00-04:00",
      Date.parse("2026-12-20T10:05:00-04:00"),
    );
    expect(zeroCheck.body).not.toBeNull();

    // Contact attempt before arrival and after wait end are valid when inside service window [-6h, +24h] and non-future.
    const flexibleContacts = validateNoShowDraft(
      {
        arrived_date: "2026-12-20",
        arrived_time: "10:00",
        wait_ended_date: "2026-12-20",
        wait_ended_time: "10:15",
        contact_attempts: [
          { channel: "phone", date: "2026-12-20", time: "04:00", result: "no_answer" },
          { channel: "agency", date: "2026-12-21", time: "10:00", result: "contacted" },
        ],
        reason: "Contacto previo y confirmación posterior de agencia",
      },
      "2026-12-20T10:00:00-04:00",
      Date.parse("2026-12-21T12:00:00-04:00"),
    );
    expect(flexibleContacts.fieldErrors).toEqual({});
    expect(flexibleContacts.body?.contact_attempts).toHaveLength(2);

    // Future contact attempt or outside service window [-6h, +24h] fail validation.
    const futureContact = validateNoShowDraft(
      {
        arrived_date: "2026-12-20",
        arrived_time: "10:00",
        wait_ended_date: "2026-12-20",
        wait_ended_time: "10:15",
        contact_attempts: [
          { channel: "phone", date: "2026-12-20", time: "10:31", result: "no_answer" },
        ],
        reason: "Contacto futuro",
      },
      "2026-12-20T10:00:00-04:00",
      Date.parse("2026-12-20T10:30:00-04:00"),
    );
    expect(futureContact.body).toBeNull();
    expect(futureContact.fieldErrors["contact_attempts.0.time"]).toBe(
      es.operations.validation.contactFuture,
    );

    const earlyWindowContact = validateNoShowDraft(
      {
        arrived_date: "2026-12-20",
        arrived_time: "10:00",
        wait_ended_date: "2026-12-20",
        wait_ended_time: "10:15",
        contact_attempts: [
          { channel: "phone", date: "2026-12-20", time: "03:59", result: "no_answer" },
        ],
        reason: "Contacto antes de -6h",
      },
      "2026-12-20T10:00:00-04:00",
      Date.parse("2026-12-20T10:30:00-04:00"),
    );
    expect(earlyWindowContact.body).toBeNull();
    expect(earlyWindowContact.fieldErrors["contact_attempts.0.time"]).toBe(
      es.operations.validation.contactOutOfWindow,
    );

    const lateWindowContact = validateNoShowDraft(
      {
        arrived_date: "2026-12-20",
        arrived_time: "10:00",
        wait_ended_date: "2026-12-20",
        wait_ended_time: "10:15",
        contact_attempts: [
          { channel: "agency", date: "2026-12-21", time: "10:01", result: "contacted" },
        ],
        reason: "Contacto tras +24h",
      },
      "2026-12-20T10:00:00-04:00",
      Date.parse("2026-12-21T12:00:00-04:00"),
    );
    expect(lateWindowContact.body).toBeNull();
    expect(lateWindowContact.fieldErrors["contact_attempts.0.time"]).toBe(
      es.operations.validation.contactOutOfWindow,
    );
  });

  it("shows Registrar no-show only to Dispatch when eligible, keeps hours unprefilled, adds/removes contacts, retries same operation_id, and supports corrections", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-21T04:10:00Z")); // 2026-12-21 00:10 RD

    const eligiblePending: OperationService = {
      ...baseService,
      revision: 2,
      planning_status: "assigned",
      execution_status: "pending",
      route_changed: false,
      assignment: { kind: "own", driver_name: "Luis Soto", vehicle_label: "Van 04" },
      attention: [],
    };

    const nonDispatchView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue(eligiblePending),
          })}
          membership={transitionOnlyMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    await screen.findByText("R-0101");
    expect(screen.queryByRole("button", { name: es.operations.actions.recordNoShow })).toBeNull();
    nonDispatchView.unmount();

    const routeChangedView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: vi.fn().mockResolvedValue({ ...eligiblePending, route_changed: true }),
          })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );
    await screen.findByText("R-0101");
    expect(screen.queryByRole("button", { name: es.operations.actions.recordNoShow })).toBeNull();
    routeChangedView.unmount();

    const noShowResult: OperationService = {
      ...eligiblePending,
      revision: 3,
      execution_status: "no_show",
      no_show: {
        arrived_at: "2026-12-20T23:55:00-04:00",
        wait_ended_at: "2026-12-21T00:10:00-04:00",
        wait_minutes: 15,
        contact_attempts: [
          {
            channel: "phone",
            attempted_at: "2026-12-21T00:05:00-04:00",
            result: "no_answer",
          },
        ],
        reason: "Sin respuesta tras 15 minutos",
        recorded_at: "2026-12-21T00:10:00-04:00",
      },
      attention: [],
    };

    const recordNoShowMock = vi
      .fn<OperationsApi["recordNoShow"]>()
      .mockRejectedValueOnce(new ApiRequestError(500, "unavailable", "Fallo temporal"))
      .mockResolvedValueOnce(noShowResult);
    const getServiceMock = vi
      .fn<OperationsApi["getService"]>()
      .mockResolvedValueOnce(eligiblePending)
      .mockResolvedValueOnce(eligiblePending)
      .mockResolvedValue(noShowResult);
    const transitionMock = vi.fn<OperationsApi["transitionMission"]>().mockResolvedValue({
      ...eligiblePending,
      revision: 4,
      execution_status: "pending",
      no_show: null,
    });

    const eventsAfterNoShow: readonly OperationMissionEvent[] = [
      {
        operation_id: "op-ns-evt",
        mission_id: MISSION_1_ID,
        event_type: "no_show_recorded",
        actor_user_id: 7,
        actor_name: "Despacho",
        reason: "Sin respuesta tras 15 minutos",
        changed_fields: [],
        evidence: noShowResult.no_show,
        before: {
          closed: false,
          planning_status: "assigned",
          execution_status: "pending",
          route_changed: false,
          assignment: {
            kind: "own",
            driver_name: "Luis Soto",
            vehicle_label: "Van 04",
            supplier_name: null,
          },
          revision: 2,
        },
        after: {
          closed: false,
          planning_status: "assigned",
          execution_status: "no_show",
          route_changed: false,
          assignment: {
            kind: "own",
            driver_name: "Luis Soto",
            vehicle_label: "Van 04",
            supplier_name: null,
          },
          revision: 3,
        },
        occurred_at: "2026-12-21T04:10:00Z",
      },
    ];

    const detailView = renderWithOpsRouter(
      () => (
        <OperationDetailView
          operationsApi={buildMockOpsApi({
            getService: getServiceMock,
            getServiceEvents: vi.fn().mockResolvedValue({
              data: eventsAfterNoShow,
              page: 1,
              has_more: false,
            }),
            recordNoShow: recordNoShowMock,
            transitionMission: transitionMock,
          })}
          membership={dispatchOnlyMembership}
          csrfToken="csrf-1"
          serviceId={SERVICE_1_ID}
        />
      ),
      `/app/operaciones/${SERVICE_1_ID}`,
    );

    const openBtn = await screen.findByRole("button", { name: es.operations.actions.recordNoShow });
    await userEvent.click(openBtn);
    const dialog = await screen.findByRole("alertdialog");

    // Non-cancellation notice & non-prefilled inputs
    expect(within(dialog).getByText(es.operations.noShow.noCancellationNotice)).toBeTruthy();
    expect(within(dialog).getByText(es.operations.noShow.expectedMinutesIncomplete)).toBeTruthy();
    const dateInputs = dialog.querySelectorAll<HTMLInputElement>('input[type="date"]');
    const timeInputs = dialog.querySelectorAll<HTMLInputElement>('input[type="time"]');
    expect(Array.from(dateInputs).every((el) => el.value === "")).toBe(true);
    expect(Array.from(timeInputs).every((el) => el.value === "")).toBe(true);

    // Empty submit validates without hitting backend
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.operations.actions.recordNoShow }),
    );
    expect(
      await within(dialog).findByText(es.operations.validation.arrivedDateRequired),
    ).toBeTruthy();
    expect(within(dialog).getByText(es.operations.validation.reasonRequired)).toBeTruthy();
    expect(recordNoShowMock).not.toHaveBeenCalled();

    // Add and remove second contact attempt
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.operations.noShow.addContact }),
    );
    expect(within(dialog).getByText(es.operations.noShow.contactLegend(2))).toBeTruthy();
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.operations.noShow.removeContact(2) }),
    );
    expect(within(dialog).queryByText(es.operations.noShow.contactLegend(2))).toBeNull();

    // Click "Ahora" for wait_ended_at -> fills 2026-12-21 / 00:10 RD
    const nowWaitBtn = within(dialog).getByRole("button", {
      name: es.operations.noShow.nowButtonAria(es.operations.noShow.waitEndedAtLabel),
    });
    await userEvent.click(nowWaitBtn);
    expect(dateInputs[1]?.value).toBe("2026-12-21");
    expect(timeInputs[1]?.value).toBe("00:10");

    // Fill arrival (2026-12-20 23:55) -> expected wait preview updates to 15 min
    await userEvent.clear(dateInputs[0] as HTMLInputElement);
    await userEvent.type(dateInputs[0] as HTMLInputElement, "2026-12-20");
    await userEvent.clear(timeInputs[0] as HTMLInputElement);
    await userEvent.type(timeInputs[0] as HTMLInputElement, "23:55");
    expect(
      await within(dialog).findByText(es.operations.noShow.expectedMinutesPreview(15)),
    ).toBeTruthy();

    // Fill contact #1 + reason
    const selects = within(dialog).getAllByRole("combobox");
    await userEvent.selectOptions(selects[0] as HTMLElement, "phone");
    await userEvent.selectOptions(selects[1] as HTMLElement, "no_answer");
    const contactDate = dialog.querySelectorAll<HTMLInputElement>(
      'input[type="date"]',
    )[2] as HTMLInputElement;
    const contactTime = dialog.querySelectorAll<HTMLInputElement>(
      'input[type="time"]',
    )[2] as HTMLInputElement;
    await userEvent.type(contactDate, "2026-12-21");
    await userEvent.type(contactTime, "00:05");
    await userEvent.type(within(dialog).getByRole("textbox"), "Sin respuesta tras 15 minutos");

    // Submit -> hits 500 uncertain, then retry sends exact same operation_id and closes dialog
    await userEvent.click(
      within(dialog).getByRole("button", { name: es.operations.actions.recordNoShow }),
    );
    const retryBtn = await within(dialog).findByRole("button", {
      name: es.patterns.form.uncertainRetryOriginal,
    });
    await userEvent.click(retryBtn);
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(recordNoShowMock).toHaveBeenCalledTimes(2);
    expect(recordNoShowMock.mock.calls[0]?.[3].operation_id).toBe(
      recordNoShowMock.mock.calls[1]?.[3].operation_id,
    );
    expect(recordNoShowMock.mock.calls[1]?.[3]).toMatchObject({
      expected_revision: 2,
      arrived_at: "2026-12-20T23:55:00-04:00",
      wait_ended_at: "2026-12-21T00:10:00-04:00",
      reason: "Sin respuesta tras 15 minutos",
    });

    // Detail now displays no-show evidence card + legible history + correction actions
    expect(await screen.findByText(es.operations.noShow.detailHeading)).toBeTruthy();
    expect(screen.getByText(es.operations.noShow.waitMinutesValue(15))).toBeTruthy();
    expect(
      formatOperationEventLines(eventsAfterNoShow[0] as OperationMissionEvent).join(" | "),
    ).toContain("15 min");

    await userEvent.click(
      screen.getByRole("button", { name: es.operations.actions.correctNoShowToPending }),
    );
    const correctionDialog = await screen.findByRole("alertdialog");
    expect(
      within(correctionDialog).getByText(
        es.operations.dialogs.correctNoShowToPendingTitle(eligiblePending.code),
      ),
    ).toBeTruthy();
    await userEvent.click(
      within(correctionDialog).getByRole("button", {
        name: es.operations.actions.correctNoShowToPending,
      }),
    );
    expect(
      await within(correctionDialog).findByText(es.operations.validation.reasonRequired),
    ).toBeTruthy();
    await userEvent.type(
      within(correctionDialog).getByRole("textbox"),
      "Pasajero llegó con demora del vuelo",
    );
    await userEvent.click(
      within(correctionDialog).getByRole("button", {
        name: es.operations.actions.correctNoShowToPending,
      }),
    );
    await waitFor(() => expect(transitionMock).toHaveBeenCalledTimes(1));
    expect(transitionMock.mock.calls[0]?.[3]).toMatchObject({
      target_status: "pending",
      reason: "Pasajero llegó con demora del vuelo",
    });
    detailView.unmount();
  });

  it("shows mode notice only when type is all and mode is chosen, and hides it for transfer or all modes", async () => {
    const listServices = vi.fn<OperationsApi["listServices"]>().mockResolvedValue({
      data: [baseService],
      page: 1,
      has_more: false,
      ...quietDay,
      as_of: baseService.as_of,
    });
    const view = renderWithOpsRouter(
      ({ search, setSearch }) => (
        <OperationsListView
          operationsApi={buildMockOpsApi({ listServices })}
          membership={fullOpsMembership}
          csrfToken="csrf-1"
          search={search}
          onSearchChange={setSearch}
        />
      ),
      "/app/operaciones",
      {
        ...createDefaultOperationsUrlSearch(),
        date: "2026-12-20",
      },
    );

    expect(await screen.findByText("R-0101")).toBeTruthy();
    expect(screen.queryByText(es.operations.filters.modeTransfersOnlyNotice)).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.mode), "private");
    expect(await screen.findByText(es.operations.filters.modeTransfersOnlyNotice)).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.type), "transfer");
    await waitFor(() =>
      expect(screen.queryByText(es.operations.filters.modeTransfersOnlyNotice)).toBeNull(),
    );

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.type), "all");
    expect(await screen.findByText(es.operations.filters.modeTransfersOnlyNotice)).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.mode), "all");
    await waitFor(() =>
      expect(screen.queryByText(es.operations.filters.modeTransfersOnlyNotice)).toBeNull(),
    );
    view.unmount();
  });

  it("normalizes /app/operaciones search params via router middleware including type=excursion&mode=private", async () => {
    const requestedUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const raw =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const parsed = new URL(raw, "http://localhost");
        if (parsed.pathname === "/api/apollo/v1/operations/services") {
          requestedUrls.push(parsed.search);
          return new Response(
            JSON.stringify({
              data: [baseService],
              page: 1,
              has_more: false,
              ...quietDay,
              as_of: baseService.as_of,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    const snapshot = {
      status: "ready" as const,
      csrfToken: "csrf-synth",
      identity: {
        user_id: 7,
        operator_id: "alcega-rd",
        memberships: [fullOpsMembership],
      },
      membership: fullOpsMembership,
    };
    const fakeGateway: AuthGateway = {
      getSnapshot: () => snapshot,
      subscribe: () => () => {},
      onCacheClear: vi.fn(() => () => {}),
      bootstrap: vi.fn(),
      selectMembership: vi.fn(),
      revalidateActiveMembership: vi.fn(),
      logout: vi.fn(),
      invalidate: vi.fn(),
      syncFromAccessWorkspace: vi.fn(),
      getLoginUrl: vi.fn(() => "/access"),
      navigateToLogin: vi.fn(),
    };

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const router = createBusinessRouter({
      authGateway: fakeGateway,
      queryClient,
      onNavigateExternal: vi.fn(),
      history: createMemoryHistory({
        initialEntries: ["/app/operaciones?type=excursion&mode=private&page=1"],
      }),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("R-0101")).toBeTruthy();
    const modeSelect = screen.getByLabelText<HTMLSelectElement>(es.operations.filters.mode);
    expect(modeSelect.disabled).toBe(true);
    expect(modeSelect.value).toBe("all");
    await waitFor(() => expect(requestedUrls.some((q) => !q.includes("mode="))).toBe(true));

    await act(async () => {
      await router.navigate({
        to: "/app/operaciones",
        search: {
          ...createDefaultOperationsUrlSearch(),
          type: "excursion",
          mode: "private",
          page: 1,
        },
        replace: true,
      });
    });
    expect(router.state.location.searchStr).toBe("?type=excursion");

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.type), "all");
    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.mode), "private");
    await waitFor(() => expect(router.state.location.searchStr).toBe("?mode=private"));
    expect(screen.getByText(es.operations.filters.modeTransfersOnlyNotice)).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText(es.operations.filters.type), "excursion");
    await waitFor(() => expect(router.state.location.searchStr).toBe("?type=excursion"));
    expect(modeSelect.disabled).toBe(true);
    expect(modeSelect.value).toBe("all");
    expect(screen.queryByText(es.operations.filters.modeTransfersOnlyNotice)).toBeNull();
  });

  describe("control tower", () => {
    const copy = es.operations.indicators;
    const DRIVER_ID = "0c0b8a3e-1d5f-4d0e-9a51-4f1f4f9f0a01";
    const day = (overrides: Partial<OperationDayPage> = {}): OperationDayPage => ({
      data: [baseService],
      page: 1,
      has_more: false,
      ...quietDay,
      assignees: [
        { kind: "driver", id: DRIVER_ID, name: "Carlos Vega" },
        { kind: "supplier", id: "0c0b8a3e-1d5f-4d0e-9a51-4f1f4f9f0a02", name: null },
      ],
      as_of: baseService.as_of,
      ...overrides,
    });
    const board = (
      listServices: OperationsApi["listServices"],
      initial: Partial<OperationsUrlSearch> = {},
    ) => {
      const onNavigate = vi.fn();
      const view = renderWithOpsRouter(
        ({ search, setSearch }) => (
          <OperationsListView
            operationsApi={buildMockOpsApi({ listServices })}
            membership={fullOpsMembership}
            csrfToken="csrf-1"
            search={search}
            onSearchChange={(next) => {
              onNavigate(next);
              setSearch(next);
            }}
          />
        ),
        "/app/operaciones",
        { ...createDefaultOperationsUrlSearch(), ...initial },
      );
      return { ...view, onNavigate };
    };
    const pressed = (name: RegExp) =>
      screen.getByRole("button", { name }).getAttribute("aria-pressed");

    it("keeps valid indicator, order and assignee in the URL and drops what does not apply", () => {
      const query = `indicator=overdue&sort=priority&assignee=driver-${DRIVER_ID}`;
      expect(serializeOperationsUrlSearch(parseOperationsUrlSearch(query))).toEqual({
        indicator: "overdue",
        sort: "priority",
        assignee: `driver-${DRIVER_ID}`,
      });
      // Withdrawn services have neither indicators nor priority.
      expect(
        serializeOperationsUrlSearch(parseOperationsUrlSearch(`${query}&closed=true`)),
      ).toEqual({ closed: true, assignee: `driver-${DRIVER_ID}` });
      expect(
        serializeOperationsUrlSearch(
          parseOperationsUrlSearch("indicator=eta&sort=name&assignee=driver-Carlos%20Vega"),
        ),
      ).toEqual({});
    });

    it("filters by indicator, keeps the figures and the focus while the rows load, and undoes it", async () => {
      let release: (page: OperationDayPage) => void = () => undefined;
      const figures = { ...noIndicators, overdue: 3, next_120: 1 };
      const listServices = vi
        .fn<OperationsApi["listServices"]>()
        .mockResolvedValueOnce(day({ indicators: figures }))
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              release = resolve;
            }),
        );
      const { onNavigate } = board(listServices);
      const overdue = await screen.findByRole("button", { name: "Atrasado 3" });
      expect(screen.getByRole("button", { name: "Entre 60 y 120 min 1" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "No previstos 0" })).toBeTruthy();
      expect(overdue.getAttribute("aria-pressed")).toBe("false");

      await userEvent.click(overdue);
      expect(onNavigate).toHaveBeenLastCalledWith(
        expect.objectContaining({ indicator: "overdue", page: 1 }),
      );
      expect(listServices.mock.lastCall?.[1]).toMatchObject({ indicator: "overdue" });
      expect(screen.queryByText("Mateo Santana")).toBeNull();
      expect(screen.getByRole("button", { name: "Atrasado 3" })).toBe(document.activeElement);

      release(day({ data: [], indicators: figures }));
      expect(await screen.findByText(copy.emptyTitle("Atrasado"))).toBeTruthy();
      expect(pressed(/^Atrasado/)).toBe("true");
      await userEvent.click(overdue);
      expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ indicator: "all" }));
    });

    it("orders by priority on request and leaves indicator and order when showing withdrawn services", async () => {
      const listServices = vi
        .fn<OperationsApi["listServices"]>()
        .mockImplementation(async (_actor, filters) =>
          day(filters.closed ? { indicators: null, data: [] } : {}),
        );
      const { onNavigate } = board(listServices, { indicator: "unassigned", page: 2 });
      await screen.findByText("Mateo Santana");
      expect(pressed(/^Por hora/)).toBe("true");
      await userEvent.click(screen.getByRole("button", { name: es.operations.sort.priority }));
      expect(onNavigate).toHaveBeenLastCalledWith(
        expect.objectContaining({ sort: "priority", indicator: "unassigned", page: 1 }),
      );
      expect(await screen.findByText(es.operations.sort.priorityHelp)).toBeTruthy();
      expect(listServices.mock.lastCall?.[1]).toMatchObject({ sort: "priority" });

      await userEvent.click(screen.getByRole("button", { name: es.operations.withdrawn.show }));
      expect(onNavigate).toHaveBeenLastCalledWith(
        expect.objectContaining({ closed: true, indicator: "all", sort: "time" }),
      );
      expect(await screen.findByText(es.operations.withdrawn.emptyTitle)).toBeTruthy();
      expect(screen.queryByText(copy.title)).toBeNull();
    });

    it("filters by who performs it and says when the chosen one has no services that day", async () => {
      const listServices = vi.fn<OperationsApi["listServices"]>().mockResolvedValue(day());
      const { onNavigate } = board(listServices);
      await screen.findByText("Mateo Santana");
      const select = screen.getByLabelText<HTMLSelectElement>(es.operations.assignee.label);
      expect(
        screen.getByRole("option", { name: es.operations.assignee.unnamedSupplier }),
      ).toBeTruthy();
      expect(screen.getByText(es.operations.assignee.handwrittenHelp)).toBeTruthy();

      listServices.mockResolvedValue(day({ data: [], assignees: [] }));
      await userEvent.selectOptions(select, "Carlos Vega");
      expect(onNavigate).toHaveBeenLastCalledWith(
        expect.objectContaining({ assignee: `driver-${DRIVER_ID}` }),
      );
      expect(listServices.mock.lastCall?.[1].assignee).toEqual({ kind: "driver", id: DRIVER_ID });
      expect(await screen.findByText(es.operations.assignee.missingNotice)).toBeTruthy();
      await userEvent.click(screen.getByRole("button", { name: es.operations.assignee.remove }));
      expect(select).toBe(document.activeElement);
      expect(select.value).toBe("all");
      expect(onNavigate).toHaveBeenLastCalledWith(expect.objectContaining({ assignee: "all" }));
    });

    it("announces an update only when a figure changes and never takes the focus", async () => {
      const listServices = vi
        .fn<OperationsApi["listServices"]>()
        .mockResolvedValueOnce(day({ indicators: { ...noIndicators, overdue: 1 } }))
        .mockResolvedValueOnce(
          day({ indicators: { ...noIndicators, overdue: 1 }, as_of: "2026-12-20T18:06:00Z" }),
        )
        .mockResolvedValue(day({ indicators: { ...noIndicators, overdue: 2, no_show: 1 } }));
      board(listServices);
      await screen.findByRole("button", { name: "Atrasado 1" });
      const refresh = screen.getByRole("button", { name: es.operations.refresh.button });
      await userEvent.click(refresh);
      expect(await screen.findByText("Actualizado a las 14:06")).toBeTruthy();
      expect(screen.queryByText(/^Cambiaron los indicadores/)).toBeNull();
      await userEvent.click(refresh);
      const notice = await screen.findByText(copy.changed("Atrasado 2, No-show 1"));
      expect(notice.getAttribute("role")).toBe("status");
      expect(refresh).toBe(document.activeElement);
    });
  });
});
