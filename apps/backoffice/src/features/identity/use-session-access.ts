import { useCallback, useEffect, useRef, useState } from "react";
import {
  type createSessionApi,
  type LoginInput,
  type Session,
  SessionApiError,
} from "../../api/session-api";

export type SessionApi = Pick<ReturnType<typeof createSessionApi>, "read" | "login" | "logout">;
type State =
  | { phase: "checking"; session: null; notice: string }
  | { phase: "ready" | "submitting"; session: Session; notice: string }
  | { phase: "unavailable"; session: null; notice: string };

function denial(failure: SessionApiError) {
  switch (failure.code) {
    case "invalid_credentials":
      return "No se pudo verificar el correo o la contraseña.";
    case "mfa_required":
    case "invalid_code":
      return "Se requiere un código de verificación válido. Puedes usar un código de recuperación.";
    case "mfa_enrollment_required":
      return "Esta cuenta requiere configurar MFA antes de acceder. Usa la opción de configuración y vuelve a verificar tus credenciales.";
    case "too_many_attempts":
      return "Hay demasiados intentos. Espera antes de volver a iniciar sesión.";
    case "csrf_mismatch":
      return "La sesión cambió. Vuelve a ingresar tus credenciales.";
    default:
      return "No se pudo completar la acción. Verifica tus datos y permisos antes de continuar.";
  }
}

export function useSessionAccess(api: SessionApi) {
  const [state, setState] = useState<State>({ phase: "checking", session: null, notice: "" });
  const owner = useRef<AbortController | null>(null);
  const current = useCallback(
    (controller: AbortController) => owner.current === controller && !controller.signal.aborted,
    [],
  );

  const check = useCallback(async () => {
    if (owner.current) return;
    const controller = new AbortController();
    owner.current = controller;
    setState({ phase: "checking", session: null, notice: "" });
    try {
      const session = await api.read(controller.signal);
      if (current(controller)) setState({ phase: "ready", session, notice: "" });
    } catch {
      if (current(controller))
        setState({
          phase: "unavailable",
          session: null,
          notice: "No se pudo comprobar la sesión. No se enviarán credenciales hasta verificarla.",
        });
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }, [api, current]);

  useEffect(() => {
    void check();
    return () => {
      owner.current?.abort();
      owner.current = null;
    };
  }, [check]);

  async function write(operation: (session: Session, signal: AbortSignal) => Promise<Session>) {
    if (owner.current || state.phase !== "ready") return;
    const controller = new AbortController();
    owner.current = controller;
    setState({ phase: "submitting", session: state.session, notice: "" });
    try {
      const session = await operation(state.session, controller.signal);
      if (current(controller)) setState({ phase: "ready", session, notice: "" });
    } catch (failure) {
      if (!current(controller)) return;
      // An unknown write is not a failed write. Explicit reconciliation only, never a retry.
      if (!(failure instanceof SessionApiError) || failure.uncertain) {
        setState({
          phase: "unavailable",
          session: null,
          notice:
            "No se pudo confirmar el resultado. Verifica la sesión antes de repetir la acción.",
        });
        return;
      }
      try {
        const session = await api.read(controller.signal);
        if (current(controller)) setState({ phase: "ready", session, notice: denial(failure) });
      } catch {
        if (current(controller))
          setState({
            phase: "unavailable",
            session: null,
            notice:
              "No se pudo actualizar la sesión después del rechazo. Verifícala antes de continuar.",
          });
      }
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }

  return {
    state,
    check,
    login: (input: LoginInput) =>
      write((session, signal) => api.login(session.csrf_token, input, signal)),
    logout: () => write((session, signal) => api.logout(session.csrf_token, signal)),
  };
}
