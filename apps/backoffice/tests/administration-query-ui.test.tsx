// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import type { DirectoryPage } from "../src/api/administration-response";
import { type IdentityApi, IdentityApiError } from "../src/api/identity-api";
import type { Membership } from "../src/api/identity-response";
import { MembershipContextAccess } from "../src/features/identity/MembershipContextAccess";
import { SessionAccess } from "../src/features/identity/SessionAccess";

afterEach(cleanup);
const admin: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["administration.view", "identity.members.manage", "audit.view"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
const sales: Membership = {
  ...admin,
  id: "22345678-1234-1234-1234-123456789abc",
  profile: "sales",
  label: "Ventas",
  capabilities: ["sales.view"],
  scope: { ...admin.scope, assigned_user_id: 1 },
};
const row = {
  id: "32345678-1234-1234-1234-123456789abc",
  user_id: 2,
  operator_id: "operator-a",
  profile: "operations" as const,
  package_version: 1 as const,
  additional_package: null,
  branch_id: null,
  active: false,
  revision: 2,
  starts_at: "2026-10-09T13:00:00+00:00",
  ends_at: null,
  user: { name: "Cuenta sintética", email: "reader@example.invalid", active: false },
};
const empty = { data: [], page: 1, has_more: false };
function readers(members = [admin]) {
  const identity: IdentityApi = {
    identity: vi
      .fn()
      .mockResolvedValue({ user_id: 1, operator_id: "operator-a", memberships: members }),
    context: vi
      .fn()
      .mockImplementation(async (_identity, id) => members.find((member) => member.id === id)),
    area: vi.fn().mockImplementation(async (member, area) => ({
      area,
      membership_id: member.id,
      scope: member.scope,
    })),
  };
  const queries: AdministrationQueriesApi = {
    directory: vi.fn().mockResolvedValue({ ...empty, data: [row] }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  return { identity, queries };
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
async function openExpectingFailure() {
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
}
async function open() {
  await openExpectingFailure();
  await screen.findByRole("heading", { name: "Directorio de membresías · Página 1" });
}
it("authorizes before reads, separates account/concession status and shows history snapshots as text", async () => {
  const { identity, queries } = readers();
  const { user: _user, ...snapshot } = row;
  vi.mocked(queries.history).mockResolvedValue({
    ...empty,
    data: [
      {
        operation_id: "42345678-1234-1234-1234-123456789abc",
        actor_user_id: 1,
        actor_membership_id: admin.id,
        reason: "<script>synthetic</script>",
        before: { ...snapshot, revision: 1, active: true },
        after: snapshot,
        occurred_at: snapshot.starts_at,
      },
    ],
  });
  render(<MembershipContextAccess api={identity} administrationApi={queries} />);
  await screen.findByRole("button", { name: "Administración" });
  expect(queries.directory).not.toHaveBeenCalled();
  await open();
  await screen.findByText("Cuenta sintética");
  expect(screen.getByText("Cuenta: Desactivada")).toBeTruthy();
  expect(screen.getByText("Deshabilitada", { exact: true })).toBeTruthy();
  expect(screen.getByText(/Fechas en America\/Santo_Domingo/)).toBeTruthy();
  const instant = document.querySelector("time");
  expect(instant?.dateTime).toBe(snapshot.starts_at);
  expect(instant?.textContent).toContain("9:00");
  await userEvent.click(screen.getByRole("button", { name: /^Ver historial de/ }));
  await screen.findByText("Motivo: <script>synthetic</script>");
  expect(document.querySelector("script")).toBeNull();
  expect(screen.getByRole("heading", { name: "Antes" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Después" })).toBeTruthy();
  expect(queries.history).toHaveBeenCalledExactlyOnceWith(
    admin,
    row.id,
    1,
    expect.any(AbortSignal),
  );
  expect(localStorage.length + sessionStorage.length).toBe(0);
});
it("clears the page while loading and permits query switches without stale data", async () => {
  const { identity, queries } = readers();
  vi.mocked(queries.directory).mockResolvedValueOnce({ ...empty, data: [row], has_more: true });
  const stale = deferred<DirectoryPage>();
  vi.mocked(queries.directory).mockReturnValueOnce(stale.promise);
  render(<MembershipContextAccess api={identity} administrationApi={queries} />);
  await open();
  await screen.findByText("Cuenta sintética");
  await userEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
  expect(screen.queryByText("Cuenta sintética")).toBeNull();
  expect(screen.getByRole("status").textContent).toContain("Cargando consulta");
  const signal = vi.mocked(queries.directory).mock.calls.at(-1)?.[2];
  await userEvent.click(screen.getByRole("button", { name: "Eventos de seguridad" }));
  await screen.findByText("No hay registros en esta página.");
  expect(signal?.aborted).toBe(true);
  await act(async () => stale.resolve({ ...empty, data: [row], page: 2 }));
  expect(screen.queryByText("Cuenta sintética")).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { name: "Eventos de seguridad · Página 1" }),
  );
  expect(
    (screen.getByRole("button", { name: "Página siguiente" }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
it.each([
  new IdentityApiError("api", 401),
  new IdentityApiError("api", 403),
  new IdentityApiError("protocol"),
  new Error("synthetic-private"),
])("retires the entire current context after an administrative read failure: %#", async (error) => {
  const { identity, queries } = readers();
  vi.mocked(queries.directory).mockRejectedValueOnce(error);
  render(<MembershipContextAccess api={identity} administrationApi={queries} />);
  await openExpectingFailure();
  const alert = await screen.findByRole("alert");
  await waitFor(() => expect(document.activeElement).toBe(alert));
  expect(alert.textContent).not.toContain("synthetic-private");
  expect(screen.queryByRole("navigation")).toBeNull();
  expect(screen.queryByText("operator-a")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Consultas administrativas" })).toBeNull();
  expect(queries.directory).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Actualizar perfiles" }));
  await screen.findByRole("button", { name: "Administración" });
  expect(queries.directory).toHaveBeenCalledTimes(1);
});
it("keeps a newer profile when an obsolete child fails and cancels its read", async () => {
  const { identity, queries } = readers([admin, sales]);
  const stale = deferred<DirectoryPage>();
  vi.mocked(queries.directory).mockReturnValueOnce(stale.promise);
  render(<MembershipContextAccess api={identity} administrationApi={queries} />);
  await userEvent.selectOptions(await screen.findByLabelText("Perfil disponible"), admin.id);
  await open();
  const signal = vi.mocked(queries.directory).mock.calls[0][2];
  await userEvent.selectOptions(screen.getByLabelText("Perfil disponible"), sales.id);
  await screen.findByRole("button", { name: "Ventas" });
  await act(async () => stale.reject(new IdentityApiError("api", 403)));
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Consultas administrativas" })).toBeNull();
});
it("does not request account-wide security events for a branch-limited administrator", async () => {
  const { identity, queries } = readers([
    { ...admin, scope: { ...admin.scope, branch_id: "branch-a" } },
  ]);
  render(<MembershipContextAccess api={identity} administrationApi={queries} />);
  await open();
  await screen.findByText("Cuenta sintética");
  const button = screen.getByRole("button", { name: "Eventos de seguridad" });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(button);
  expect(queries.security).not.toHaveBeenCalled();
  expect(screen.getByText(/requieren alcance de todo el operador/)).toBeTruthy();
});
it("drops the read workspace as soon as logout begins", async () => {
  const { identity, queries } = readers();
  const pending = deferred<DirectoryPage>();
  vi.mocked(queries.directory).mockReturnValueOnce(pending.promise);
  const logout = deferred<{ authenticated: boolean; csrf_token: string }>();
  const api = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "synthetic-csrf" }),
    login: vi.fn(),
    logout: vi.fn().mockReturnValue(logout.promise),
  };
  render(<SessionAccess api={api} identityApi={identity} administrationApi={queries} />);
  await open();
  await waitFor(() => expect(queries.directory).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(queries.directory).mock.calls[0][2];
  await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByRole("heading", { name: "Consultas administrativas" })).toBeNull();
  await act(async () => pending.resolve({ ...empty, data: [row] }));
  expect(screen.queryByText("Cuenta sintética")).toBeNull();
});
