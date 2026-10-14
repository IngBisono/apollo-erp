// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { Enrollment, EnrollmentConfirmation } from "../src/api/mfa-response";
import { SessionApiError } from "../src/api/session-api";
import {
  MfaRecoveryEnrollment,
  type MfaRecoveryEnrollmentApi,
} from "../src/features/identity/MfaRecoveryEnrollment";

const token = "a".repeat(64);
const challenge: Enrollment = {
  authenticated: false,
  csrf_token: "pending-csrf",
  secret: "ABCDEFGHIJKLMNOP",
  expires_in: 300,
};
const confirmation: EnrollmentConfirmation = {
  authenticated: true,
  csrf_token: "confirmed-csrf",
  recovery_codes: Array.from({ length: 8 }, (_, index) => `synthetic-recovery-${index}`),
};
function stub() {
  return {
    read: vi
      .fn<MfaRecoveryEnrollmentApi["read"]>()
      .mockResolvedValue({ authenticated: false, csrf_token: "initial-csrf" }),
    startRecoveryEnrollment: vi
      .fn<MfaRecoveryEnrollmentApi["startRecoveryEnrollment"]>()
      .mockResolvedValue(challenge),
    confirmRecoveryEnrollment: vi
      .fn<MfaRecoveryEnrollmentApi["confirmRecoveryEnrollment"]>()
      .mockResolvedValue(confirmation),
  };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  return {
    promise: new Promise<T>((yes) => {
      resolve = yes;
    }),
    resolve: (value: T) => resolve(value),
  };
}
async function begin() {
  await screen.findByLabelText("Contraseña");
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "mfa@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "synthetic-password" },
  });
  fireEvent.change(screen.getByLabelText("Autorización personal"), { target: { value: token } });
  await act(async () =>
    fireEvent.submit(screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement),
  );
}
async function confirm() {
  fireEvent.change(screen.getByLabelText("Código MFA de configuración"), {
    target: { value: "123456" },
  });
  await act(async () =>
    fireEvent.submit(
      screen.getByLabelText("Código MFA de configuración").closest("form") as HTMLFormElement,
    ),
  );
}

it("requires the personally delivered grant without email fallback or authority fields", async () => {
  const api = stub();
  render(<MfaRecoveryEnrollment api={api} onExit={vi.fn()} />);
  const grant = await screen.findByLabelText<HTMLInputElement>("Autorización personal");
  expect(grant.type).toBe("password");
  expect(grant.required).toBe(true);
  expect(grant.autocomplete).toBe("off");
  expect(grant.closest("form")?.checkValidity()).toBe(false);
  expect(screen.getByText(/verificación personal fuera de Apollo/)).toBeTruthy();
  expect(api.startRecoveryEnrollment).not.toHaveBeenCalled();
});

it("clears password/grant before sending, uses recovery operations and shows codes once", async () => {
  const api = stub();
  const exit = vi.fn();
  render(<MfaRecoveryEnrollment api={api} onExit={exit} />);
  const password = await screen.findByLabelText<HTMLInputElement>("Contraseña");
  const grant = screen.getByLabelText<HTMLInputElement>("Autorización personal");
  await begin();
  expect(password.value).toBe("");
  expect(grant.value).toBe("");
  expect(api.startRecoveryEnrollment).toHaveBeenCalledExactlyOnceWith(
    "initial-csrf",
    { email: "mfa@example.invalid", password: "synthetic-password", authorization_token: token },
    expect.any(AbortSignal),
  );
  await confirm();
  expect(api.confirmRecoveryEnrollment).toHaveBeenCalledExactlyOnceWith(
    "pending-csrf",
    "123456",
    expect.any(AbortSignal),
  );
  expect(screen.queryByText(challenge.secret)).toBeNull();
  expect(screen.getByRole("list", { name: "Códigos de recuperación MFA" }).children.length).toBe(8);
  await userEvent.click(screen.getByLabelText("He guardado los códigos de recuperación"));
  await userEvent.click(screen.getByRole("button", { name: "Continuar al acceso" }));
  expect(exit).toHaveBeenCalledTimes(1);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it("does not replay an uncertain start and explains the need for renewed personal authorization", async () => {
  const api = stub();
  api.startRecoveryEnrollment.mockRejectedValue(new SessionApiError("unavailable", true));
  render(<MfaRecoveryEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Resultado no verificado");
  expect(alert.textContent).toContain("nueva autorización personal");
  expect(screen.queryByLabelText("Autorización personal")).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(alert));
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión MFA" }));
  await screen.findByLabelText("Autorización personal");
  expect(api.startRecoveryEnrollment).toHaveBeenCalledTimes(1);
});

it("permits only an explicit correction of a contractual invalid TOTP", async () => {
  const api = stub();
  api.confirmRecoveryEnrollment.mockRejectedValueOnce(
    new SessionApiError("api", false, 422, "invalid_code"),
  );
  render(<MfaRecoveryEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  await confirm();
  expect(screen.getByRole("alert").textContent).toContain("código no es válido");
  expect(screen.getByText(challenge.secret)).toBeTruthy();
  expect(api.confirmRecoveryEnrollment).toHaveBeenCalledTimes(1);
  await confirm();
  expect(api.confirmRecoveryEnrollment).toHaveBeenCalledTimes(2);
  expect(api.startRecoveryEnrollment).toHaveBeenCalledTimes(1);
});

it("retires an expired challenge and asks for a new personally delivered authorization", async () => {
  vi.useFakeTimers();
  const api = stub();
  render(<MfaRecoveryEnrollment api={api} onExit={vi.fn()} />);
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "mfa@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "synthetic-password" },
  });
  fireEvent.change(screen.getByLabelText("Autorización personal"), { target: { value: token } });
  await act(async () =>
    fireEvent.submit(screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement),
  );
  const form = screen
    .getByLabelText("Código MFA de configuración")
    .closest("form") as HTMLFormElement;
  await act(async () => vi.advanceTimersByTime(300000));
  expect(screen.queryByText(challenge.secret)).toBeNull();
  expect(screen.getByRole("alert").textContent).toContain("nueva autorización personal");
  fireEvent.submit(form);
  expect(api.confirmRecoveryEnrollment).not.toHaveBeenCalled();
});

it("ignores late secrets after replacing API ownership and aborts the old request", async () => {
  const api = stub();
  const late = deferred<Enrollment>();
  api.startRecoveryEnrollment.mockReturnValue(late.promise);
  const { rerender } = render(<MfaRecoveryEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  const signal = api.startRecoveryEnrollment.mock.calls[0][2];
  const next = stub();
  rerender(<MfaRecoveryEnrollment api={next} onExit={vi.fn()} />);
  expect(signal?.aborted).toBe(true);
  await act(async () => late.resolve(challenge));
  await screen.findByLabelText("Autorización personal");
  expect(screen.queryByText(challenge.secret)).toBeNull();
  expect(next.confirmRecoveryEnrollment).not.toHaveBeenCalled();
});

it("never repeats a lost confirmation or re-displays recovery codes when checking the session", async () => {
  const api = stub();
  api.confirmRecoveryEnrollment.mockRejectedValue(new SessionApiError("protocol", true, 200));
  render(<MfaRecoveryEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  await confirm();
  expect(screen.queryByText(challenge.secret)).toBeNull();
  api.read.mockResolvedValue({ authenticated: true, csrf_token: "current-session" });
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión MFA" }));
  await screen.findByText(/servidor confirmó una sesión activa/);
  expect(screen.queryByRole("list")).toBeNull();
  expect(api.confirmRecoveryEnrollment).toHaveBeenCalledTimes(1);
  expect(api.startRecoveryEnrollment).toHaveBeenCalledTimes(1);
});
