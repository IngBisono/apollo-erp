import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Enrollment,
  EnrollmentConfirmation,
  EnrollmentCredentials,
} from "../../api/mfa-response";
import { type createSessionApi, SessionApiError } from "../../api/session-api";

export type MfaEnrollmentApi = Pick<
  ReturnType<typeof createSessionApi>,
  "read" | "startEnrollment" | "confirmEnrollment"
>;
type State =
  | { phase: "checking" }
  | { phase: "credentials" | "starting"; csrf: string; notice: string }
  | { phase: "challenge" | "confirming"; challenge: Enrollment; expiresAt: number; notice: string }
  | { phase: "confirmed"; confirmation: EnrollmentConfirmation }
  | { phase: "authenticated" }
  | { phase: "unavailable"; notice: string };

const unknownOutcome =
  "Resultado no verificado. No se repetirá el enrolamiento. Verifica la sesión; si MFA se activó sin recibir los códigos, sigue el procedimiento de recuperación con el administrador.";

export function useMfaEnrollment(api: MfaEnrollmentApi) {
  const [owned, setOwned] = useState<{ api: MfaEnrollmentApi; state: State }>({
    api,
    state: { phase: "checking" },
  });
  const owner = useRef<AbortController | null>(null);
  const state: State = owned.api === api ? owned.state : { phase: "checking" };
  const update = useCallback((next: State) => setOwned({ api, state: next }), [api]);
  const current = useCallback(
    (controller: AbortController) => owner.current === controller && !controller.signal.aborted,
    [],
  );

  const check = useCallback(async () => {
    if (owner.current) return;
    const controller = new AbortController();
    owner.current = controller;
    update({ phase: "checking" });
    try {
      const session = await api.read(controller.signal);
      if (current(controller))
        update(
          session.authenticated
            ? { phase: "authenticated" }
            : { phase: "credentials", csrf: session.csrf_token, notice: "" },
        );
    } catch {
      if (current(controller))
        update({
          phase: "unavailable",
          notice: "No se pudo comprobar la sesión. No se enviarán credenciales hasta verificarla.",
        });
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }, [api, current, update]);

  useEffect(() => {
    void check();
    return () => {
      owner.current?.abort();
      owner.current = null;
    };
  }, [check]);

  const expiresAt =
    state.phase === "challenge" || state.phase === "confirming" ? state.expiresAt : null;
  useEffect(() => {
    if (expiresAt === null || state.phase !== "challenge") return;
    const timer = setTimeout(
      () =>
        update({
          phase: "unavailable",
          notice:
            "El desafío MFA venció. Verifica la sesión antes de iniciar una nueva configuración.",
        }),
      Math.max(0, expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [expiresAt, state.phase, update]);

  async function start(input: EnrollmentCredentials) {
    if (owner.current || state.phase !== "credentials") return;
    const controller = new AbortController();
    owner.current = controller;
    const startedAt = Date.now();
    update({ phase: "starting", csrf: state.csrf, notice: "" });
    try {
      const challenge = await api.startEnrollment(state.csrf, input, controller.signal);
      if (current(controller))
        update({
          phase: "challenge",
          challenge,
          expiresAt: startedAt + challenge.expires_in * 1000,
          notice: "",
        });
    } catch (failure) {
      if (current(controller))
        update({
          phase: "unavailable",
          notice:
            failure instanceof SessionApiError && !failure.uncertain
              ? "No se pudo iniciar MFA. Verifica la sesión y revisa tus credenciales, la elegibilidad de la cuenta o el límite de intentos."
              : unknownOutcome,
        });
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }

  async function confirm(code: string) {
    if (owner.current || state.phase !== "challenge") return;
    if (Date.now() >= state.expiresAt) {
      update({
        phase: "unavailable",
        notice:
          "El desafío MFA venció. Verifica la sesión antes de iniciar una nueva configuración.",
      });
      return;
    }
    const controller = new AbortController();
    owner.current = controller;
    update({ ...state, phase: "confirming", notice: "" });
    try {
      const confirmation = await api.confirmEnrollment(
        state.challenge.csrf_token,
        code,
        controller.signal,
      );
      if (current(controller)) update({ phase: "confirmed", confirmation });
    } catch (failure) {
      if (!current(controller)) return;
      if (
        failure instanceof SessionApiError &&
        !failure.uncertain &&
        failure.code === "invalid_code" &&
        Date.now() < state.expiresAt
      )
        update({
          ...state,
          notice:
            "El código no es válido. Revisa el código actual de tu aplicación y vuelve a introducirlo.",
        });
      else
        update({
          phase: "unavailable",
          notice:
            failure instanceof SessionApiError && !failure.uncertain
              ? "El desafío ya no puede usarse. Verifica la sesión antes de continuar; respeta el límite de intentos."
              : unknownOutcome,
        });
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }

  return { state, check, start, confirm };
}
