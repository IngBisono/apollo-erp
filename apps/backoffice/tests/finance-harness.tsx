import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { configure, render, screen, within } from "@testing-library/react";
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
import { createBusinessQueryClient } from "../src/app/query-client";
import { createBusinessRouter } from "../src/app/router";

// The first screen of a file also loads its code, which takes longer than a second on a busy computer.
configure({ asyncUtilTimeout: 4000 });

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
    revalidateActiveMembership: vi.fn(async () => true),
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
  const authGateway = gatewayFor(membership, userId);
  const queryClient = createBusinessQueryClient(authGateway);
  const router = createBusinessRouter({
    authGateway,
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
/** Amounts keep their currency next to them with a space that never breaks. */
export const textOf = (element: Element) => element.textContent?.replaceAll("\u00a0", " ");
