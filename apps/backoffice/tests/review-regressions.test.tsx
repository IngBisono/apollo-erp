// @vitest-environment jsdom
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type IdentityApi, IdentityApiError } from "../src/api/identity-api";
import type { Identity, Membership } from "../src/api/identity-response";
import { createApolloAuthGateway, type SessionClient } from "../src/app/auth-gateway";
import { BusinessApp } from "../src/app/BusinessApp";
import { createBusinessQueryClient } from "../src/app/query-client";
import { useServerValidatedForm, ValidatedForm } from "../src/components/ValidatedForm";
import { es } from "../src/i18n/es";
import { useIdempotentCommand } from "../src/lib/idempotency";
import { ApiRequestError, isAuthInvalidationError } from "../src/lib/server-errors";

afterEach(() => {
  cleanup();
  document.title = "";
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const profileA: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones Norte",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
};

const profileB: Membership = {
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración General",
  package_version: 1,
  revision: 3,
  additional_package: null,
  capabilities: ["configuration.manage", "reservations.view", "operations.view"],
  scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
};

const identityFixture: Identity = {
  user_id: 7,
  operator_id: "alcega-rd",
  memberships: [profileA, profileB],
};

function makeClients(memberships: Membership[] = [profileA, profileB]) {
  const identity: Identity = { ...identityFixture, memberships };
  const sessionApi: SessionClient = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf-1" }),
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "csrf-2" }),
  };
  const identityApi: IdentityApi = {
    identity: vi.fn().mockResolvedValue(identity),
    context: vi
      .fn()
      .mockImplementation(async (_id, id) => memberships.find((item) => item.id === id)),
    area: vi.fn(),
  };
  return { identity, sessionApi, identityApi };
}

describe("Review point 1: async race conditions in authGateway", () => {
  it("1a: ignores late revalidateActiveMembership after logout begins", async () => {
    const { identity, sessionApi, identityApi } = makeClients();
    const pendingRevalidate = deferred<Identity>();
    vi.mocked(identityApi.identity).mockReturnValueOnce(pendingRevalidate.promise);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    const revalPromise = gateway.revalidateActiveMembership();
    const logoutPromise = gateway.logout();

    await act(async () => {
      pendingRevalidate.resolve(identity);
      await revalPromise;
      await logoutPromise;
    });

    expect(gateway.getSnapshot().status).toBe("unauthenticated");
  });

  it("1b: ignores late revalidateActiveMembership after switching to another membership", async () => {
    const { identity, sessionApi, identityApi } = makeClients();
    const pendingRevalidate = deferred<Identity>();
    vi.mocked(identityApi.identity).mockReturnValueOnce(pendingRevalidate.promise);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    const revalPromise = gateway.revalidateActiveMembership();
    await gateway.selectMembership(profileB.id);
    expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileB });

    await act(async () => {
      pendingRevalidate.resolve(identity);
      await revalPromise;
    });

    expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileB });
  });

  it("1c: ignores aborted bootstrap finishing late after a newer bootstrap succeeded", async () => {
    const { sessionApi, identityApi } = makeClients([profileA]);
    const oldSession = deferred<{ authenticated: boolean; csrf_token: string }>();
    vi.mocked(sessionApi.read)
      .mockReturnValueOnce(oldSession.promise)
      .mockResolvedValueOnce({ authenticated: true, csrf_token: "csrf-fresh" });
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });

    const c1 = new AbortController();
    const p1 = gateway.bootstrap(c1.signal);
    c1.abort();

    const p2 = gateway.bootstrap();
    await p2;
    expect(gateway.getSnapshot()).toMatchObject({
      status: "ready",
      csrfToken: "csrf-fresh",
      membership: profileA,
    });

    await act(async () => {
      oldSession.reject(new Error("aborted late"));
      await p1;
    });

    expect(gateway.getSnapshot()).toMatchObject({
      status: "ready",
      csrfToken: "csrf-fresh",
      membership: profileA,
    });
  });

  it("1d: revalidateActiveMembership does not cancel or displace an in-flight selectMembership", async () => {
    const { identity, sessionApi, identityApi } = makeClients();
    const pendingSwitch = deferred<Membership>();
    vi.mocked(identityApi.context).mockReturnValueOnce(pendingSwitch.promise);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    const switchPromise = gateway.selectMembership(profileB.id);
    const revalPromise = gateway.revalidateActiveMembership();

    await expect(revalPromise).resolves.toBe(false);

    await act(async () => {
      pendingSwitch.resolve(profileB);
    });

    await expect(switchPromise).resolves.toEqual(profileB);
    expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileB });
  });

  it("1e: selectMembership rejects when superseded or aborted instead of returning the old profile", async () => {
    const { identity, sessionApi, identityApi } = makeClients();
    const pendingSwitch = deferred<Membership>();
    vi.mocked(identityApi.context).mockReturnValueOnce(pendingSwitch.promise);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    const controller = new AbortController();
    const switchPromise = gateway.selectMembership(profileB.id, controller.signal);
    const rejectionAssertion = expect(switchPromise).rejects.toThrow();
    controller.abort();

    await act(async () => {
      pendingSwitch.resolve(profileB);
    });

    await rejectionAssertion;
    expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileA });
  });

  it("1f: BusinessLayout profile switch completes to new profile even if background query 403 triggers revalidation", async () => {
    const { identity, sessionApi, identityApi } = makeClients();
    const pendingSwitch = deferred<Membership>();
    vi.mocked(identityApi.context)
      .mockResolvedValueOnce(profileA)
      .mockReturnValueOnce(pendingSwitch.promise);
    vi.mocked(identityApi.identity)
      .mockResolvedValueOnce(identity)
      .mockRejectedValueOnce(new IdentityApiError("api", 403, "access_denied"));
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );

    await screen.findByRole("heading", { name: "Inicio operativo" });
    const select = await screen.findByLabelText("Perfil");

    await userEvent.selectOptions(select, profileB.id);

    // Simulate a late 403 query calling revalidateActiveMembership while profile switch is pending.
    await expect(gateway.revalidateActiveMembership()).resolves.toBe(false);
    expect(screen.queryByText(/Cambiaste de perfil/)).toBeNull();

    await act(async () => {
      pendingSwitch.resolve(profileB);
    });

    await waitFor(() => {
      expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileB });
    });
    expect(screen.getByText(/Cambiaste de perfil/)).toBeTruthy();
  });
});

describe("Review point 2: explicit logout state, single navigation without next, and retry on failure", () => {
  it("2a: shows logging-out state without business data during slow POST and navigates once without next on completion", async () => {
    const { sessionApi, identityApi } = makeClients([profileA]);
    const pendingLogout = deferred<{ authenticated: boolean; csrf_token: string }>();
    vi.mocked(sessionApi.logout).mockReturnValueOnce(pendingLogout.promise);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });

    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );

    await screen.findByRole("heading", { name: "Inicio operativo" });
    navigate.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    // While POST /logout is in flight: explicit logging-out state, no business data, and NO navigation yet!
    expect(screen.queryByRole("heading", { name: "Inicio operativo" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("Cerrando sesión");
    expect(navigate).not.toHaveBeenCalled();

    await act(async () => {
      pendingLogout.resolve({ authenticated: false, csrf_token: "csrf-next" });
    });

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(navigate).toHaveBeenCalledWith("/access", { replace: true });
  });

  it("2b: surfaces failed logout with retry without hiding session-open risk", async () => {
    const { sessionApi, identityApi } = makeClients([profileA]);
    vi.mocked(sessionApi.logout)
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ authenticated: false, csrf_token: "csrf-2" });
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });

    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );

    await screen.findByRole("heading", { name: "Inicio operativo" });
    navigate.mockClear();

    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("seguir abierta");
    expect(navigate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith("/access", { replace: true }));
    expect(sessionApi.logout).toHaveBeenCalledTimes(2);
  });

  it("2c: offers Volver al trabajo after failed logout to revalidate session via bootstrap and return to work", async () => {
    const { sessionApi, identityApi } = makeClients([profileA]);
    vi.mocked(sessionApi.logout).mockRejectedValueOnce(new Error("network down"));
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });

    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );

    await screen.findByRole("heading", { name: "Inicio operativo" });
    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));

    const returnBtn = await screen.findByRole("button", { name: "Volver al trabajo" });
    await userEvent.click(returnBtn);

    await screen.findByRole("heading", { name: "Inicio operativo" });
    expect(gateway.getSnapshot().status).toBe("ready");
  });
});

describe("Review point 3: transient failures do not revoke access", () => {
  it("3a: bootstrap shows error state with Reintentar on transient failure instead of redirecting", async () => {
    const { sessionApi, identityApi } = makeClients([profileA]);
    vi.mocked(sessionApi.read)
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ authenticated: true, csrf_token: "csrf-1" });
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });

    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );

    const retry = await screen.findByRole("button", { name: "Reintentar" });
    expect(navigate).not.toHaveBeenCalled();
    await userEvent.click(retry);
    await screen.findByRole("heading", { name: "Inicio operativo" });
  });

  it("3b: transient failure during revalidateActiveMembership keeps ready state", async () => {
    const { identity, sessionApi, identityApi } = makeClients([profileA]);
    vi.mocked(identityApi.identity).mockRejectedValueOnce(new TypeError("Timeout"));
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    const stillValid = await gateway.revalidateActiveMembership();
    expect(stillValid).toBe(true);
    expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileA });
    expect(navigate).not.toHaveBeenCalled();
  });

  it("3c: transient failure during selectMembership keeps previous profile and cache", async () => {
    const { identity, sessionApi, identityApi } = makeClients([profileA, profileB]);
    vi.mocked(identityApi.context).mockRejectedValueOnce(new TypeError("Network error"));
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);
    const cacheCleared = vi.fn();
    gateway.onCacheClear(cacheCleared);

    await expect(gateway.selectMembership(profileB.id)).rejects.toThrow();
    expect(gateway.getSnapshot()).toMatchObject({ status: "ready", membership: profileA });
    expect(cacheCleared).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("Review point 4: minified constructor.name in isAuthInvalidationError", () => {
  it("recognizes IdentityApiError even when constructor.name is minified", () => {
    class MinifiedIdentityError extends Error {
      public readonly status = 403;
      public readonly code = "access_denied";
      constructor() {
        super("denied");
        this.name = "IdentityApiError";
      }
    }
    const err = new MinifiedIdentityError();
    expect(err.constructor.name).not.toBe("IdentityApiError");
    expect(isAuthInvalidationError(err)).toEqual({ reason: "membership_lost" });
    expect(isAuthInvalidationError(new IdentityApiError("api", 403, "access_denied"))).toEqual({
      reason: "membership_lost",
    });
  });
});

describe("Review point 5: replaceState and single route source", () => {
  it("redirects with replace: true once when unauthenticated", async () => {
    const { sessionApi, identityApi } = makeClients([profileA]);
    vi.mocked(sessionApi.read).mockResolvedValue({ authenticated: false, csrf_token: "guest" });
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app/catalogo",
    });

    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app/catalogo"
        history={createMemoryHistory({ initialEntries: ["/app/catalogo"] })}
      />,
    );

    await waitFor(() => expect(navigate).toHaveBeenCalledTimes(1));
    expect(navigate).toHaveBeenCalledWith("/access?next=%2Fapp%2Fcatalogo", { replace: true });
  });
});

function ProfileProbe({ active, slowA }: { active: Membership; slowA: Promise<string> }) {
  const { data } = useQuery({
    queryKey: ["shared-resource", active.id, active.revision],
    queryFn: () => (active.id === profileA.id ? slowA : Promise.resolve("data-B")),
  });
  return <p data-testid="probe">{data ?? "cargando"}</p>;
}

describe("Review point 6: scoped query keys, atomic switch, and onCacheClear cleanup", () => {
  it("exports scopedQueryKey with id+revision and unsubscribes onCacheClear on unmount", async () => {
    const queryModule = await import("../src/app/query-client");
    expect(typeof queryModule.scopedQueryKey).toBe("function");
    expect(queryModule.scopedQueryKey(profileA, "zones", { page: 2 })).toEqual([
      "membership",
      profileA.id,
      profileA.revision,
      "zones",
      { page: 2 },
    ]);

    const { sessionApi, identityApi } = makeClients([profileA]);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });
    const spyOnCacheClear = vi.spyOn(gateway, "onCacheClear");

    const view = render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={createMemoryHistory({ initialEntries: ["/app"] })}
      />,
    );
    await screen.findByRole("heading", { name: "Inicio operativo" });

    // Unmount and trigger cache clear -> listener registered by BusinessApp must be detached!
    const clearClientMock = vi.spyOn(QueryClient.prototype, "clear");
    clearClientMock.mockClear();
    view.unmount();
    gateway.invalidate("unauthorized");
    expect(spyOnCacheClear).toHaveBeenCalled();
    expect(clearClientMock).not.toHaveBeenCalled();
    clearClientMock.mockRestore();
  });

  it("prevents an in-flight query from previous profile from appearing under the new profile", async () => {
    const { identity, sessionApi, identityApi } = makeClients([profileA, profileB]);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({ sessionApi, identityApi, navigate });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);
    const client = createBusinessQueryClient(gateway);
    const slowA = deferred<string>();

    const view = render(
      <QueryClientProvider client={client}>
        <ProfileProbe active={profileA} slowA={slowA.promise} />
      </QueryClientProvider>,
    );

    await gateway.selectMembership(profileB.id);
    view.rerender(
      <QueryClientProvider client={client}>
        <ProfileProbe
          key={`${profileB.id}:${profileB.revision}`}
          active={profileB}
          slowA={slowA.promise}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("probe").textContent).toBe("data-B"));

    await act(async () => {
      slowA.resolve("stale-data-A");
    });

    expect(screen.getByTestId("probe").textContent).toBe("data-B");
  });
});

function LocalErrorHarness({
  execute,
  onSuccess,
}: {
  execute: (payload: { guest: string }, operationId: string) => Promise<string>;
  onSuccess?: (result: string) => void;
}) {
  const formCtrl = useServerValidatedForm<{ guest: string }, string>({
    defaultValues: { guest: "Ana" },
    onSubmitCommand: execute,
    onSuccess,
  });
  return (
    <ValidatedForm controller={formCtrl}>
      <input aria-label="Huésped" {...formCtrl.form.register("guest")} />
      <button type="submit">Guardar</button>
    </ValidatedForm>
  );
}

describe("Review point 7: uncertain outcome blocks edited submit until retried or discarded", () => {
  it("blocks network call on edited payload after uncertain result and supports retryOriginal and discardUncertain", async () => {
    const sent: Array<{ guest: string; operationId: string }> = [];
    const execute = vi
      .fn<(payload: { guest: string }, operationId: string) => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce("saved-original")
      .mockRejectedValueOnce(new ApiRequestError(503, "service_unavailable", "Temporal"))
      .mockResolvedValueOnce("saved-new");

    const { result } = renderHook(() =>
      useIdempotentCommand(async (payload: { guest: string }, operationId: string) => {
        sent.push({ guest: payload.guest, operationId });
        return execute(payload, operationId);
      }),
    );

    // 1. Uncertain failure on original payload
    await act(async () => {
      await expect(result.current.submit({ guest: "Ana" })).rejects.toThrow("Failed to fetch");
    });
    expect(result.current.uncertain).toBe(true);
    const originalId = sent[0].operationId;

    // 2. Sending edited payload must NOT hit network!
    await act(async () => {
      const outcome = await result.current.submit({ guest: "Luis" });
      expect(outcome).toMatchObject({ status: "blocked_by_uncertain" });
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(result.current.blockedByUncertain).toBe(true);

    // 3. Explicit retryOriginal sends original payload with exact same operation_id
    await act(async () => {
      const retryFn = (result.current as unknown as { retryOriginal: () => Promise<unknown> })
        .retryOriginal;
      await retryFn();
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(sent[1]).toEqual({ guest: "Ana", operationId: originalId });
    expect(result.current.uncertain).toBe(false);

    // 4. Also test discardUncertain after an uncertain failure
    await act(async () => {
      await expect(result.current.submit({ guest: "Marta" })).rejects.toThrow("Temporal");
    });
    const martaId = sent[2].operationId;

    act(() => {
      const discardFn = (result.current as unknown as { discardUncertain: () => void })
        .discardUncertain;
      discardFn();
    });
    expect(result.current.uncertain).toBe(false);

    await act(async () => {
      await result.current.submit({ guest: "Luis" });
    });
    expect(sent[3].guest).toBe("Luis");
    expect(sent[3].operationId).not.toBe(martaId);
  });

  it("ignores simultaneous double submit, shows a single uncertain notice on unknown execute errors without duplicating, and always shows a message on definitive or post-save errors", async () => {
    const pending = deferred<string>();
    const sentIds: string[] = [];
    const execute = vi
      .fn<(payload: { guest: string }, operationId: string) => Promise<string>>()
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error("Error de programación local"))
      .mockRejectedValueOnce({ status: 400 })
      .mockResolvedValueOnce("saved");

    render(
      <LocalErrorHarness
        execute={async (payload, operationId) => {
          sentIds.push(operationId);
          return execute(payload, operationId);
        }}
      />,
    );
    const submitBtn = screen.getByRole("button", { name: "Guardar" });

    // Simultaneous double submit: only 1 execute call, no error or uncertain alert shown
    await userEvent.click(submitBtn);
    await userEvent.click(submitBtn);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).toBeNull();

    await act(async () => {
      pending.resolve("ok");
    });

    // Unknown/programming error in execute -> shows UncertainOperationBanner once (not duplicated with FormErrorSummary)
    await userEvent.click(submitBtn);
    const uncertainAlerts = await screen.findAllByRole("alert");
    expect(uncertainAlerts).toHaveLength(1);
    expect(uncertainAlerts[0].textContent).toContain(es.patterns.form.uncertainTitle);

    // Retry reuses exact same operation_id; HTTP 400 settles and falls back to visible default summary (never blank!)
    await userEvent.click(
      screen.getByRole("button", { name: es.patterns.form.uncertainRetryOriginal }),
    );
    expect(sentIds[2]).toBe(sentIds[1]);
    const fallbackAlerts = await screen.findAllByRole("alert");
    expect(fallbackAlerts).toHaveLength(1);
    expect(fallbackAlerts[0].textContent).toContain(es.patterns.form.validationSummary);

    // Also verify an error inside onSuccess after a settled save never gets swallowed silently
    cleanup();
    render(
      <LocalErrorHarness
        execute={execute}
        onSuccess={() => {
          throw new Error("Fallo al actualizar la vista local");
        }}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    const postSaveAlert = await screen.findByRole("alert");
    expect(postSaveAlert.textContent).toContain("Fallo al actualizar la vista local");
  });

  it("keeps focus on the profile selector after switching profile and focuses headings only on route changes", async () => {
    const { identity, sessionApi, identityApi } = makeClients([profileA, profileB]);
    const slowSwitch = deferred<Membership>();
    vi.mocked(identityApi.context)
      .mockResolvedValueOnce(profileA)
      .mockReturnValueOnce(slowSwitch.promise);
    const navigate = vi.fn();
    const gateway = createApolloAuthGateway({
      sessionApi,
      identityApi,
      navigate,
      getCurrentPath: () => "/app",
    });
    gateway.syncFromAccessWorkspace("csrf-1", identity, profileA);

    const memoryHistory = createMemoryHistory({ initialEntries: ["/app"] });
    render(
      <BusinessApp
        authGateway={gateway}
        onNavigateExternal={navigate}
        currentPath="/app"
        history={memoryHistory}
      />,
    );

    await screen.findByRole("heading", { name: "Inicio operativo" });

    // 1. Navigate to another route -> heading focuses.
    const nav = screen.getByRole("navigation", { name: "Navegación de negocio" });
    await userEvent.click(within(nav).getByRole("link", { name: "Reservaciones" }));
    const sectionHeading = await screen.findByRole("heading", { name: "Reservaciones" });
    await waitFor(() => {
      expect(document.activeElement).toBe(sectionHeading);
    });

    // 2. Focus the profile selector and switch profile -> heading must NOT steal focus!
    const select = await screen.findByLabelText<HTMLSelectElement>("Perfil");
    await userEvent.selectOptions(select, profileB.id);
    await act(async () => {
      slowSwitch.resolve(profileB);
    });
    await screen.findByText(/Cambiaste de perfil/);
    expect(select.value).toBe(profileB.id);
    await waitFor(() => {
      expect(document.activeElement).toBe(select);
    });
    expect(document.activeElement).not.toBe(screen.getByRole("heading", { name: "Reservaciones" }));

    // 3. Navigate to another route again -> new route heading focuses cleanly.
    await userEvent.click(screen.getByRole("link", { name: "Inicio" }));
    const homeHeading = await screen.findByRole("heading", { name: "Inicio operativo" });
    await waitFor(() => {
      expect(document.activeElement).toBe(homeHeading);
    });
  });
});
