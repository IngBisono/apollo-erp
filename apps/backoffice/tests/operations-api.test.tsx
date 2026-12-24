// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Membership } from "../src/api/identity-response";
import {
  createOperationsApi,
  type OperationExcursionService,
  type OperationService,
  type OperationTransferService,
} from "../src/api/operations-api";
import { OperationDetailView } from "../src/features/operations/OperationDetailView";
import { es } from "../src/i18n/es";

afterEach(() => {
  cleanup();
});

const membership: Membership = {
  id: "10000000-0000-4000-8000-000000000001",
  profile: "operations",
  label: "Operaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["operations.view", "operations.dispatch", "operations.transition"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const transferSample: OperationTransferService = {
  id: "aaaa1111-1111-4111-8111-111111111111",
  mission_id: "bbbb1111-1111-4111-8111-111111111111",
  revision: 1,
  reservation_id: "cccc1111-1111-4111-8111-111111111111",
  type: "transfer",
  route_id: "dddd1111-1111-4111-8111-111111111111",
  branch_id: "puj-01",
  code: "R-000001",
  holder_name: "Mateo Santana",
  lead_name: "Mateo Santana",
  kind: "arrival",
  adults: 2,
  children: 0,
  infants: 0,
  language: "es",
  phone: null,
  flight: null,
  mode: "private",
  origin_name: "PUJ",
  destination_name: "Hotel Sol",
  scheduled_at: "2030-01-15T10:00:00-04:00",
  business_date: "2030-01-15",
  public_notes: null,
  internal_notes: null,
  planning_status: "unassigned",
  execution_status: "pending",
  route_changed: false,
  closed: false,
  closed_cause: null,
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
  as_of: "2030-01-15T08:00:00-04:00",
};

const excursionSample: OperationExcursionService = {
  id: "aaaa2222-2222-4222-8222-222222222222",
  mission_id: "bbbb2222-2222-4222-8222-222222222222",
  revision: 1,
  reservation_id: "cccc2222-2222-4222-8222-222222222222",
  type: "excursion",
  branch_id: "puj-01",
  code: "R-000002",
  holder_name: "Sofía Rey",
  adults: 2,
  children: 1,
  infants: 0,
  language: "es",
  phone: "809-555-0102",
  excursion_id: "eeee1111-1111-4111-8111-111111111111",
  excursion_name: "Isla Saona",
  shift_id: "eeee2222-2222-4222-8222-222222222222",
  shift_name: "Mañana",
  shift_time: "08:00",
  pickup: {
    lodging_id: "eeee3333-3333-4333-8333-333333333333",
    lodging_name: "Hotel Sol",
    time: "07:15",
    location: "Lobby principal",
    instructions: null,
    pending: false,
  },
  details: null,
  scheduled_at: "2030-01-15T07:15:00-04:00",
  business_date: "2030-01-15",
  public_notes: null,
  internal_notes: null,
  planning_status: "assigned",
  execution_status: "pending",
  route_changed: false,
  closed: false,
  closed_cause: null,
  assignment: {
    kind: "supplier",
    supplier_id: "eeee4444-4444-4444-8444-444444444444",
    supplier_name: "Operadora Isla",
    driver_name: null,
    vehicle_label: null,
  },
  attention: [],
  as_of: "2030-01-15T08:00:00-04:00",
};

describe("operations-api discriminated union client", () => {
  it("lists mixed transfers and excursions without forcing type=transfer", async () => {
    const requestedUrls: string[] = [];
    const transport: typeof fetch = vi.fn(async (input) => {
      const req = input instanceof Request ? input : new Request(String(input));
      requestedUrls.push(req.url);
      return new Response(
        JSON.stringify({
          data: [excursionSample, transferSample],
          page: 1,
          has_more: false,
          as_of: "2030-01-15T08:00:00-04:00",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const api = createOperationsApi("http://localhost", transport);
    const page = await api.listServices(membership, { date: "2030-01-15" });

    expect(requestedUrls).toHaveLength(1);
    const parsed = new URL(requestedUrls[0]);
    expect(parsed.searchParams.get("type")).toBeNull();
    expect(parsed.searchParams.get("date")).toBe("2030-01-15");
    const returned: readonly OperationService[] = page.data;
    expect(returned).toEqual([excursionSample, transferSample]);
  });

  it("sends type=excursion and strips mode when filtering excursions", async () => {
    const requestedUrls: string[] = [];
    const transport: typeof fetch = vi.fn(async (input) => {
      const req = input instanceof Request ? input : new Request(String(input));
      requestedUrls.push(req.url);
      return new Response(
        JSON.stringify({
          data: [excursionSample],
          page: 1,
          has_more: false,
          as_of: "2030-01-15T08:00:00-04:00",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    const api = createOperationsApi("http://localhost", transport);
    await api.listServices(membership, {
      date: "2030-01-15",
      type: "excursion",
      mode: "private",
    });

    const parsed = new URL(requestedUrls[0]);
    expect(parsed.searchParams.get("type")).toBe("excursion");
    expect(parsed.searchParams.get("mode")).toBeNull();
  });

  it("treats an unknown service type as a controlled error in listServices and OperationDetailView", async () => {
    const unknownItem = { ...transferSample, type: "helicopter" };
    const transport: typeof fetch = vi.fn(async (input) => {
      const req = input instanceof Request ? input : new Request(String(input));
      const body = req.url.endsWith("/services/unknown-1")
        ? { data: unknownItem }
        : {
            data: [unknownItem],
            page: 1,
            has_more: false,
            as_of: "2030-01-15T08:00:00-04:00",
          };
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const api = createOperationsApi("http://localhost", transport);
    await expect(api.listServices(membership, { date: "2030-01-15" })).rejects.toMatchObject({
      name: "ApiRequestError",
      status: 422,
      code: "unsupported_service_type",
      uncertain: false,
    });
    await expect(api.getService(membership, "unknown-1")).rejects.toMatchObject({
      name: "ApiRequestError",
      status: 422,
      code: "unsupported_service_type",
    });

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const rootRoute = createRootRouteWithContext<Record<string, never>>()();
    const detailRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/app/operaciones/$serviceId",
      component: () => (
        <OperationDetailView
          operationsApi={api}
          membership={membership}
          csrfToken="csrf-1"
          serviceId="unknown-1"
        />
      ),
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([detailRoute]),
      history: createMemoryHistory({
        initialEntries: ["/app/operaciones/unknown-1"],
      }),
    });

    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText(es.operations.errors.loadDetailFailed)).toBeTruthy();
    expect(screen.getByText(es.operations.errors.unsupportedServiceType)).toBeTruthy();
  });

  it("queries suppliers with excursion filter when provided", async () => {
    const requestedUrls: string[] = [];
    const transport: typeof fetch = vi.fn(async (input) => {
      const req = input instanceof Request ? input : new Request(String(input));
      requestedUrls.push(req.url);
      return new Response(JSON.stringify({ data: [{ id: "sup-1", name: "Operadora Isla" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const api = createOperationsApi("http://localhost", transport);
    const list = await api.listSuppliers(membership, {
      service: "excursion",
      excursion_id: excursionSample.excursion_id,
    });

    expect(list).toEqual([{ id: "sup-1", name: "Operadora Isla" }]);
    const parsed = new URL(requestedUrls[0]);
    expect(parsed.searchParams.get("service")).toBe("excursion");
    expect(parsed.searchParams.get("excursion_id")).toBe(excursionSample.excursion_id);
  });

  it("preserves excursion and transfer changed_fields and filters unknown fields in getServiceEvents", async () => {
    const transport: typeof fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                operation_id: "op-1",
                mission_id: excursionSample.mission_id,
                event_type: "route_changed",
                actor_user_id: 1,
                actor_name: "Ana",
                reason: null,
                changed_fields: [
                  "excursion",
                  "service_date",
                  "shift",
                  "lodging",
                  "pickup",
                  "passengers",
                  "supplier",
                  "unknown_future_field",
                ],
                before: null,
                after: {
                  planning_status: "assigned",
                  execution_status: "pending",
                  route_changed: true,
                  assignment: null,
                  revision: 2,
                  closed: false,
                },
                occurred_at: "2030-01-15T08:00:00Z",
              },
            ],
            page: 1,
            has_more: false,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    );

    const api = createOperationsApi("http://localhost", transport);
    const events = await api.getServiceEvents(membership, excursionSample.id);
    expect(events.data[0].changed_fields).toEqual([
      "excursion",
      "service_date",
      "shift",
      "lodging",
      "pickup",
      "passengers",
      "supplier",
    ]);
  });
});
