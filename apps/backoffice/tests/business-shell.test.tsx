// @vitest-environment jsdom
import { type QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import type { IdentityApi } from "../src/api/identity-api";
import type { Identity, Membership } from "../src/api/identity-response";
import { createApolloAuthGateway, type SessionClient } from "../src/app/auth-gateway";
import { BusinessApp } from "../src/app/BusinessApp";
// The router loads these pages with React.lazy. Loading them here keeps compiling their modules out
// of the time findBy* waits for a heading.
import "../src/app/pages/CatalogPage";
import "../src/app/pages/OperationsPage";
import "../src/app/pages/ReservationsPage";
import { createBusinessQueryClient } from "../src/app/query-client";
import { createBusinessRouter } from "../src/app/router";
import { ApiRequestError } from "../src/lib/server-errors";
import { supplierRow } from "./service-costs-fixture";
import { vanRate } from "./supplier-rates-fixture";

afterEach(() => {
  cleanup();
  document.title = "";
});

function QueryErrorProbe({
  queryClient,
  shouldFailWith,
}: {
  queryClient: QueryClient;
  shouldFailWith: ApiRequestError;
}) {
  useQuery(
    {
      queryKey: ["probe", shouldFailWith.status, shouldFailWith.code],
      queryFn: async () => {
        throw shouldFailWith;
      },
    },
    queryClient,
  );
  return null;
}

const reservationsMembership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Norte",
  package_version: 1,
  revision: 2,
  additional_package: null,
  capabilities: ["reservations.view", "reservations.write"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const adminMembership: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 4,
  additional_package: null,
  capabilities: [
    "configuration.manage",
    "reservations.view",
    "operations.view",
    "administration.view",
  ],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

function makeClients(memberships: Membership[] = [reservationsMembership]) {
  const identity: Identity = {
    user_id: 7,
    operator_id: "alcega-rd",
    memberships,
  };
  const sessionApi: SessionClient = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf-1" }),
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "csrf-2" }),
  };
  const identityApi: IdentityApi = {
    identity: vi.fn().mockResolvedValue(identity),
    context: vi
      .fn()
      .mockImplementation(async (_id, membershipId) =>
        memberships.find((item) => item.id === membershipId),
      ),
    area: vi.fn(),
  };
  return { identity, sessionApi, identityApi };
}

describe("BusinessApp auth, routing, and cache isolation", () => {
  it("redirects unauthenticated visitors to /access?next=<internalPath> without open redirects", async () => {
    const { sessionApi, identityApi } = makeClients();
    vi.mocked(sessionApi.read).mockResolvedValue({ authenticated: false, csrf_token: "guest" });
    const navigate = vi.fn();
    const authGateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app/reservaciones?page=2",
    });

    render(
      <BusinessApp
        authGateway={authGateway}
        onNavigateExternal={navigate}
        currentPath="/app/reservaciones?page=2"
        history={createMemoryHistory({ initialEntries: ["/app/reservaciones?page=2"] })}
      />,
    );

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("/access?next=%2Fapp%2Freservaciones%3Fpage%3D2", {
        replace: true,
      }),
    );
  });

  it("redirects to /access when multiple memberships exist and none has been chosen yet", async () => {
    const { sessionApi, identityApi } = makeClients([reservationsMembership, adminMembership]);
    const navigate = vi.fn();
    const authGateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app/operaciones",
    });

    render(
      <BusinessApp
        authGateway={authGateway}
        onNavigateExternal={navigate}
        currentPath="/app/operaciones"
        history={createMemoryHistory({ initialEntries: ["/app/operaciones"] })}
      />,
    );

    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("/access?next=%2Fapp%2Foperaciones", {
        replace: true,
      }),
    );
  });

  it("renders real home context, filters sidebar by capability, blocks direct unauthorized route, and manages route focus/title", async () => {
    const { sessionApi, identityApi } = makeClients([reservationsMembership]);
    const navigate = vi.fn();
    const authGateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });

    render(
      <BusinessApp
        authGateway={authGateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );

    const heading = await screen.findByRole("heading", { name: "Inicio operativo" });
    expect(heading).toBeTruthy();
    expect(document.title).toBe("Inicio · Apollo Backoffice");
    expect(screen.getByText("alcega-rd")).toBeTruthy();
    expect(screen.getByText("puj-01")).toBeTruthy();
    expect(screen.queryByText("En preparación")).toBeNull();
    // Point 9: technical metadata and capacity codes must not be shown on Home.
    expect(screen.queryByText("reservations.view")).toBeNull();
    expect(screen.queryByText("Capacidades habilitadas")).toBeNull();
    expect(screen.queryByText(/Versión de paquete/)).toBeNull();
    expect(screen.queryByRole("link", { name: /Abrir sección/ })).toBeNull();

    // Only Inicio, Catálogo (read-only via reservations.view) and Reservaciones are visible.
    const nav = screen.getByRole("navigation", { name: "Navegación de negocio" });
    expect(nav.textContent).toContain("Reservaciones");
    expect(nav.textContent).toContain("Catálogo");
    expect(nav.textContent).not.toContain("Operaciones");

    // Navigate to Reservaciones -> focus moves to new h1 and document.title updates.
    const titlesOnHeadingFocus: string[] = [];
    const recordTitle = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName === "H1" && target.textContent === "Reservaciones") {
        titlesOnHeadingFocus.push(document.title);
      }
    };
    document.addEventListener("focusin", recordTitle);
    onTestFinished(() => document.removeEventListener("focusin", recordTitle));
    await userEvent.click(within(nav).getByRole("link", { name: "Reservaciones" }));
    const resHeading = await screen.findByRole("heading", { name: "Reservaciones" });
    // A screen reader announces the heading on focus, so the title must already be the new one.
    expect(titlesOnHeadingFocus).toEqual(["Reservaciones · Apollo Backoffice"]);
    expect(document.activeElement).toBe(resHeading);
    expect(document.title).toBe("Reservaciones · Apollo Backoffice");
    expect(screen.getByRole("grid")).toBeTruthy();

    // Sidebar can collapse and reopen via keyboard.
    const toggle = screen.getByRole("button", { name: "Ocultar navegación lateral" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(screen.getByRole("button", { name: "Mostrar navegación lateral" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector("aside.business-sidebar")?.hasAttribute("hidden")).toBe(false);
  });

  it("denies direct navigation to a section missing required capability", async () => {
    const { sessionApi, identityApi } = makeClients([reservationsMembership]);
    const navigate = vi.fn();
    const authGateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app/operaciones",
    });

    render(
      <BusinessApp
        authGateway={authGateway}
        onNavigateExternal={navigate}
        currentPath="/app/operaciones"
        history={createMemoryHistory({ initialEntries: ["/app/operaciones"] })}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Sin permiso para esta sección" }),
    ).toBeTruthy();
    expect(document.title).toBe("Acceso denegado · Apollo Backoffice");
  });

  it.each([
    {
      path: "/app/catalogo?tab=tarifas-proveedor",
      endpoint: "/rates/supplier-transfers",
      data: [vanRate],
      amount: "30.00 USD por vehículo",
      denied: "No tienes permiso para ver este apartado",
    },
    {
      path: "/app/operaciones/costos",
      endpoint: "/operations/service-costs",
      data: [supplierRow()],
      amount: "30.00 USD",
      denied: "No tienes acceso a los costos",
    },
  ])(
    "removes supplier data for $path from the screen and cache before Reservations takes over",
    async ({ path, endpoint, data, amount, denied }) => {
      const operations: Membership = {
        ...adminMembership,
        profile: "operations",
        capabilities: ["operations.view", "operations.costs"],
      };
      const { identity, sessionApi, identityApi } = makeClients([
        operations,
        reservationsMembership,
      ]);
      const navigate = vi.fn();
      const authGateway = createApolloAuthGateway({
        sessionApi,
        identityApi,
        navigate,
        getCurrentPath: () => path,
      });
      authGateway.syncFromAccessWorkspace("csrf-1", identity, operations);
      const queryClient = createBusinessQueryClient(authGateway);
      const router = createBusinessRouter({
        authGateway,
        queryClient,
        onNavigateExternal: navigate,
        history: createMemoryHistory({ initialEntries: [path] }),
      });
      const transport = vi.fn(async (request: Request) => {
        return Response.json({
          data: request.url.includes(endpoint) ? data : [],
          page: 1,
          has_more: false,
        });
      });
      vi.stubGlobal("fetch", transport);
      vi.stubGlobal("scrollTo", vi.fn());
      onTestFinished(() => {
        vi.unstubAllGlobals();
      });
      render(
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      );
      expect(await screen.findByText(amount)).toBeTruthy();
      expect(JSON.stringify(queryClient.getQueriesData({}))).toContain(vanRate.amount);
      const requests = transport.mock.calls.map(([request]) => request);
      expect(requests.find((request) => request.url.includes(endpoint))?.cache).toBe("no-store");
      transport.mockClear();

      await act(async () => {
        await authGateway.selectMembership(reservationsMembership.id);
      });
      expect(await screen.findByText(denied)).toBeTruthy();
      expect(screen.queryByText(amount)).toBeNull();
      expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it("clears Query cache on membership switch, on 401, and on membership loss", async () => {
    const { identity, sessionApi, identityApi } = makeClients([
      reservationsMembership,
      adminMembership,
    ]);
    const navigate = vi.fn();
    const authGateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });
    authGateway.syncFromAccessWorkspace("csrf-1", identity, reservationsMembership);

    const queryClient: QueryClient = createBusinessQueryClient(authGateway);
    queryClient.setQueryData(["reservations", reservationsMembership.id], [{ id: "r1" }]);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);

    // 1. Switching membership clears Query cache immediately.
    await authGateway.selectMembership(adminMembership.id);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(authGateway.getSnapshot()).toMatchObject({
      status: "ready",
      membership: adminMembership,
    });

    // 2. 401 in a Query clears cache and exits /app to /access.
    queryClient.setQueryData(["catalog", adminMembership.id], [{ id: "c1" }]);

    const view = render(
      <QueryErrorProbe
        queryClient={queryClient}
        shouldFailWith={new ApiRequestError(401, "unauthenticated", "Sesión expirada")}
      />,
    );
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("/access?next=%2Fapp", { replace: true }),
    );
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(authGateway.getSnapshot().status).toBe("unauthenticated");
    view.unmount();

    // 3. Membership loss (invalid_membership) clears cache and exits /app.
    authGateway.syncFromAccessWorkspace("csrf-1", identity, adminMembership);
    queryClient.setQueryData(["catalog", adminMembership.id], [{ id: "c2" }]);
    expect(queryClient.getQueryCache().getAll()).toHaveLength(1);
    navigate.mockClear();

    const view2 = render(
      <QueryErrorProbe
        queryClient={queryClient}
        shouldFailWith={new ApiRequestError(403, "invalid_membership", "Membresía revocada")}
      />,
    );
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("/access?next=%2Fapp", { replace: true }),
    );
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(authGateway.getSnapshot().status).toBe("needs_membership");
    view2.unmount();

    // 4. Logout clears cache and redirects to /access without next.
    authGateway.syncFromAccessWorkspace("csrf-1", identity, adminMembership);
    queryClient.setQueryData(["catalog", adminMembership.id], [{ id: "c3" }]);
    await act(async () => {
      await authGateway.logout();
    });
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(navigate).toHaveBeenLastCalledWith("/access", { replace: true });
  });
});
