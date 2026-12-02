// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { type IdentityApi, IdentityApiError } from "../src/api/identity-api";
import type { Identity, Membership } from "../src/api/identity-response";
import { MembershipContextAccess } from "../src/features/identity/MembershipContextAccess";
import { SessionAccess } from "../src/features/identity/SessionAccess";

afterEach(cleanup);
const reservation: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
const sales: Membership = {
  ...reservation,
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Ventas",
  capabilities: ["sales.view"],
  scope: { ...reservation.scope, branch_id: "branch-a", assigned_user_id: 1 },
};
const identity: Identity = { user_id: 1, operator_id: "operator-a", memberships: [reservation] };
function stub(memberships = [reservation]): IdentityApi {
  return {
    identity: vi.fn().mockResolvedValue({ ...identity, memberships }),
    context: vi
      .fn()
      .mockImplementation(async (_identity, id) => memberships.find((item) => item.id === id)),
    area: vi.fn().mockImplementation(async (membership, area) => ({
      area,
      membership_id: membership.id,
      scope: membership.scope,
    })),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

it("revalidates the only profile before navigation and each area in the server", async () => {
  const api = stub();
  const pending = deferred<Membership>();
  vi.mocked(api.context).mockReturnValueOnce(pending.promise);
  render(<MembershipContextAccess api={api} />);
  await waitFor(() => expect(api.context).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("Verificando perfiles");
  await act(async () => pending.resolve(reservation));
  await userEvent.click(screen.getByRole("button", { name: "Reservaciones" }));
  expect(api.area).toHaveBeenCalledExactlyOnceWith(
    reservation,
    "reservations",
    expect.any(AbortSignal),
  );
  const area = screen.getByRole("region", { name: "Reservaciones: acceso verificado" });
  expect(document.activeElement).toBe(area);
  expect(area.textContent).toContain("todavía no está implementado");
  expect(screen.queryByRole("button", { name: "Finanzas" })).toBeNull();
  expect(localStorage.length + sessionStorage.length).toBe(0);
});

it("requires choosing among multiple profiles and never unions their navigation", async () => {
  const api = stub([reservation, sales]);
  render(<MembershipContextAccess api={api} />);
  const select = await screen.findByLabelText("Perfil disponible");
  expect(api.context).not.toHaveBeenCalled();
  expect(screen.queryByRole("navigation")).toBeNull();
  await userEvent.selectOptions(select, reservation.id);
  await screen.findByRole("button", { name: "Reservaciones" });
  const next = deferred<Membership>();
  vi.mocked(api.context).mockReturnValueOnce(next.promise);
  await userEvent.selectOptions(select, sales.id);
  expect(screen.queryByRole("navigation")).toBeNull();
  expect((select as HTMLSelectElement).value).toBe(sales.id);
  await act(async () => next.resolve(sales));
  await screen.findByRole("button", { name: "Ventas" });
  expect(screen.queryByRole("button", { name: "Reservaciones" })).toBeNull();
  expect(screen.getByText("Solo tus registros asignados")).toBeTruthy();
  expect(screen.getByText("branch-a")).toBeTruthy();
});

it.each([false, true])(
  "shows the fresh scope in the selected option (multiple=%s)",
  async (multiple) => {
    const api = stub(multiple ? [reservation, sales] : [reservation]);
    const fresh: Membership = {
      ...reservation,
      label: "Reservaciones vigentes",
      revision: 2,
      scope: { ...reservation.scope, branch_id: "branch-b" },
    };
    vi.mocked(api.context).mockResolvedValueOnce(fresh);
    render(<MembershipContextAccess api={api} />);
    const select = (await screen.findByLabelText("Perfil disponible")) as HTMLSelectElement;
    if (multiple) await userEvent.selectOptions(select, reservation.id);
    await screen.findByRole("button", { name: "Reservaciones" });
    expect(select.selectedOptions[0].textContent).toBe("Reservaciones vigentes · branch-b");
    expect(screen.getByText("branch-b", { exact: true })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Reservaciones" }));
    expect(api.area).toHaveBeenCalledExactlyOnceWith(
      fresh,
      "reservations",
      expect.any(AbortSignal),
    );
  },
);

it.each([401, 403, 409])(
  "retires context after server denial %s and reloads only on explicit action",
  async (status) => {
    const api = stub();
    vi.mocked(api.area).mockRejectedValueOnce(new IdentityApiError("api", status, "access_denied"));
    render(<MembershipContextAccess api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Reservaciones" }));
    const alert = await screen.findByRole("alert");
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.queryByText("operator-a")).toBeNull();
    expect(api.area).toHaveBeenCalledTimes(1);
    expect(api.identity).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Actualizar perfiles" }));
    await screen.findByRole("button", { name: "Reservaciones" });
    expect(api.identity).toHaveBeenCalledTimes(2);
  },
);

it("clears old context immediately on refresh and rejects stale selection responses", async () => {
  const api = stub([reservation, sales]);
  render(<MembershipContextAccess api={api} />);
  const select = await screen.findByLabelText("Perfil disponible");
  const old = deferred<Membership>();
  vi.mocked(api.context).mockReturnValueOnce(old.promise);
  await userEvent.selectOptions(select, reservation.id);
  const oldSignal = vi.mocked(api.context).mock.calls[0][2];
  await userEvent.selectOptions(select, sales.id);
  await screen.findByRole("button", { name: "Ventas" });
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => old.resolve(reservation));
  expect(screen.queryByRole("button", { name: "Reservaciones" })).toBeNull();
  const reload = deferred<Identity>();
  vi.mocked(api.identity).mockReturnValueOnce(reload.promise);
  await userEvent.click(screen.getByRole("button", { name: "Actualizar perfiles" }));
  expect(screen.queryByRole("navigation")).toBeNull();
  await act(async () => reload.reject(new Error("synthetic-private")));
  expect(screen.getByRole("alert").textContent).not.toContain("synthetic-private");
});

it("ignores a delayed area's failure after switching profiles and cancels on unmount", async () => {
  const api = stub([reservation, sales]);
  const view = render(<MembershipContextAccess api={api} />);
  await userEvent.selectOptions(await screen.findByLabelText("Perfil disponible"), reservation.id);
  const old = deferred<Awaited<ReturnType<IdentityApi["area"]>>>();
  vi.mocked(api.area).mockReturnValueOnce(old.promise);
  await userEvent.click(await screen.findByRole("button", { name: "Reservaciones" }));
  const signal = vi.mocked(api.area).mock.calls[0][2];
  await userEvent.selectOptions(screen.getByLabelText("Perfil disponible"), sales.id);
  await screen.findByRole("button", { name: "Ventas" });
  await act(async () => old.reject(new IdentityApiError("api", 403)));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(signal?.aborted).toBe(true);
  const pending = deferred<Identity>();
  vi.mocked(api.identity).mockReturnValueOnce(pending.promise);
  await userEvent.click(screen.getByRole("button", { name: "Actualizar perfiles" }));
  const latest = vi.mocked(api.identity).mock.calls.at(-1)?.[0];
  view.unmount();
  expect(latest?.aborted).toBe(true);
  await act(async () => pending.resolve(identity));
});

it("provides honest empty profiles and empty capabilities instead of simulated business modules", async () => {
  const api = stub([]);
  const view = render(<MembershipContextAccess api={api} />);
  await screen.findByText("No tienes perfiles disponibles. Contacta a administración.");
  expect(api.context).not.toHaveBeenCalled();
  view.unmount();
  render(<MembershipContextAccess api={stub([{ ...reservation, capabilities: [] }])} />);
  await screen.findByText("Este perfil no tiene áreas habilitadas.");
  expect(screen.queryByRole("button", { name: "Reservaciones" })).toBeNull();
});

it("owns StrictMode reads and discards stale results after API replacement", async () => {
  const api = stub();
  const stale = deferred<Identity>();
  vi.mocked(api.identity).mockReturnValue(stale.promise);
  const view = render(
    <StrictMode>
      <MembershipContextAccess api={api} />
    </StrictMode>,
  );
  expect(vi.mocked(api.identity).mock.calls[0][0]?.aborted).toBe(true);
  const next = stub([sales]);
  view.rerender(
    <StrictMode>
      <MembershipContextAccess api={next} />
    </StrictMode>,
  );
  await screen.findByRole("button", { name: "Ventas" });
  await act(async () => stale.resolve(identity));
  expect(screen.queryByRole("button", { name: "Reservaciones" })).toBeNull();
});

it("unmounts scoped navigation as soon as logout begins, even if its response is uncertain", async () => {
  const api = stub();
  const pending = deferred<{ authenticated: boolean; csrf_token: string }>();
  const sessionApi = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "synthetic-csrf" }),
    login: vi.fn(),
    logout: vi.fn().mockReturnValue(pending.promise),
  };
  render(<SessionAccess api={sessionApi} identityApi={api} />);
  await screen.findByRole("button", { name: "Reservaciones" });
  const signal = vi.mocked(api.context).mock.calls[0][2];
  await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.reject(new Error("synthetic-private")));
  expect(screen.queryByRole("navigation")).toBeNull();
});
