// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { type Session, SessionApiError } from "../src/api/session-api";
import { SessionAccess } from "../src/features/identity/SessionAccess";
import type { SessionApi } from "../src/features/identity/use-session-access";

afterEach(cleanup);
const session = (authenticated = false, csrf_token = "synthetic-csrf"): Session => ({
  authenticated,
  csrf_token,
});
function stub(): SessionApi {
  return {
    read: vi.fn().mockResolvedValue(session()),
    login: vi.fn().mockResolvedValue(session(true, "login-token")),
    logout: vi.fn().mockResolvedValue(session(false, "logout-token")),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (value: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function credentials() {
  await screen.findByLabelText("Correo electrónico");
  await userEvent.type(screen.getByLabelText("Correo electrónico"), "synthetic@example.invalid");
  await userEvent.type(screen.getByLabelText("Contraseña"), "synthetic-password");
}
async function submit() {
  await userEvent.click(screen.getByRole("button", { name: "Iniciar sesión" }));
}

it("blocks credentials until a successful bootstrap and reconciles failed reads explicitly", async () => {
  const api = stub();
  const bootstrap = deferred<Session>();
  vi.mocked(api.read).mockReturnValueOnce(bootstrap.promise);
  render(<SessionAccess api={api} />);
  expect(screen.getByRole("status").textContent).toContain("Comprobando");
  // A rendered alert can precede passive effects; flush the owned read first.
  await act(async () => bootstrap.reject(new Error("synthetic-private-message")));
  const alert = screen.getByRole("alert");
  expect(document.activeElement).toBe(alert);
  expect(alert.textContent).not.toContain("synthetic-private-message");
  expect(screen.queryByLabelText("Contraseña")).toBeNull();
  expect(api.read).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión" }));
  await screen.findByLabelText("Contraseña");
  expect(document.activeElement).toBe(screen.getByLabelText("Correo electrónico"));
  expect(api.read).toHaveBeenCalledTimes(2);
  expect(api.login).not.toHaveBeenCalled();
});

it("uses current CSRF, clears secrets, focuses authentication and logs out with rotated CSRF", async () => {
  const api = stub();
  render(<SessionAccess api={api} />);
  await credentials();
  const password = screen.getByLabelText<HTMLInputElement>("Contraseña");
  await submit();
  const heading = await screen.findByRole("heading", { name: "Sesión verificada" });
  expect(document.activeElement).toBe(heading);
  expect(password.value).toBe("");
  expect(api.login).toHaveBeenCalledExactlyOnceWith(
    "synthetic-csrf",
    { email: "synthetic@example.invalid", password: "synthetic-password" },
    expect.any(AbortSignal),
  );
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  await screen.findByLabelText("Contraseña");
  expect(api.logout).toHaveBeenCalledExactlyOnceWith("login-token", expect.any(AbortSignal));
  expect(screen.getByLabelText<HTMLInputElement>("Correo electrónico").value).toBe("");
  expect(document.activeElement).toBe(screen.getByLabelText("Correo electrónico"));
});

it.each(["user@intranet", '"quoted local"@example.invalid'])(
  "lets the backend validate RFC email syntax during login: %s",
  async (email) => {
    const api = stub();
    render(<SessionAccess api={api} />);
    await screen.findByLabelText("Contraseña");
    fireEvent.change(screen.getByLabelText("Correo electrónico"), { target: { value: email } });
    fireEvent.change(screen.getByLabelText("Contraseña"), {
      target: { value: "synthetic-password" },
    });
    expect(
      (screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement).checkValidity(),
    ).toBe(true);
    await submit();
    expect(api.login).toHaveBeenCalledExactlyOnceWith(
      "synthetic-csrf",
      { email, password: "synthetic-password" },
      expect.any(AbortSignal),
    );
  },
);

it.each(["code", "recovery"])("submits just the selected MFA method: %s", async (method) => {
  const api = stub();
  render(<SessionAccess api={api} />);
  await credentials();
  // Switching methods removes the other method's input and its secret.
  await userEvent.selectOptions(screen.getByLabelText("Verificación adicional"), "code");
  await userEvent.type(screen.getByLabelText("Código MFA"), "123456");
  if (method === "recovery") {
    await userEvent.selectOptions(screen.getByLabelText("Verificación adicional"), "recovery");
    expect(screen.queryByLabelText("Código MFA")).toBeNull();
    await userEvent.type(screen.getByLabelText("Código de recuperación"), "synthetic-recovery");
  }
  const secret = screen.getByLabelText<HTMLInputElement>(
    method === "code" ? "Código MFA" : "Código de recuperación",
  );
  await submit();
  await screen.findByRole("heading", { name: "Sesión verificada" });
  expect(secret.value).toBe("");
  expect(vi.mocked(api.login).mock.calls[0][1]).toEqual({
    email: "synthetic@example.invalid",
    password: "synthetic-password",
    ...(method === "code" ? { code: "123456" } : { recovery_code: "synthetic-recovery" }),
  });
});

it.each([
  ["invalid_credentials", "correo o la contraseña"],
  ["mfa_required", "código de verificación válido"],
  ["invalid_code", "código de verificación válido"],
  ["mfa_enrollment_required", "configurar MFA"],
  ["too_many_attempts", "demasiados intentos"],
  ["csrf_mismatch", "sesión cambió"],
  ["access_denied", "datos y permisos"],
] as const)(
  "reconciles %s, safely presents denial and never repeats credentials",
  async (code, notice) => {
    const api = stub();
    vi.mocked(api.read)
      .mockResolvedValueOnce(session())
      .mockResolvedValue(session(false, "new-token"));
    vi.mocked(api.login).mockRejectedValueOnce(
      new SessionApiError("api", false, code === "mfa_enrollment_required" ? 409 : 422, code),
    );
    render(<SessionAccess api={api} />);
    await credentials();
    await submit();
    expect((await screen.findByRole("alert")).textContent).toContain(notice);
    expect(document.activeElement).toBe(screen.getByRole("alert"));
    expect(screen.getByLabelText<HTMLInputElement>("Contraseña").value).toBe("");
    expect(api.login).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenCalledTimes(2);
    await userEvent.type(screen.getByLabelText("Contraseña"), "new-synthetic-password");
    await submit();
    await screen.findByRole("heading", { name: "Sesión verificada" });
    expect(vi.mocked(api.login).mock.calls[1][0]).toBe("new-token");
  },
);

it("blocks subsequent credentials if reconciliation after a known denial fails", async () => {
  const api = stub();
  vi.mocked(api.read).mockResolvedValueOnce(session()).mockRejectedValue(new Error("private"));
  vi.mocked(api.login).mockRejectedValue(new SessionApiError("api", false, 419, "csrf_mismatch"));
  render(<SessionAccess api={api} />);
  await credentials();
  await submit();
  expect((await screen.findByRole("alert")).textContent).toContain("después del rechazo");
  expect(screen.queryByLabelText("Contraseña")).toBeNull();
  expect(api.login).toHaveBeenCalledTimes(1);
});

it.each([new SessionApiError("protocol", true, 200), new Error("private-secret")])(
  "requires manual reconciliation for an uncertain write without any automatic retry",
  async (failure) => {
    const api = stub();
    vi.mocked(api.login).mockRejectedValue(failure);
    render(<SessionAccess api={api} />);
    await credentials();
    await submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("confirmar el resultado");
    expect(alert.textContent).not.toContain("private-secret");
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(api.login).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Contraseña")).toBeNull();
    vi.mocked(api.read).mockResolvedValue(session(true));
    await userEvent.click(screen.getByRole("button", { name: "Verificar sesión" }));
    await screen.findByRole("heading", { name: "Sesión verificada" });
    expect(api.login).toHaveBeenCalledTimes(1);
    expect(api.read).toHaveBeenCalledTimes(2);
  },
);

it("ignores duplicate login/logout submits while owning a pending request", async () => {
  const api = stub();
  const pending = deferred<Session>();
  vi.mocked(api.login).mockReturnValue(pending.promise);
  render(<SessionAccess api={api} />);
  await credentials();
  const form = screen.getByLabelText("Contraseña").closest("form") as HTMLFormElement;
  fireEvent.submit(form);
  fireEvent.submit(form);
  expect(api.login).toHaveBeenCalledTimes(1);
  expect(
    (screen.getByLabelText("Contraseña").closest("fieldset") as HTMLFieldSetElement).disabled,
  ).toBe(true);
  await act(async () => pending.resolve(session(true)));
  const exit = deferred<Session>();
  vi.mocked(api.logout).mockReturnValue(exit.promise);
  fireEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  fireEvent.click(screen.getByRole("button", { name: "Cerrando sesión…" }));
  expect(api.logout).toHaveBeenCalledTimes(1);
  await act(async () => exit.resolve(session()));
});

it("focuses and announces pending login/logout outside disabled and busy controls", async () => {
  const api = stub();
  const pending = deferred<Session>();
  vi.mocked(api.login).mockReturnValue(pending.promise);
  render(<SessionAccess api={api} />);
  await credentials();
  await submit();
  const progress = screen.getByRole("status");
  expect(progress.textContent).toBe("Verificando credenciales…");
  expect(document.activeElement).toBe(progress);
  expect(progress.closest("fieldset, [aria-busy=true]")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("Contraseña").value).toBe("");
  await act(async () => pending.resolve(session(true)));
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Sesión verificada" }));
  const exit = deferred<Session>();
  vi.mocked(api.logout).mockReturnValue(exit.promise);
  await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
  const closing = screen.getByRole("status");
  expect(closing.textContent).toBe("Cerrando sesión…");
  expect(document.activeElement).toBe(closing);
  expect(closing.closest("fieldset, [aria-busy=true]")).toBeNull();
  await act(async () => exit.resolve(session()));
  expect(document.activeElement).toBe(screen.getByLabelText("Correo electrónico"));
});

it("reconciles an uncertain logout without repeating it", async () => {
  const api = stub();
  vi.mocked(api.read).mockResolvedValue(session(true));
  vi.mocked(api.logout).mockRejectedValue(new SessionApiError("unavailable", true));
  render(<SessionAccess api={api} />);
  await userEvent.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
  await screen.findByRole("alert");
  expect(api.read).toHaveBeenCalledTimes(1);
  vi.mocked(api.read).mockResolvedValue(session());
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión" }));
  await screen.findByLabelText("Contraseña");
  expect(api.logout).toHaveBeenCalledTimes(1);
});

it("restores guest form focus after manual reconciliation of an uncertain rejected login", async () => {
  const api = stub();
  vi.mocked(api.login).mockRejectedValue(new SessionApiError("protocol", true, 422));
  render(<SessionAccess api={api} />);
  await credentials();
  await submit();
  await screen.findByRole("alert");
  await userEvent.click(screen.getByRole("button", { name: "Verificar sesión" }));
  await screen.findByLabelText("Contraseña");
  expect(document.activeElement).toBe(screen.getByLabelText("Correo electrónico"));
  expect(api.login).toHaveBeenCalledTimes(1);
  expect(api.read).toHaveBeenCalledTimes(2);
});

it("aborts StrictMode bootstrap and ignores its stale success", async () => {
  const api = stub();
  const old = deferred<Session>();
  vi.mocked(api.read).mockReturnValueOnce(old.promise).mockResolvedValue(session());
  render(
    <StrictMode>
      <SessionAccess api={api} />
    </StrictMode>,
  );
  await screen.findByLabelText("Contraseña");
  expect(vi.mocked(api.read).mock.calls[0][0]?.aborted).toBe(true);
  await act(async () => old.resolve(session(true)));
  expect(screen.queryByRole("button", { name: "Cerrar sesión" })).toBeNull();
  expect(api.read).toHaveBeenCalledTimes(2);
});

it("aborts a write on API replacement and ignores stale failure without losing the new request", async () => {
  const api = stub();
  const old = deferred<Session>();
  vi.mocked(api.login).mockReturnValue(old.promise);
  const { rerender } = render(<SessionAccess api={api} />);
  await credentials();
  await submit();
  const signal = vi.mocked(api.login).mock.calls[0][2];
  const next = stub();
  const fresh = deferred<Session>();
  vi.mocked(next.read).mockReturnValue(fresh.promise);
  rerender(<SessionAccess api={next} />);
  expect(signal?.aborted).toBe(true);
  await act(async () => old.reject(new Error("private")));
  expect(screen.getByRole("status")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => fresh.resolve(session(true)));
  await waitFor(() =>
    expect(screen.getByRole("heading", { name: "Sesión verificada" })).toBeTruthy(),
  );
});

it("aborts owned reads on unmount and never starts a credential request", async () => {
  const api = stub();
  const pending = deferred<Session>();
  vi.mocked(api.read).mockReturnValue(pending.promise);
  const { unmount } = render(<SessionAccess api={api} />);
  unmount();
  expect(vi.mocked(api.read).mock.calls[0][0]?.aborted).toBe(true);
  await act(async () => pending.resolve(session()));
  expect(api.login).not.toHaveBeenCalled();
});
