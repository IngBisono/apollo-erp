// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import type { AdministrationWritesApi } from "../src/api/administration-write-api";
import type { IdentityApi } from "../src/api/identity-api";
import * as mfaModule from "../src/api/mfa-administration-api";
import { MembershipContextAccess } from "../src/features/identity/MembershipContextAccess";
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

it("retains the same MFA intent while profile, refresh and area controls are blocked", async () => {
  const other = {
    ...administrator,
    id: "52345678-1234-1234-1234-123456789abc",
    label: "Otro perfil",
  };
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
    status: vi.fn().mockResolvedValue({ user_id: 2, revision: 3, pending: false }),
    authorize: vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue({
        user_id: 2,
        revision: 4,
        authorization_token: null,
        replayed: true,
        expires_at: new Date(Date.now() + 600000).toISOString().replace(/(\.\d{3})Z$/, "$1000Z"),
      }),
  };
  vi.spyOn(mfaModule, "createMfaAdministrationApi").mockReturnValue(mfa);
  render(
    <MembershipContextAccess
      api={identity}
      administrationApi={queries}
      administrationWrites={{ invite: vi.fn(), create: vi.fn(), revise: vi.fn() }}
      csrf="csrf"
    />,
  );
  const selector = (await screen.findByLabelText("Perfil disponible")) as HTMLSelectElement;
  await userEvent.selectOptions(selector, administrator.id);
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await userEvent.click(
    await screen.findByRole("button", { name: /^Autorizar recuperación MFA de other@/ }),
  );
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
  const refresh = screen.getByRole("button", { name: "Actualizar perfiles" }) as HTMLButtonElement;
  const area = screen.getByRole("button", { name: "Administración" }) as HTMLButtonElement;
  for (const control of [selector, refresh, area]) expect(control.disabled).toBe(true);
  fireEvent.change(selector, { target: { value: other.id } });
  await userEvent.click(refresh);
  await userEvent.click(area);
  expect(identity.identity).toHaveBeenCalledTimes(1);
  expect(identity.context).toHaveBeenCalledTimes(1);
  expect(identity.area).toHaveBeenCalledTimes(1);
  const intent = mfa.authorize.mock.calls[0][2];
  await act(async () => reject(new mfaModule.MfaAdministrationError("unavailable", true)));
  await screen.findByRole("button", { name: "Reconciliar la misma autorización" });
  for (const control of [selector, refresh, area]) expect(control.disabled).toBe(true);
  await userEvent.click(screen.getByRole("button", { name: "Reconciliar la misma autorización" }));
  await screen.findByText(/Resultado reconciliado/);
  expect(mfa.authorize).toHaveBeenCalledTimes(2);
  expect(mfa.authorize.mock.calls[1][2]).toBe(intent);
  for (const control of [selector, refresh, area]) expect(control.disabled).toBe(false);
});
