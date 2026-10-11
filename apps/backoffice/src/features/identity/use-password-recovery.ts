import { useCallback, useEffect, useRef, useState } from "react";
import { type createSessionApi, SessionApiError } from "../../api/session-api";
import type { PasswordRecoveryLink } from "./password-link";

export type PasswordRecoveryApi = Pick<
  ReturnType<typeof createSessionApi>,
  "read" | "requestPasswordRecovery" | "resetPassword"
>;
type State =
  | { phase: "form"; notice: string; csrf: string }
  | {
      phase:
        | "checking"
        | "submitting"
        | "requested"
        | "reset"
        | "authenticated"
        | "invalid"
        | "unavailable"
        | "uncertain";
      notice: string;
    };

export function usePasswordRecovery(
  api: PasswordRecoveryApi,
  takeLink?: () => PasswordRecoveryLink | null,
) {
  const [owned, setOwned] = useState<{ api: PasswordRecoveryApi; state: State }>({
    api,
    state: { phase: "checking", notice: "" },
  });
  const state: State = owned.api === api ? owned.state : { phase: "checking", notice: "" };
  const owner = useRef<AbortController | null>(null);
  const link = useRef<PasswordRecoveryLink | null>(null);
  const consumed = useRef(false);
  const update = useCallback((next: State) => setOwned({ api, state: next }), [api]);
  const current = useCallback(
    (controller: AbortController) => owner.current === controller && !controller.signal.aborted,
    [],
  );
  const check = useCallback(async () => {
    if (owner.current) return;
    const controller = new AbortController();
    owner.current = controller;
    update({ phase: "checking", notice: "" });
    try {
      const session = await api.read(controller.signal);
      if (!current(controller)) return;
      // StrictMode may retire the first bootstrap; take the fragment only after a live read.
      if (takeLink && !consumed.current) {
        link.current = takeLink();
        consumed.current = true;
      }
      if (session.authenticated) {
        link.current = null;
        update({
          phase: "authenticated",
          notice:
            "Cierra la sesión activa antes de recuperar una cuenta y vuelve a abrir el enlace.",
        });
      } else if (takeLink && !link.current) {
        update({
          phase: "invalid",
          notice: "El enlace no está disponible. Solicita uno nuevo desde el acceso.",
        });
      } else update({ phase: "form", csrf: session.csrf_token, notice: "" });
    } catch {
      if (current(controller))
        update({
          phase: "unavailable",
          notice: "No se pudo comprobar la sesión. No se enviará ningún cambio hasta verificarla.",
        });
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }, [api, current, takeLink, update]);
  useEffect(() => {
    void check();
    return () => {
      owner.current?.abort();
      owner.current = null;
      link.current = null;
    };
  }, [check]);
  useEffect(() => {
    if (!takeLink || state.phase !== "form") return;
    const timer = setTimeout(
      () => {
        link.current = null;
        update({
          phase: "invalid",
          notice: "El enlace dejó de estar disponible. Solicita uno nuevo desde el acceso.",
        });
      },
      60 * 60 * 1000,
    );
    return () => clearTimeout(timer);
  }, [takeLink, state.phase, update]);

  async function submit(
    input: { email: string } | { password: string; password_confirmation: string },
  ) {
    if (owner.current || state.phase !== "form" || !state.csrf) return;
    const controller = new AbortController();
    owner.current = controller;
    const recovery = link.current;
    link.current = null;
    update({ phase: "submitting", notice: "" });
    try {
      if (takeLink) {
        if (!recovery || !("password" in input)) throw new SessionApiError("input", false);
        await api.resetPassword(state.csrf, { ...recovery, ...input }, controller.signal);
      } else {
        if (!("email" in input)) throw new SessionApiError("input", false);
        await api.requestPasswordRecovery(state.csrf, input, controller.signal);
      }
      if (current(controller)) update({ phase: takeLink ? "reset" : "requested", notice: "" });
    } catch (failure) {
      if (current(controller))
        update({
          phase:
            failure instanceof SessionApiError && !failure.uncertain ? "unavailable" : "uncertain",
          notice:
            failure instanceof SessionApiError && !failure.uncertain
              ? failure.code === "too_many_attempts"
                ? "Hay demasiados intentos. Espera antes de volver a solicitar acceso."
                : "No se pudo completar la solicitud. Revisa los datos y la sesión; si el enlace venció, solicita uno nuevo."
              : "No se pudo verificar el resultado. No repitas el cambio. Revisa el correo o intenta iniciar sesión; si necesitas ayuda, contacta al administrador.",
        });
    } finally {
      if (owner.current === controller) owner.current = null;
    }
  }
  return { state, check, submit };
}
