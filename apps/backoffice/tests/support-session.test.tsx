// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import { AdministrationWriteError } from "../src/api/administration-write-api";
import type { IdentityApi } from "../src/api/identity-api";
import * as mfaModule from "../src/api/mfa-administration-api";
import type { SupportApi } from "../src/api/support-api";
import { SessionAccess } from "../src/features/identity/SessionAccess";
import { administrator, concession } from "./administration-editor-fixture";
import { emptySupportPage, supportIdentity, supportRow, supportSnapshot } from "./support-fixture";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((done) => {
    release = done;
  });
  return { promise, release };
}
function setup(
  row = supportRow,
  business = false,
  extra: (typeof supportRow)[] = [],
  gate?: Promise<void>,
) {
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
    directory: vi.fn().mockImplementation(async () => {
      await gate;
      return {
        ...empty,
        data: business
          ? [
              {
                ...concession,
                user_id: 3,
                user: { name: "Business", email: "business@example.invalid", active: true },
              },
            ]
          : [],
      };
    }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  const support: SupportApi = {
    identity: vi.fn().mockResolvedValue(supportIdentity),
    directory: vi.fn().mockResolvedValue({ ...emptySupportPage, data: [row, ...extra] }),
    history: vi.fn().mockResolvedValue(emptySupportPage),
    create: vi.fn().mockResolvedValue(supportSnapshot),
    revise: vi.fn().mockResolvedValue(supportSnapshot),
    invite: vi.fn().mockResolvedValue(supportSnapshot),
  };
  const mfa = {
    status: vi.fn().mockResolvedValue({ user_id: 2, revision: 3, pending: false }),
    authorize: vi.fn(),
  };
  vi.spyOn(mfaModule, "createMfaAdministrationApi").mockReturnValue(mfa);
  const session = {
    read: vi.fn().mockResolvedValue({ authenticated: true, csrf_token: "csrf" }),
    login: vi.fn(),
    logout: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "rotated" }),
  };
  render(
    <SessionAccess
      api={session}
      identityApi={identity}
      administrationApi={queries}
      administrationWrites={{ invite: vi.fn(), create: vi.fn(), revise: vi.fn() }}
      supportApi={support}
    />,
  );
  return { support, mfa, session, queries };
}
async function openAdministration() {
  await userEvent.selectOptions(
    await screen.findByLabelText("Perfil disponible"),
    administrator.id,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
}
it("blocks switching to technical support while a support write is uncertain", async () => {
  const { support } = setup();
  vi.mocked(support.invite).mockRejectedValue(new AdministrationWriteError("unavailable", true));
  await openAdministration();
  await userEvent.click(await screen.findByRole("button", { name: "Invitar cuenta de soporte" }));
  await userEvent.type(screen.getByLabelText("Nombre de la cuenta técnica"), "Cuenta sintética");
  await userEvent.type(
    screen.getByLabelText("Correo de invitación técnica"),
    "support@example.invalid",
  );
  await userEvent.type(screen.getByLabelText("Ticket de soporte"), "SUPPORT-42");
  fireEvent.change(screen.getByLabelText("Fin obligatorio del soporte"), {
    target: { value: "2099-10-27T09:00:00" },
  });
  await userEvent.type(
    screen.getByLabelText("Motivo y constancia de aprobación personal"),
    "Identidad y aprobación verificadas personalmente",
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar soporte antes de confirmar" }));
  await userEvent.click(await screen.findByRole("button", { name: "Confirmar cambio de soporte" }));
  await screen.findByRole("button", { name: "Reintentar la misma operación de soporte" });
  const mode = screen.getByRole("button", { name: "Soporte técnico" }) as HTMLButtonElement;
  expect(mode.disabled).toBe(true);
  expect(mode.getAttribute("aria-describedby")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Áreas de trabajo" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect((screen.getByLabelText("Perfil disponible") as HTMLSelectElement).disabled).toBe(true);
  fireEvent.click(mode);
  expect(screen.getByText("Operación")).toBeTruthy();
  // Resolving the retry releases the guard.
  vi.mocked(support.invite).mockResolvedValue(supportSnapshot);
  await userEvent.click(
    screen.getByRole("button", { name: "Reintentar la misma operación de soporte" }),
  );
  await waitFor(() => expect(mode.disabled).toBe(false));
});
it("offers MFA recovery on eligible support rows through the existing flow", async () => {
  const { mfa } = setup();
  await openAdministration();
  await userEvent.click(
    await screen.findByRole("button", {
      name: /^Autorizar recuperación MFA de support@example.invalid/,
    }),
  );
  await screen.findByRole("heading", { name: "Autorizar recuperación MFA" });
  await waitFor(() => expect(mfa.status).toHaveBeenCalledTimes(1));
  expect(mfa.status.mock.calls[0][1]).toBe(2);
});
it.each([
  ["own account", { ...supportRow, user_id: 1 }],
  ["inactive account", { ...supportRow, user: { ...supportRow.user, active: false } }],
  ["revoked grant", { ...supportRow, active: false }],
  ["expired grant", { ...supportRow, ends_at: "2020-01-01T00:00:00+00:00" }],
])("does not offer MFA recovery for a support row of an %s", async (_name, row) => {
  setup(row);
  await openAdministration();
  await screen.findByText(row.support_ticket);
  expect(screen.queryByRole("button", { name: /^Autorizar recuperación MFA/ })).toBeNull();
});
it("keeps the support editor and MFA recovery mutually exclusive", async () => {
  setup(supportRow, true);
  await openAdministration();
  const recover = await screen.findByRole("button", {
    name: /^Autorizar recuperación MFA de support@example.invalid/,
  });
  // Editor open: no recovery action anywhere, with an explanation.
  await userEvent.click(screen.getByRole("button", { name: "Invitar cuenta de soporte" }));
  expect(screen.queryByRole("button", { name: /^Autorizar recuperación MFA/ })).toBeNull();
  expect(screen.getByText(/Cierra el cambio de soporte antes de autorizar/)).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Cancelar edición de soporte" }));
  expect(screen.queryByText(/Cierra el cambio de soporte antes de autorizar/)).toBeNull();
  // Recovery open: support grant changes are disabled and explained.
  await userEvent.click(
    await screen.findByRole("button", {
      name: /^Autorizar recuperación MFA de support@example.invalid/,
    }),
  );
  await screen.findByRole("heading", { name: "Autorizar recuperación MFA" });
  expect(recover.isConnected).toBe(false);
  for (const name of [
    "Invitar cuenta de soporte",
    "Conceder soporte a cuenta existente",
    /^Revisar soporte/,
  ]) {
    const button = screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-describedby")).toBeTruthy();
  }
  expect(screen.getByText(/Cierra la recuperación MFA antes de cambiar/)).toBeTruthy();
});
it("announces an expired support grant and keeps focus on the refresh control", async () => {
  const now = Date.now();
  const gate = deferred();
  const { queries } = setup(
    { ...supportRow, ends_at: new Date(now + 60000).toISOString() },
    false,
    [],
    gate.promise,
  );
  await openAdministration();
  const recover = await screen.findByRole("button", {
    name: /^Autorizar recuperación MFA de support@example.invalid/,
  });
  // The business directory request is still pending while focus moves.
  expect(queries.directory).toHaveBeenCalledTimes(1);
  recover.focus();
  vi.spyOn(Date, "now").mockReturnValue(now + 120000);
  fireEvent.click(recover);
  const refresh = screen.getByRole("button", { name: "Actualizar directorio de soporte" });
  expect(document.activeElement).toBe(refresh);
  await act(async () => gate.release());
  await screen.findByRole("heading", { name: /Directorio de membresías · Página 1/ });
  expect(document.activeElement).toBe(refresh);
  expect(screen.getByText(/La concesión de soporte SUPPORT-42 .* ya no está vigente/)).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Autorizar recuperación MFA" })).toBeNull();
});
it("announces each successive support expiry on the same page", async () => {
  const now = Date.now();
  const first = { ...supportRow, ends_at: new Date(now + 60000).toISOString() };
  const second = {
    ...supportRow,
    id: "52345678-1234-1234-1234-123456789abc",
    user_id: 5,
    support_ticket: "SUPPORT-77",
    ends_at: new Date(now + 90000).toISOString(),
    user: { name: "Segundo técnico", email: "second@example.invalid", active: true },
  };
  setup(first, false, [second]);
  await openAdministration();
  const one = await screen.findByRole("button", {
    name: /^Autorizar recuperación MFA de support@example.invalid/,
  });
  const two = await screen.findByRole("button", {
    name: /^Autorizar recuperación MFA de second@example.invalid/,
  });
  const date = vi.spyOn(Date, "now").mockReturnValue(now + 70000);
  fireEvent.click(one);
  await screen.findByText(/SUPPORT-42 de .* ya no está vigente/);
  date.mockReturnValue(now + 100000);
  fireEvent.click(two);
  await screen.findByText(/SUPPORT-77 de Segundo técnico .* ya no está vigente/);
  expect(screen.queryByText(/SUPPORT-42 de .* ya no está vigente/)).toBeNull();
});
it("requires explicit confirmation to log out during an uncertain support write", async () => {
  const { support, session } = setup();
  vi.mocked(support.invite).mockRejectedValue(new AdministrationWriteError("unavailable", true));
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  await openAdministration();
  await userEvent.click(await screen.findByRole("button", { name: "Invitar cuenta de soporte" }));
  await userEvent.type(screen.getByLabelText("Nombre de la cuenta técnica"), "Cuenta sintética");
  await userEvent.type(
    screen.getByLabelText("Correo de invitación técnica"),
    "support@example.invalid",
  );
  await userEvent.type(screen.getByLabelText("Ticket de soporte"), "SUPPORT-42");
  fireEvent.change(screen.getByLabelText("Fin obligatorio del soporte"), {
    target: { value: "2099-10-27T09:00:00" },
  });
  await userEvent.type(
    screen.getByLabelText("Motivo y constancia de aprobación personal"),
    "Identidad y aprobación verificadas personalmente",
  );
  await userEvent.click(screen.getByRole("button", { name: "Revisar soporte antes de confirmar" }));
  await userEvent.click(await screen.findByRole("button", { name: "Confirmar cambio de soporte" }));
  await screen.findByRole("button", { name: "Reintentar la misma operación de soporte" });
  const logout = screen.getByRole("button", { name: "Cerrar sesión" });
  await userEvent.click(logout);
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0][0]).toMatch(/pudo haberse aplicado.*directorio/);
  expect(screen.getByText("Operación")).toBeTruthy();
  expect(session.logout).not.toHaveBeenCalled();
  await userEvent.click(logout);
  expect(confirm).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(session.logout).toHaveBeenCalledTimes(1));
});
it("announces successive expiries of grants that share account and ticket", async () => {
  const now = Date.now();
  const first = { ...supportRow, ends_at: new Date(now + 60000).toISOString() };
  const second = {
    ...supportRow,
    id: "62345678-1234-1234-1234-123456789abc",
    ends_at: new Date(now + 90000).toISOString(),
  };
  setup(first, false, [second]);
  await openAdministration();
  const buttons = await screen.findAllByRole("button", {
    name: /^Autorizar recuperación MFA de support@example.invalid/,
  });
  expect(buttons).toHaveLength(2);
  const date = vi.spyOn(Date, "now").mockReturnValue(now + 70000);
  fireEvent.click(buttons[0]);
  const live = () =>
    screen.getByText(/ya no está vigente/).closest("[aria-live]")?.textContent ?? "";
  await waitFor(() => expect(live()).toContain(first.id));
  const before = live();
  date.mockReturnValue(now + 100000);
  fireEvent.click(buttons[1]);
  await waitFor(() => expect(live()).toContain(second.id));
  expect(live()).not.toBe(before);
});
it("does not let a late business directory load steal focus from the support refresh control", async () => {
  const gate = deferred();
  const { queries } = setup(supportRow, false, [], gate.promise);
  await openAdministration();
  const refresh = await screen.findByRole("button", { name: "Actualizar directorio de soporte" });
  // Focus moves while the business directory request is pending, then it resolves.
  expect(queries.directory).toHaveBeenCalledTimes(1);
  refresh.focus();
  expect(document.activeElement).toBe(refresh);
  await act(async () => gate.release());
  await waitFor(() => expect(screen.queryByText("Cargando consulta administrativa…")).toBeNull());
  expect(document.activeElement).toBe(refresh);
});
