import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import {
  type FinanceBackend,
  financeFailure,
  financeMembership,
  TREASURER_ID,
} from "../e2e/finance-fixture";
import type { Membership } from "../src/api/identity-response";
import type { AuthGateway } from "../src/app/auth-gateway";
import { createBusinessRouter } from "../src/app/router";

function gatewayFor(membership: Membership, userId: number): AuthGateway {
  const snapshot = {
    status: "ready" as const,
    csrfToken: "csrf-synth",
    identity: { user_id: userId, operator_id: "alcega-rd", memberships: [membership] },
    membership,
  };
  return {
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
}

/** Opens a finance address against the synthetic server. */
export function openFinance(
  path: string,
  backend: FinanceBackend,
  {
    membership = financeMembership(),
    userId = TREASURER_ID,
    failReads = () => false,
  }: {
    membership?: Membership;
    userId?: number;
    failReads?: (path: string, search: string) => boolean;
  } = {},
) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: Request | string | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const url = new URL(request.url);
      const body = request.method === "GET" ? null : JSON.parse(await request.text());
      const reply =
        request.method === "GET" && failReads(url.pathname, url.search)
          ? financeFailure(503, "service_unavailable", "Servicio no disponible.")
          : backend.handle(request.method, url, body);
      const file = typeof reply.body === "string";
      return new Response(file ? String(reply.body) : JSON.stringify(reply.body), {
        status: reply.status,
        headers: { "Content-Type": file ? "application/pdf" : "application/json" },
      });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createBusinessRouter({
    authGateway: gatewayFor(membership, userId),
    queryClient,
    onNavigateExternal: vi.fn(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

export const row = (name: RegExp) => screen.findByRole("row", { name });
export const button = (scope: HTMLElement, name: string) =>
  within(scope).getByRole("button", { name });
export const press = async (scope: HTMLElement, name: string) =>
  userEvent.click(button(scope, name));
