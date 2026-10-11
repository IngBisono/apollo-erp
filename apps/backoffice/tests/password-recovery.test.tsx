// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { SessionApiError } from "../src/api/session-api";
import { PasswordRecovery } from "../src/features/identity/PasswordRecovery";
import type { PasswordRecoveryApi } from "../src/features/identity/use-password-recovery";

afterEach(cleanup);
const link = { email: "synthetic@example.invalid", token: "a".repeat(64) };
const password = "synthetic-password";
function stub(): PasswordRecoveryApi {
  return {
    read: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "csrf" }),
    requestPasswordRecovery: vi.fn().mockResolvedValue({ status: "reset_link_requested" }),
    resetPassword: vi.fn().mockResolvedValue({ status: "password_reset", csrf_token: "new-csrf" }),
  };
}
async function fillReset(value = password, confirmation = value) {
  const field = await screen.findByLabelText<HTMLInputElement>("Nueva contraseña");
  const repeat = screen.getByLabelText<HTMLInputElement>("Confirmar nueva contraseña");
  fireEvent.change(field, { target: { value } });
  fireEvent.change(repeat, { target: { value: confirmation } });
  await act(() => fireEvent.submit(field.closest("form") as HTMLFormElement));
  return { field, repeat };
}
it("requires bootstrap before presenting either form and offers safe retry after a read failure", async () => {
  const api = stub();
  vi.mocked(api.read).mockRejectedValueOnce(new Error(link.token));
  render(<PasswordRecovery api={api} onExit={vi.fn()} />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).not.toContain(link.token);
  await waitFor(() => expect(document.activeElement).toBe(alert));
  expect(screen.queryByLabelText("Correo electrónico de acceso")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión de recuperación" }));
  await screen.findByLabelText("Correo electrónico de acceso");
  expect(api.read).toHaveBeenCalledTimes(2);
  expect(api.requestPasswordRecovery).not.toHaveBeenCalled();
});
it("submits the email without showing account existence and navigates only on explicit exit", async () => {
  const api = stub();
  const exit = vi.fn();
  render(<PasswordRecovery api={api} onExit={exit} />);
  fireEvent.change(await screen.findByLabelText("Correo electrónico de acceso"), {
    target: { value: link.email },
  });
  await userEvent.click(screen.getByRole("button", { name: "Solicitar enlace" }));
  expect(screen.getByRole("status").textContent).toContain("no confirma si la cuenta existe");
  expect(api.requestPasswordRecovery).toHaveBeenCalledExactlyOnceWith(
    "csrf",
    { email: link.email },
    expect.any(AbortSignal),
  );
  expect(exit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Volver al acceso" }));
  expect(exit).toHaveBeenCalledTimes(1);
});
it("clears both password fields before dispatch and never displays the token or logs in", async () => {
  const api = stub();
  const exit = vi.fn();
  let resolve!: (value: { status: "password_reset"; csrf_token: string }) => void;
  vi.mocked(api.resetPassword).mockReturnValue(
    new Promise((yes) => {
      resolve = yes;
    }),
  );
  render(<PasswordRecovery api={api} takeLink={() => link} onExit={exit} />);
  const fields = await fillReset();
  expect(fields.field.value).toBe("");
  expect(fields.repeat.value).toBe("");
  expect(
    screen.getByRole("button", { name: "Cambiar contraseña" }).closest("fieldset")?.disabled,
  ).toBe(true);
  expect(screen.queryByRole("button", { name: "Volver al acceso" })).toBeNull();
  expect(document.body.textContent).not.toContain(link.token);
  expect(document.body.textContent).not.toContain(link.email);
  await act(() => resolve({ status: "password_reset", csrf_token: "new-csrf" }));
  expect(screen.getByRole("status").textContent).toContain("La contraseña fue cambiada");
  expect(screen.queryByLabelText("Nueva contraseña")).toBeNull();
  expect(exit).not.toHaveBeenCalled();
  expect(api.resetPassword).toHaveBeenCalledExactlyOnceWith(
    "csrf",
    { ...link, password, password_confirmation: password },
    expect.any(AbortSignal),
  );
});
it.each([
  ["short", "short"],
  [password, "different"],
  ["😀".repeat(19), "😀".repeat(19)],
])(
  "shows a focused local validation error and clears credentials without using the token: %#",
  async (value, confirmation) => {
    const api = stub();
    render(<PasswordRecovery api={api} takeLink={() => link} onExit={vi.fn()} />);
    const fields = await fillReset(value, confirmation);
    expect(document.activeElement).toBe(screen.getByRole("alert"));
    expect(fields.field.value).toBe("");
    expect(fields.repeat.value).toBe("");
    expect(api.resetPassword).not.toHaveBeenCalled();
    await fillReset();
    expect(api.resetPassword).toHaveBeenCalledTimes(1);
  },
);
it("does not expose form or retry after a reset with uncertain result", async () => {
  const api = stub();
  vi.mocked(api.resetPassword).mockRejectedValue(new SessionApiError("protocol", true));
  render(<PasswordRecovery api={api} takeLink={() => link} onExit={vi.fn()} />);
  await fillReset();
  expect(screen.getByRole("alert").textContent).toContain("No repitas el cambio");
  expect(screen.queryByRole("button", { name: "Cambiar contraseña" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Verificar sesión de recuperación" })).toBeNull();
  expect(api.resetPassword).toHaveBeenCalledTimes(1);
});
it.each(["authenticated", "missing-link"])("withholds the reset form for %s", async (mode) => {
  const api = stub();
  if (mode === "authenticated")
    vi.mocked(api.read).mockResolvedValue({ authenticated: true, csrf_token: "csrf" });
  render(
    <PasswordRecovery
      api={api}
      takeLink={() => (mode === "missing-link" ? null : link)}
      onExit={vi.fn()}
    />,
  );
  await screen.findByRole("alert");
  expect(screen.queryByLabelText("Nueva contraseña")).toBeNull();
  expect(api.resetPassword).not.toHaveBeenCalled();
});
