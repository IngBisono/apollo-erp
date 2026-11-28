// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import {
  AdministrationWriteError,
  type AdministrationWritesApi,
} from "../src/api/administration-write-api";
import type { MembershipSnapshot } from "../src/api/administration-write-response";
import { type IdentityApi, IdentityApiError } from "../src/api/identity-api";
import { AdministrationWorkspace } from "../src/features/identity/AdministrationWorkspace";
import { MembershipContextAccess } from "../src/features/identity/MembershipContextAccess";
import { administrator, concession } from "./administration-editor-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const empty = { data: [], page: 1, has_more: false };
const row = {
  ...concession,
  user: { name: "Cuenta sintética", email: "fixture@example.invalid", active: true },
};
function apis() {
  const queries: AdministrationQueriesApi = {
    directory: vi.fn().mockResolvedValue({ ...empty, data: [row] }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  const writes: AdministrationWritesApi = {
    invite: vi.fn().mockResolvedValue({ ...concession, revision: 1, profile: "sales" }),
    create: vi.fn().mockResolvedValue({ ...concession, revision: 1, profile: "sales" }),
    revise: vi.fn().mockResolvedValue({ ...concession, revision: 3, active: false }),
  };
  const identity: IdentityApi = {
    identity: vi
      .fn()
      .mockResolvedValue({ user_id: 1, operator_id: "operator-a", memberships: [administrator] }),
    context: vi.fn().mockResolvedValue(administrator),
    area: vi.fn().mockResolvedValue({
      area: "administration",
      membership_id: administrator.id,
      scope: administrator.scope,
    }),
  };
  return { queries, writes, identity };
}
function workspace(api = apis()) {
  const failure = vi.fn();
  const view = render(
    <AdministrationWorkspace
      {...api}
      actor={administrator}
      csrf="synthetic-csrf"
      onFailure={failure}
      verifyMfaAccess={vi.fn()}
    />,
  );
  return { ...api, ...view, failure };
}
async function invitation() {
  await userEvent.click(screen.getByRole("button", { name: "Invitar nueva cuenta" }));
  await userEvent.type(screen.getByLabelText("Nombre de la cuenta"), "Cuenta invitada");
  await userEvent.type(screen.getByLabelText("Correo de invitación"), "invite@example.invalid");
  await userEvent.type(
    screen.getByLabelText("Motivo del cambio"),
    "Aprobación personal confirmada",
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar antes de confirmar" }));
  return screen.findByRole("button", { name: "Confirmar cambio de acceso" });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
it.each(["invite", "create", "revise"] as const)(
  "moves keyboard focus into the %s editor and back to its opener",
  async (kind) => {
    workspace();
    const name =
      kind === "invite"
        ? "Invitar nueva cuenta"
        : kind === "create"
          ? /^Agregar otro perfil a/
          : /^Revisar o revocar acceso de/;
    const opener = await screen.findByRole("button", { name });
    await userEvent.click(opener);
    const heading = screen.getByRole("heading", { name: "Cambio de acceso" });
    expect(document.activeElement).toBe(heading);
    await userEvent.click(screen.getByRole("button", { name: "Cancelar edición" }));
    expect(document.activeElement).toBe(await screen.findByRole("button", { name }));
    expect(localStorage.length + sessionStorage.length).toBe(0);
  },
);
it.each(["disabled", "removed"] as const)(
  "returns focus to its own workspace when the opener is %s after a directory refresh",
  async (change) => {
    const api = apis();
    const { container } = workspace(api);
    await userEvent.click(await screen.findByRole("button", { name: /^Agregar otro perfil a/ }));
    vi.mocked(api.queries.directory).mockResolvedValueOnce({
      ...empty,
      data: change === "removed" ? [] : [{ ...row, user: { ...row.user, active: false } }],
    });
    await userEvent.click(screen.getByRole("button", { name: "Actualizar consulta" }));
    await screen.findByText(
      change === "removed" ? "No hay registros en esta página." : "Cuenta: Desactivada",
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancelar edición" }));
    expect(document.activeElement).toBe(container.firstElementChild);
  },
);
it.each(["create", "revise"] as const)(
  "restores the equivalent %s opener after a successful keyed refresh",
  async (kind) => {
    workspace();
    const name = kind === "create" ? /^Agregar otro perfil a/ : /^Revisar o revocar acceso de/;
    const opener = await screen.findByRole("button", { name });
    const id = opener.id;
    await userEvent.click(opener);
    await userEvent.type(
      screen.getByLabelText("Motivo del cambio"),
      "Cambio aprobado personalmente",
    );
    await userEvent.click(screen.getByRole("button", { name: "Revisar antes de confirmar" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Confirmar cambio de acceso" }),
    );
    await screen.findByText("Cambio confirmado por el servidor. Consulta actualizada.");
    await screen.findByText("Cuenta sintética");
    await userEvent.click(screen.getByRole("button", { name: "Cerrar cambio confirmado" }));
    const restored = await screen.findByRole("button", { name });
    expect(restored.id).toBe(id);
    expect(document.activeElement).toBe(restored);
  },
);
it("does not let a delayed directory response steal the invitation editor focus", async () => {
  const api = apis();
  const pending = deferred<{ data: (typeof row)[]; page: number; has_more: boolean }>();
  vi.mocked(api.queries.directory).mockReturnValueOnce(pending.promise);
  workspace(api);
  await userEvent.click(screen.getByRole("button", { name: "Invitar nueva cuenta" }));
  const heading = screen.getByRole("heading", { name: "Cambio de acceso" });
  expect(document.activeElement).toBe(heading);
  await act(async () => pending.resolve({ ...empty, data: [row] }));
  await screen.findByText("Cuenta sintética");
  expect(document.activeElement).toBe(heading);
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByLabelText("Nombre de la cuenta"));
});
it("keeps each visible directory action inside its accessible name for speech input", async () => {
  workspace();
  await screen.findByRole("button", { name: /^Revisar o revocar acceso de/ });
  for (const button of document.querySelectorAll<HTMLButtonElement>("button[aria-label]")) {
    const visible = button.textContent?.replace(/\s+/g, " ").trim();
    expect(button.getAttribute("aria-label")).toContain(visible);
  }
});
it("reviews before sending and refreshes only after a verified invitation", async () => {
  const { queries, writes } = workspace();
  const confirm = await invitation();
  expect(writes.invite).not.toHaveBeenCalled();
  expect(screen.getByText("Cuenta invitada · invite@example.invalid")).toBeTruthy();
  expect(document.querySelector('input[type="password"]')).toBeNull();
  await userEvent.click(confirm);
  await screen.findByText("Cambio confirmado por el servidor. Consulta actualizada.");
  expect(writes.invite).toHaveBeenCalledExactlyOnceWith(
    administrator,
    "synthetic-csrf",
    expect.objectContaining({
      name: "Cuenta invitada",
      email: "invite@example.invalid",
      profile: "sales",
    }),
    expect.any(AbortSignal),
  );
  await waitFor(() => expect(queries.directory).toHaveBeenCalledTimes(2));
  expect(document.body.textContent).not.toContain("synthetic-csrf");
  expect(localStorage.length + sessionStorage.length).toBe(0);
});
it.each(["create", "revise"] as const)(
  "projects the directory snapshot before %s",
  async (kind) => {
    const { writes } = workspace();
    await userEvent.click(
      await screen.findByRole("button", {
        name: kind === "create" ? /^Agregar otro perfil a/ : /^Revisar o revocar acceso de/,
      }),
    );
    if (kind === "revise") await userEvent.click(screen.getByLabelText("Concesión habilitada"));
    await userEvent.type(
      screen.getByLabelText("Motivo del cambio"),
      "Cambio aprobado personalmente",
    );
    await userEvent.click(screen.getByRole("button", { name: "Revisar antes de confirmar" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Confirmar cambio de acceso" }),
    );
    await screen.findByText("Cambio confirmado por el servidor. Consulta actualizada.");
    const input =
      kind === "create"
        ? vi.mocked(writes.create).mock.calls[0][2]
        : vi.mocked(writes.revise).mock.calls[0][3];
    expect(input).toMatchObject({
      user_id: 2,
      expected_revision: kind === "create" ? 0 : 2,
      active: kind === "create",
    });
    expect("user" in input).toBe(false);
    if (kind === "revise") expect(input.starts_at).toBe(concession.starts_at);
    expect(writes.invite).not.toHaveBeenCalled();
  },
);
it("requires explicit retry with the identical frozen operation after an uncertain response", async () => {
  const { writes } = workspace();
  vi.mocked(writes.invite).mockRejectedValueOnce(new AdministrationWriteError("unavailable", true));
  await userEvent.click(await invitation());
  await screen.findByRole("alert");
  expect(writes.invite).toHaveBeenCalledTimes(1);
  const first = vi.mocked(writes.invite).mock.calls[0][2];
  expect(Object.isFrozen(first)).toBe(true);
  expect(screen.queryByRole("button", { name: "Invitar nueva cuenta" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar la misma operación" }));
  await screen.findByText("Cambio confirmado por el servidor. Consulta actualizada.");
  expect(vi.mocked(writes.invite).mock.calls[1][2]).toBe(first);
});
it("blocks duplicate confirmation while the request is running", async () => {
  const { writes } = workspace();
  const pending = deferred<MembershipSnapshot>();
  vi.mocked(writes.invite).mockReturnValueOnce(pending.promise);
  await userEvent.dblClick(await invitation());
  expect(writes.invite).toHaveBeenCalledTimes(1);
  expect(screen.getByText("Enviando esta operación…")).toBeTruthy();
  await act(async () => pending.resolve(concession));
});
it("does not silently increase revision or retry a conflict", async () => {
  const { writes } = workspace();
  vi.mocked(writes.revise).mockRejectedValueOnce(new AdministrationWriteError("api", false, 409));
  await userEvent.click(
    await screen.findByRole("button", { name: /^Revisar o revocar acceso de/ }),
  );
  await userEvent.type(screen.getByLabelText("Motivo del cambio"), "Revisión personal");
  await userEvent.click(screen.getByRole("button", { name: "Revisar antes de confirmar" }));
  await userEvent.click(await screen.findByRole("button", { name: "Confirmar cambio de acceso" }));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("no se ajustará su revisión automáticamente");
  expect(writes.revise).toHaveBeenCalledTimes(1);
  expect(vi.mocked(writes.revise).mock.calls[0][3].expected_revision).toBe(2);
  expect(screen.queryByRole("button", { name: "Reintentar la misma operación" })).toBeNull();
});
it.each([401, 403, 419])(
  "retires the authorized workspace after a %s write failure",
  async (status) => {
    const api = apis();
    vi.mocked(api.writes.invite).mockRejectedValueOnce(
      new AdministrationWriteError("api", false, status, "access_denied"),
    );
    if (status === 403)
      vi.mocked(api.queries.directory)
        .mockResolvedValueOnce({ ...empty, data: [row] })
        .mockRejectedValueOnce(new IdentityApiError("api", 403, "access_denied"));
    render(
      <MembershipContextAccess
        api={api.identity}
        administrationApi={api.queries}
        administrationWrites={api.writes}
        csrf="synthetic-csrf"
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
    await screen.findByText("Cuenta sintética");
    await userEvent.click(await invitation());
    await screen.findByRole("alert");
    expect(screen.queryByText("Cuenta invitada · invite@example.invalid")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Cambio de acceso" })).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(api.writes.invite).toHaveBeenCalledTimes(1);
  },
);
it("keeps the valid administrative context when a command is denied but directory access remains authorized", async () => {
  const api = apis();
  vi.mocked(api.writes.invite).mockRejectedValueOnce(
    new AdministrationWriteError("api", false, 403, "access_denied"),
  );
  render(
    <MembershipContextAccess
      api={api.identity}
      administrationApi={api.queries}
      administrationWrites={api.writes}
      csrf="synthetic-csrf"
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await screen.findByText("Cuenta sintética");
  await userEvent.click(await invitation());
  await screen.findByText(/Cambio rechazado/);
  expect(screen.getByRole("navigation")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Cambio de acceso" })).toBeTruthy();
  expect(api.queries.directory).toHaveBeenCalledTimes(2);
  expect(api.writes.invite).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Reintentar la misma operación" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Cerrar sin otro intento" }));
  expect(screen.getByRole("button", { name: "Invitar nueva cuenta" })).toBeTruthy();
});
it("hides the rejected intent while revalidating and aborts an obsolete directory check", async () => {
  const api = apis();
  const pending = deferred<typeof empty>();
  vi.mocked(api.queries.directory)
    .mockResolvedValueOnce({ ...empty, data: [row] })
    .mockReturnValueOnce(pending.promise);
  vi.mocked(api.writes.invite).mockRejectedValueOnce(
    new AdministrationWriteError("api", false, 403, "access_denied"),
  );
  const { unmount } = render(
    <AdministrationWorkspace
      {...api}
      actor={administrator}
      csrf="synthetic-csrf"
      onFailure={vi.fn()}
      verifyMfaAccess={vi.fn()}
    />,
  );
  await screen.findByText("Cuenta sintética");
  await userEvent.click(await invitation());
  await screen.findByText("Verificando autorización administrativa…");
  expect(screen.queryByText("Cuenta invitada · invite@example.invalid")).toBeNull();
  expect(screen.queryByRole("button", { name: "Confirmar cambio de acceso" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Invitar nueva cuenta" })).toBeNull();
  const signal = vi.mocked(api.queries.directory).mock.calls[1][2];
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(empty));
  expect(screen.queryByText(/Cambio rechazado/)).toBeNull();
  expect(api.writes.invite).toHaveBeenCalledTimes(1);
});
it.each([
  new IdentityApiError("api", 401, "unauthenticated"),
  new IdentityApiError("protocol", 200),
  new IdentityApiError("unavailable"),
])("retires context when command-denial revalidation cannot be verified %#", async (denial) => {
  const api = apis();
  vi.mocked(api.queries.directory)
    .mockResolvedValueOnce({ ...empty, data: [row] })
    .mockRejectedValueOnce(denial);
  vi.mocked(api.writes.invite).mockRejectedValueOnce(
    new AdministrationWriteError("api", false, 403, "access_denied"),
  );
  render(
    <MembershipContextAccess
      api={api.identity}
      administrationApi={api.queries}
      administrationWrites={api.writes}
      csrf="synthetic-csrf"
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await screen.findByText("Cuenta sintética");
  await userEvent.click(await invitation());
  await waitFor(() => expect(screen.queryByRole("navigation")).toBeNull());
  expect(screen.queryByRole("heading", { name: "Cambio de acceso" })).toBeNull();
  expect(api.writes.invite).toHaveBeenCalledTimes(1);
  expect(api.queries.directory).toHaveBeenCalledTimes(2);
});
it("aborts on unmount and does not publish a late success", async () => {
  const { writes, unmount, failure } = workspace();
  const pending = deferred<MembershipSnapshot>();
  vi.mocked(writes.invite).mockReturnValueOnce(pending.promise);
  await userEvent.click(await invitation());
  const signal = vi.mocked(writes.invite).mock.calls[0][3];
  unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve(concession));
  expect(failure).not.toHaveBeenCalled();
  expect(screen.queryByText("Cambio confirmado por el servidor. Consulta actualizada.")).toBeNull();
});
it("drops the old intent and aborts its request when session CSRF rotates", async () => {
  const api = apis();
  const pending = deferred<MembershipSnapshot>();
  vi.mocked(api.writes.invite).mockReturnValueOnce(pending.promise);
  const renderAccess = (csrf: string) => (
    <MembershipContextAccess
      api={api.identity}
      administrationApi={api.queries}
      administrationWrites={api.writes}
      csrf={csrf}
    />
  );
  const view = render(renderAccess("old-synthetic-csrf"));
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await screen.findByText("Cuenta sintética");
  await userEvent.click(await invitation());
  const signal = vi.mocked(api.writes.invite).mock.calls[0][3];
  view.rerender(renderAccess("new-synthetic-csrf"));
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByText("Cuenta invitada · invite@example.invalid")).toBeNull();
  await act(async () => pending.resolve(concession));
  expect(screen.queryByText("Cambio confirmado por el servidor. Consulta actualizada.")).toBeNull();
  expect(screen.getByRole("button", { name: "Invitar nueva cuenta" })).toBeTruthy();
});
it.each(["sales", "operations", "reservations", "finance"] as const)(
  "offers no administrative write path to %s",
  async (profile) => {
    const api = apis();
    const member = { ...administrator, profile, capabilities: [`${profile}.view`] };
    vi.mocked(api.identity.identity).mockResolvedValue({
      user_id: 1,
      operator_id: "operator-a",
      memberships: [member],
    });
    vi.mocked(api.identity.context).mockResolvedValue(member);
    render(
      <MembershipContextAccess
        api={api.identity}
        administrationApi={api.queries}
        administrationWrites={api.writes}
        csrf="synthetic-csrf"
      />,
    );
    await screen.findByRole("navigation");
    expect(screen.queryByRole("button", { name: "Administración" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Invitar nueva cuenta" })).toBeNull();
    expect(api.queries.directory).not.toHaveBeenCalled();
    expect(api.writes.invite).not.toHaveBeenCalled();
  },
);
