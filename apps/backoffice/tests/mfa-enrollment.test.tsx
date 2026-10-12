// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { Enrollment, EnrollmentConfirmation } from "../src/api/mfa-response";
import { SessionApiError } from "../src/api/session-api";
import { MfaEnrollment } from "../src/features/identity/MfaEnrollment";
import type { MfaEnrollmentApi } from "../src/features/identity/use-mfa-enrollment";

const challenge: Enrollment = {
  authenticated: false,
  csrf_token: "pending-csrf",
  secret: "ABCDEFGHIJKLMNOP",
  expires_in: 300,
};
const codes = Array.from({ length: 8 }, (_, index) => `synthetic-recovery-${index}`);
const confirmation: EnrollmentConfirmation = {
  authenticated: true,
  csrf_token: "completed-csrf",
  recovery_codes: codes,
};
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function stub(): MfaEnrollmentApi {
  return {
    read: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "initial-csrf" }),
    startEnrollment: vi.fn().mockResolvedValue(challenge),
    confirmEnrollment: vi.fn().mockResolvedValue(confirmation),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
async function begin() {
  await screen.findByLabelText("Contraseña");
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "mfa@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "synthetic-password" },
  });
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

it("blocks credentials until bootstrap and focuses explicit recovery from a failed read", async () => {
  const api = stub();
  vi.mocked(api.read).mockRejectedValueOnce(new Error("private-sentinel"));
  render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).not.toContain("private-sentinel");
  // Finding the alert observes the DOM commit, not the subsequent focus effect.
  await waitFor(() => expect(document.activeElement).toBe(alert));
  expect(screen.queryByLabelText("Contraseña")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión MFA" }));
  await screen.findByLabelText("Contraseña");
  expect(api.read).toHaveBeenCalledTimes(2);
  expect(api.startEnrollment).not.toHaveBeenCalled();
});

it("uses rotated CSRF, clears credentials and shows recovery once before explicit acknowledgement", async () => {
  const api = stub();
  const exit = vi.fn();
  render(<MfaEnrollment api={api} onExit={exit} />);
  const password = await screen.findByLabelText<HTMLInputElement>("Contraseña");
  await begin();
  expect(password.value).toBe("");
  expect(api.startEnrollment).toHaveBeenCalledExactlyOnceWith(
    "initial-csrf",
    { email: "mfa@example.invalid", password: "synthetic-password" },
    expect.any(AbortSignal),
  );
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }));
  expect(screen.getByText(challenge.secret).tagName).toBe("CODE");
  const code = screen.getByLabelText<HTMLInputElement>("Código MFA de configuración");
  await confirm();
  expect(code.value).toBe("");
  expect(api.confirmEnrollment).toHaveBeenCalledExactlyOnceWith(
    "pending-csrf",
    "123456",
    expect.any(AbortSignal),
  );
  expect(screen.queryByText(challenge.secret)).toBeNull();
  expect(screen.getByRole("list", { name: "Códigos de recuperación MFA" }).children.length).toBe(8);
  const proceed = screen.getByRole<HTMLButtonElement>("button", { name: "Continuar al acceso" });
  expect(proceed.disabled).toBe(true);
  expect(screen.queryByRole("button", { name: "Volver al acceso" })).toBeNull();
  await userEvent.click(screen.getByLabelText("He guardado los códigos de recuperación"));
  await userEvent.click(proceed);
  expect(exit).toHaveBeenCalledTimes(1);
  expect(api.read).toHaveBeenCalledTimes(1);
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});

it("announces pending work outside disabled controls and refuses duplicate starts/confirms", async () => {
  const api = stub();
  const pending = deferred<Enrollment>();
  vi.mocked(api.startEnrollment).mockReturnValue(pending.promise);
  render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await screen.findByLabelText("Contraseña");
  const form = screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement;
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "mfa@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "synthetic-password" },
  });
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(api.startEnrollment).toHaveBeenCalledTimes(1);
  const progress = screen.getByRole("status");
  expect(document.activeElement).toBe(progress);
  expect(progress.closest("fieldset, [aria-busy=true]")).toBeNull();
  expect(screen.queryByRole("button", { name: "Volver al acceso" })).toBeNull();
  await act(async () => pending.resolve(challenge));
  const completing = deferred<EnrollmentConfirmation>();
  vi.mocked(api.confirmEnrollment).mockReturnValue(completing.promise);
  const codeForm = screen
    .getByLabelText("Código MFA de configuración")
    .closest("form") as HTMLFormElement;
  fireEvent.change(screen.getByLabelText("Código MFA de configuración"), {
    target: { value: "123456" },
  });
  fireEvent.submit(codeForm);
  fireEvent.submit(codeForm);
  expect(api.confirmEnrollment).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("status").textContent).toBe("Confirmando configuración MFA…");
  await act(async () => completing.resolve(confirmation));
});

it("allows correction of a known invalid code without silently replacing the challenge", async () => {
  const api = stub();
  vi.mocked(api.confirmEnrollment).mockRejectedValueOnce(
    new SessionApiError("api", false, 422, "invalid_code"),
  );
  render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  await confirm();
  expect(screen.getByRole("alert").textContent).toContain("código no es válido");
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  expect(screen.getByLabelText<HTMLInputElement>("Código MFA de configuración").value).toBe("");
  expect(screen.getByText(challenge.secret)).toBeTruthy();
  expect(api.startEnrollment).toHaveBeenCalledTimes(1);
  await confirm();
  expect(api.confirmEnrollment).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("list")).toBeTruthy();
});

it.each([
  new SessionApiError("protocol", true, 200),
  new SessionApiError("unavailable", true),
  new SessionApiError("api", false, 409, "enrollment_invalid"),
  new SessionApiError("api", false, 419, "csrf_mismatch"),
  new SessionApiError("api", false, 429, "too_many_attempts"),
])(
  "discards secrets after an unusable or uncertain confirmation without replay %#",
  async (failure) => {
    const api = stub();
    vi.mocked(api.confirmEnrollment).mockRejectedValue(failure);
    render(<MfaEnrollment api={api} onExit={vi.fn()} />);
    await begin();
    await confirm();
    expect(screen.queryByText(challenge.secret)).toBeNull();
    expect(screen.queryByLabelText("Código MFA de configuración")).toBeNull();
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(api.confirmEnrollment).toHaveBeenCalledTimes(1);
    vi.mocked(api.read).mockResolvedValue({ authenticated: true, csrf_token: "server-session" });
    await userEvent.click(screen.getByRole("button", { name: "Verificar sesión MFA" }));
    await screen.findByText(/servidor confirmó una sesión activa/);
    expect(screen.queryByRole("list")).toBeNull();
    expect(api.confirmEnrollment).toHaveBeenCalledTimes(1);
    expect(api.startEnrollment).toHaveBeenCalledTimes(1);
  },
);

it("never automatically repeats a rejected or unknown start", async () => {
  const api = stub();
  vi.mocked(api.startEnrollment).mockRejectedValue(new Error("private-sentinel"));
  render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  expect(screen.getByRole("alert").textContent).toContain("Resultado no verificado");
  expect(screen.getByRole("alert").textContent).not.toContain("private-sentinel");
  expect(screen.queryByLabelText("Contraseña")).toBeNull();
  expect(api.read).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión MFA" }));
  await screen.findByLabelText("Contraseña");
  expect(api.startEnrollment).toHaveBeenCalledTimes(1);
});

it.each(["user@intranet", '"quoted local"@example.invalid'])(
  "does not impose HTML email restrictions before canonical validation: %s",
  async (email) => {
    const api = stub();
    render(<MfaEnrollment api={api} onExit={vi.fn()} />);
    await screen.findByLabelText("Contraseña");
    fireEvent.change(screen.getByLabelText("Correo electrónico"), { target: { value: email } });
    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "synthetic-password" },
    });
    const form = screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement;
    expect(form.checkValidity()).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Iniciar configuración MFA" }));
    expect(api.startEnrollment).toHaveBeenCalledExactlyOnceWith(
      "initial-csrf",
      { email, password: "synthetic-password" },
      expect.any(AbortSignal),
    );
  },
);

it("hides the pending secret before expiry while allowing an authoritative late confirmation", async () => {
  vi.useFakeTimers();
  const api = stub();
  const late = deferred<EnrollmentConfirmation>();
  vi.mocked(api.confirmEnrollment).mockReturnValue(late.promise);
  render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "mfa@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "synthetic-password" },
  });
  await act(async () =>
    fireEvent.submit(screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement),
  );
  await act(async () => vi.advanceTimersByTime(299000));
  await confirm();
  const signal = vi.mocked(api.confirmEnrollment).mock.calls[0][2];
  expect(signal?.aborted).toBe(false);
  expect(screen.queryByText(challenge.secret)).toBeNull();
  await act(async () => vi.advanceTimersByTime(1000));
  expect(signal?.aborted).toBe(false);
  expect(screen.getByRole("status").textContent).toContain("Confirmando");
  expect(screen.queryByText(challenge.secret)).toBeNull();
  expect(screen.queryByLabelText("Código MFA de configuración")).toBeNull();
  await act(async () => late.resolve(confirmation));
  expect(screen.getByRole("list", { name: "Códigos de recuperación MFA" }).children.length).toBe(8);
  expect(api.confirmEnrollment).toHaveBeenCalledTimes(1);
  expect(api.startEnrollment).toHaveBeenCalledTimes(1);
  expect(api.read).toHaveBeenCalledTimes(1);
});

it("retires the secret at expiry and does not send a code after the deadline", async () => {
  vi.useFakeTimers();
  const api = stub();
  render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await act(async () => {});
  fireEvent.change(screen.getByLabelText("Correo electrónico"), {
    target: { value: "mfa@example.invalid" },
  });
  fireEvent.change(screen.getByLabelText("Contraseña"), {
    target: { value: "synthetic-password" },
  });
  await act(async () =>
    fireEvent.submit(screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement),
  );
  const form = screen
    .getByLabelText("Código MFA de configuración")
    .closest("form") as HTMLFormElement;
  await act(async () => vi.advanceTimersByTime(300000));
  expect(screen.getByRole("alert").textContent).toContain("venció");
  expect(screen.queryByText(challenge.secret)).toBeNull();
  fireEvent.submit(form);
  expect(api.confirmEnrollment).not.toHaveBeenCalled();
});

it("ignores a late confirmation after API replacement and aborts the old request", async () => {
  const api = stub();
  const late = deferred<EnrollmentConfirmation>();
  vi.mocked(api.confirmEnrollment).mockReturnValue(late.promise);
  const { rerender } = render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  await confirm();
  const signal = vi.mocked(api.confirmEnrollment).mock.calls[0][2];
  const next = stub();
  rerender(<MfaEnrollment api={next} onExit={vi.fn()} />);
  expect(signal?.aborted).toBe(true);
  expect(screen.queryByText(challenge.secret)).toBeNull();
  await act(async () => late.resolve(confirmation));
  await screen.findByLabelText("Contraseña");
  expect(screen.queryByRole("list")).toBeNull();
});

it("aborts a pending start on unmount and ignores the late secret", async () => {
  const api = stub();
  const late = deferred<Enrollment>();
  vi.mocked(api.startEnrollment).mockReturnValue(late.promise);
  const { unmount } = render(<MfaEnrollment api={api} onExit={vi.fn()} />);
  await begin();
  unmount();
  expect(vi.mocked(api.startEnrollment).mock.calls[0][2]?.aborted).toBe(true);
  await act(async () => late.resolve(challenge));
  expect(screen.queryByText(challenge.secret)).toBeNull();
  expect(api.confirmEnrollment).not.toHaveBeenCalled();
});

it("handles StrictMode bootstrap cancellation without restoring the stale session", async () => {
  const api = stub();
  const late = deferred<{ authenticated: boolean; csrf_token: string }>();
  vi.mocked(api.read).mockReturnValueOnce(late.promise);
  render(
    <StrictMode>
      <MfaEnrollment api={api} onExit={vi.fn()} />
    </StrictMode>,
  );
  await screen.findByLabelText("Contraseña");
  expect(vi.mocked(api.read).mock.calls[0][0]?.aborted).toBe(true);
  await act(async () => late.resolve({ authenticated: true, csrf_token: "stale" }));
  expect(screen.queryByText(/servidor confirmó/)).toBeNull();
});
