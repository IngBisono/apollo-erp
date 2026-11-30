// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import type { AdministrationWritesApi } from "../src/api/administration-write-api";
import { type IdentityApi, IdentityApiError } from "../src/api/identity-api";
import * as mfaModule from "../src/api/mfa-administration-api";
import { MembershipContextAccess } from "../src/features/identity/MembershipContextAccess";
import { SessionAccess } from "../src/features/identity/SessionAccess";
import { administrator, concession } from "./administration-editor-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("passes the canonical account ID to prevent own-account MFA recovery in the real workspace", async () => {
  const identity: IdentityApi = {
    identity: vi.fn().mockResolvedValue({
      user_id: 1,
      operator_id: "operator-a",
      memberships: [administrator],
    }),
    context: vi.fn().mockResolvedValue(administrator),
    area: vi.fn().mockResolvedValue({
      area: "administration",
      membership_id: administrator.id,
      scope: administrator.scope,
    }),
  };
  const empty = { data: [], page: 1, has_more: false };
  const queries: AdministrationQueriesApi = {
    directory: vi.fn().mockResolvedValue({
      ...empty,
      data: [
        {
          ...concession,
          user_id: 1,
          user: { name: "Own account", email: "self@example.invalid", active: true },
        },
        {
          ...concession,
          id: "42345678-1234-1234-1234-123456789abc",
          user_id: 2,
          user: { name: "Other account", email: "other@example.invalid", active: true },
        },
      ],
    }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  const writes: AdministrationWritesApi = {
    invite: vi.fn(),
    create: vi.fn(),
    revise: vi.fn(),
  };
  render(
    <MembershipContextAccess
      api={identity}
      administrationApi={queries}
      administrationWrites={writes}
      csrf="csrf"
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await screen.findByRole("button", { name: /^Autorizar recuperación MFA de other@/ });
  expect(screen.queryByRole("button", { name: /^Autorizar recuperación MFA de self@/ })).toBeNull();
  expect(writes.invite).not.toHaveBeenCalled();
  expect(writes.create).not.toHaveBeenCalled();
  expect(writes.revise).not.toHaveBeenCalled();
});

it.each([
  "logout",
  "logout after retry 413",
  "profile",
  "area",
  "refresh",
  "scope on GET",
  "scope on POST",
] as const)("protects the actual session and workspace against %s", async (scenario) => {
  const other = {
    ...administrator,
    id: "52345678-1234-1234-1234-123456789abc",
    label: "Otro perfil",
  };
  const branch = { ...administrator, scope: { ...administrator.scope, branch_id: "branch-a" } };
  const token = "a".repeat(64);
  const identity: IdentityApi = {
    identity: vi.fn().mockResolvedValue({
      user_id: 1,
      operator_id: "operator-a",
      memberships: [administrator, other],
    }),
    context: vi.fn().mockResolvedValue(administrator),
    area: vi.fn().mockResolvedValue({
      area: "administration",
      membership_id: administrator.id,
      scope: administrator.scope,
    }),
  };
  const empty = { data: [], page: 1, has_more: false };
  const queries: AdministrationQueriesApi = {
    directory: vi.fn().mockResolvedValue({
      ...empty,
      data: [
        {
          ...concession,
          user_id: 2,
          user: { name: "Other account", email: "other@example.invalid", active: true },
        },
      ],
    }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  let reject!: (error: unknown) => void;
  const pending = new Promise<never>((_, fail) => {
    reject = fail;
  });
  const mfa = {
    status: vi.fn().mockImplementation(async () => {
      if (scenario === "scope on GET") throw new IdentityApiError("api", 403, "access_denied");
      return { user_id: 2, revision: 3, pending: false };
    }),
    authorize: vi
      .fn()
      .mockImplementationOnce(async () => {
        if (scenario === "scope on POST")
          throw new mfaModule.MfaAdministrationError("api", false, 403, "access_denied");
        return pending;
      })
      .mockImplementationOnce(async () => {
        if (scenario === "logout after retry 413")
          throw new mfaModule.MfaAdministrationError("api", false, 413);
        return {
          user_id: 2,
          revision: 4,
          authorization_token: token,
          replayed: false,
          expires_at: new Date(Date.now() + 600000).toISOString().replace(/(\.\d{3})Z$/, "$1000Z"),
        };
      }),
  };
  const session = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf" }),
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "rotated" }),
  };
  if (scenario === "scope on GET" || scenario === "scope on POST")
    vi.mocked(identity.context).mockResolvedValueOnce(administrator).mockResolvedValue(branch);
  vi.spyOn(mfaModule, "createMfaAdministrationApi").mockReturnValue(mfa);
  render(
    <SessionAccess
      api={session}
      identityApi={identity}
      administrationApi={queries}
      administrationWrites={{ invite: vi.fn(), create: vi.fn(), revise: vi.fn() }}
    />,
  );
  const selector = (await screen.findByLabelText("Perfil disponible")) as HTMLSelectElement;
  await userEvent.selectOptions(selector, administrator.id);
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await userEvent.click(
    await screen.findByRole("button", { name: /^Autorizar recuperación MFA de other@/ }),
  );
  if (scenario === "scope on GET") {
    await screen.findByText(/El acceso ya no está disponible/);
    expect(identity.context).toHaveBeenCalledTimes(2);
    expect(queries.directory).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Other account")).toBeNull();
    expect(mfa.authorize).not.toHaveBeenCalled();
    return;
  }
  await userEvent.type(
    await screen.findByLabelText("Motivo de la recuperación MFA"),
    "Constancia presencial sintética",
  );
  await userEvent.type(screen.getByLabelText("Referencia de la constancia"), "SYNTHETIC-ONLY");
  await userEvent.click(
    screen.getByLabelText(/Verifiqué personalmente la identidad fuera del ERP/),
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar autorización MFA" }));
  await userEvent.click(screen.getByRole("button", { name: "Confirmar autorización MFA" }));
  if (scenario === "scope on POST") {
    await screen.findByText(/El acceso ya no está disponible/);
    expect(identity.context).toHaveBeenCalledTimes(2);
    expect(queries.directory).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Other account")).toBeNull();
    expect(mfa.authorize).toHaveBeenCalledTimes(1);
    return;
  }
  const refresh = screen.getByRole("button", {
    name: "Actualizar perfiles",
  }) as HTMLButtonElement;
  const area = screen.getByRole("button", { name: "Administración" }) as HTMLButtonElement;
  const logout = screen.getByRole<HTMLButtonElement>("button", { name: "Cerrar sesión" });
  const controls = [selector, refresh, area, logout];
  for (const control of controls) expect(control.disabled).toBe(true);
  expect(logout.getAttribute("aria-describedby")).toBeTruthy();
  await userEvent.click(logout);
  expect(session.logout).not.toHaveBeenCalled();
  fireEvent.change(selector, { target: { value: other.id } });
  await userEvent.click(refresh);
  await userEvent.click(area);
  expect(identity.identity).toHaveBeenCalledTimes(1);
  expect(identity.context).toHaveBeenCalledTimes(1);
  expect(identity.area).toHaveBeenCalledTimes(1);
  const intent = mfa.authorize.mock.calls[0][2];
  await act(async () => reject(new mfaModule.MfaAdministrationError("unavailable", true)));
  await screen.findByRole("button", { name: "Reconciliar la misma autorización" });
  for (const control of controls) expect(control.disabled).toBe(true);
  await userEvent.click(logout);
  expect(session.logout).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Reconciliar la misma autorización" }));
  expect(mfa.authorize).toHaveBeenCalledTimes(2);
  expect(mfa.authorize.mock.calls[1][2]).toBe(intent);
  if (scenario === "logout after retry 413") {
    await screen.findByText(/El envío anterior pudo aplicarse/);
    expect(logout.disabled).toBe(false);
    const confirm = vi
      .spyOn(window, "confirm")
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true);
    await userEvent.click(logout);
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining("aunque falle el cierre de sesión"),
    );
    expect(session.logout).not.toHaveBeenCalled();
    expect(screen.getByText(intent.operation_id)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Preparar una autorización nueva" })).toBeNull();
    await userEvent.click(logout);
    expect(session.logout).toHaveBeenCalledOnce();
    await screen.findByLabelText("Contraseña");
    expect(screen.queryByText(intent.operation_id)).toBeNull();
    return;
  }
  await screen.findByText(token, { exact: true });
  for (const control of controls) expect(control.disabled).toBe(false);
  if (scenario === "logout") {
    await userEvent.click(logout);
    expect(session.logout).toHaveBeenCalledTimes(1);
    await screen.findByLabelText("Contraseña");
  } else if (scenario === "profile") {
    vi.mocked(identity.context).mockResolvedValueOnce(other);
    await userEvent.selectOptions(selector, other.id);
    expect(identity.context).toHaveBeenCalledTimes(2);
  } else if (scenario === "area") {
    await userEvent.click(area);
    expect(identity.area).toHaveBeenCalledTimes(2);
  } else {
    await userEvent.click(refresh);
    expect(identity.identity).toHaveBeenCalledTimes(2);
  }
  expect(screen.queryByText(token, { exact: true })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cerrar recuperación MFA" })).toBeNull();
});
