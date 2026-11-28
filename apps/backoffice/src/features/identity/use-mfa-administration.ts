import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IdentityApiError } from "../../api/identity-api";
import type { Membership } from "../../api/identity-response";
import {
  type MfaAdministrationApi,
  MfaAdministrationError,
  type MfaRecoveryAuthorization,
  type MfaRecoveryAuthorizationInput,
  type MfaRecoveryState,
} from "../../api/mfa-administration-api";
import {
  isMfaRecoveryAuthorizationInput,
  mfaRecoveryAuthorizationResponse,
  mfaRecoveryStateResponse,
} from "../../api/mfa-administration-response";

export type MfaRecoveryTarget = { user_id: number; name: string; email: string };
type State =
  | { phase: "loading" | "unavailable"; notice: string }
  | { phase: "form"; status: MfaRecoveryState; notice: string }
  | {
      phase: "review" | "submitting" | "uncertain" | "rejected";
      intent: MfaRecoveryAuthorizationInput;
      notice: string;
    }
  | {
      phase: "receipt";
      receipt: MfaRecoveryAuthorization;
      deadline: number;
      monotonic: number;
      notice: string;
    };
const loading: State = { phase: "loading", notice: "Consultando estado MFA…" };

export function useMfaAdministration(
  api: MfaAdministrationApi,
  actor: Membership,
  csrf: string,
  target: MfaRecoveryTarget,
  allowed: boolean,
  onFailure: (error: unknown) => void,
  verifyAccess: (signal: AbortSignal) => Promise<void>,
  onCriticalChange?: (critical: boolean) => void,
) {
  const fingerprint = JSON.stringify([actor, csrf, target, allowed]);
  const owner = useMemo(
    () => ({
      api,
      actor: structuredClone(actor),
      csrf,
      target: { ...target },
      allowed,
      fingerprint,
    }),
    [api, actor, csrf, target, allowed, fingerprint],
  );
  const latest = useRef(owner);
  latest.current = owner;
  const failure = useRef(onFailure);
  failure.current = onFailure;
  const critical = useRef(onCriticalChange);
  critical.current = onCriticalChange;
  const [owned, setOwned] = useState({ owner, state: loading });
  const state = owned.owner === owner ? owned.state : loading;
  const currentState = useRef({ owner, state });
  currentState.current = { owner, state };
  const request = useRef<{ owner: typeof owner; controller: AbortController } | null>(null);
  const update = useCallback(
    (next: State) => {
      if (latest.current !== owner) return;
      currentState.current = { owner, state: next };
      // Block outer context actions synchronously, before dispatching the POST.
      critical.current?.(next.phase === "submitting" || next.phase === "uncertain");
      setOwned({ owner, state: next });
    },
    [owner],
  );
  const current = useCallback(
    (controller: AbortController) =>
      latest.current === owner &&
      request.current?.controller === controller &&
      !controller.signal.aborted,
    [owner],
  );
  const deny = useCallback(
    async (error: unknown, controller: AbortController) => {
      if (!(error instanceof IdentityApiError || error instanceof MfaAdministrationError))
        return false;
      if (error instanceof MfaAdministrationError && error.uncertain) return false;
      if (![401, 403, 419].includes(error.status ?? 0)) return false;

      let cause: unknown = error;
      if (error.kind === "api" && error.status === 403 && error.code === "access_denied") {
        // The directory checks the actor's mandate without consulting this target.
        try {
          await verifyAccess(controller.signal);
          if (current(controller))
            update({
              phase: "unavailable",
              notice: "No se puede autorizar la recuperación MFA de esta cuenta.",
            });
          return true;
        } catch (denial) {
          cause = denial;
        }
      }
      if (current(controller)) {
        update({
          phase: "unavailable",
          notice: "La autorización ya no está disponible. Actualiza los perfiles.",
        });
        failure.current(cause);
      }
      return true;
    },
    [current, update, verifyAccess],
  );
  const load = useCallback(async () => {
    if (!owner.allowed || request.current?.owner === owner) return;
    const controller = new AbortController();
    request.current = { owner, controller };
    update(loading);
    try {
      const result = await api.status(owner.actor, owner.target.user_id, controller.signal);
      if (!current(controller)) return;
      const status = mfaRecoveryStateResponse({ data: result }, owner.target.user_id);
      if (!status) throw new IdentityApiError("protocol");
      update({ phase: "form", status: Object.freeze({ ...status }), notice: "" });
    } catch (error) {
      if (current(controller) && !(await deny(error, controller)) && current(controller))
        update({
          phase: "unavailable",
          notice: "No se pudo consultar el estado MFA. No se ha enviado una autorización.",
        });
    } finally {
      if (request.current?.controller === controller) request.current = null;
    }
  }, [api, owner, update, current, deny]);
  useEffect(() => {
    void load();
    return () => {
      critical.current?.(false);
      if (request.current?.owner === owner) {
        request.current.controller.abort();
        request.current = null;
      }
    };
  }, [load, owner]);

  function prepare(fields: FormData) {
    const active = currentState.current;
    if (active.owner !== owner || active.state.phase !== "form" || request.current) return;
    const intent = {
      operation_id: "00000000-0000-0000-0000-000000000000",
      user_id: owner.target.user_id,
      expected_revision: active.state.status.revision,
      reason: fields.get("reason"),
      evidence_reference: fields.get("evidence_reference"),
    };
    if (fields.get("verified") !== "on" || !isMfaRecoveryAuthorizationInput(intent)) {
      update({
        ...active.state,
        notice:
          "Revisa la constancia: motivo de hasta 2000 bytes y referencia de hasta 200 bytes, sin espacios al inicio o final. La referencia no admite controles; el motivo no admite NUL. Confirma la verificación personal.",
      });
      return;
    }
    // Allocate an operation only for a valid, newly reviewed human intention.
    update({
      phase: "review",
      intent: Object.freeze({ ...intent, operation_id: crypto.randomUUID() }),
      notice: "Revisa la intención. Todavía no se ha autorizado la recuperación.",
    });
  }
  async function confirm() {
    const active = currentState.current;
    if (
      active.owner !== owner ||
      !["review", "uncertain"].includes(active.state.phase) ||
      !("intent" in active.state) ||
      request.current
    )
      return;
    const intent = active.state.intent;
    const controller = new AbortController();
    request.current = { owner, controller };
    update({ phase: "submitting", intent, notice: "Enviando autorización MFA…" });
    try {
      const result = await api.authorize(owner.actor, owner.csrf, intent, controller.signal);
      if (!current(controller)) return;
      const receipt = mfaRecoveryAuthorizationResponse({ data: result }, intent);
      if (!receipt) throw new MfaAdministrationError("protocol", true);
      const remaining = Math.min(600000, Math.max(0, Date.parse(receipt.expires_at) - Date.now()));
      update({
        phase: "receipt",
        receipt: Object.freeze({
          ...receipt,
          authorization_token:
            remaining > 0 && document.visibilityState === "visible"
              ? receipt.authorization_token
              : null,
        }),
        deadline: Date.now() + remaining,
        monotonic: performance.now() + remaining,
        notice: receipt.replayed
          ? "Resultado reconciliado. El replay no recupera el secreto ni emite otra autorización."
          : "Autorización confirmada. Entrega personalmente el código vigente; no se envía por correo.",
      });
    } catch (error) {
      if (!current(controller) || (await deny(error, controller)) || !current(controller)) return;
      const uncertain = !(error instanceof MfaAdministrationError) || error.uncertain;
      update({
        phase: uncertain ? "uncertain" : "rejected",
        intent,
        notice: uncertain
          ? error instanceof MfaAdministrationError && error.status === 429
            ? "Resultado no verificado. Espera a que pase el límite de solicitudes y reconcilia esta misma autorización."
            : "Resultado no verificado: pudo aplicarse. No prepares otra autorización. Reconcilia explícitamente esta misma intención; no recuperarás el secreto por replay."
          : error instanceof MfaAdministrationError && error.status === 409
            ? "Conflicto de revisión. Consulta el estado actual y renueva la constancia antes de preparar otra intención. No se ajustará la revisión automáticamente."
            : "Autorización rechazada. Consulta el estado actual y renueva la constancia antes de preparar otra intención.",
      });
    } finally {
      if (request.current?.controller === controller) request.current = null;
    }
  }
  const receipt = state.phase === "receipt" ? state : null;
  const withdraw = useCallback(() => {
    const active = currentState.current;
    if (active.owner === owner && active.state.phase === "receipt")
      update({
        ...active.state,
        receipt: { ...active.state.receipt, authorization_token: null },
        notice: active.state.receipt.replayed
          ? active.state.notice
          : "Autorización confirmada; el código ya no se muestra. Si necesitas otro, renueva la verificación personal.",
      });
  }, [owner, update]);
  useLayoutEffect(() => {
    if (!receipt?.receipt.authorization_token) return;
    const check = () => {
      if (
        document.visibilityState !== "visible" ||
        Date.now() >= receipt.deadline ||
        performance.now() >= receipt.monotonic
      )
        withdraw();
    };
    const timer = setTimeout(
      withdraw,
      Math.max(0, Math.min(receipt.deadline - Date.now(), receipt.monotonic - performance.now())),
    );
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    // Visibility may change during the commit before subscriptions exist.
    // Subscribe before paint and inspect current state, not only future events.
    check();
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  }, [receipt, withdraw]);
  const token =
    receipt &&
    document.visibilityState === "visible" &&
    Date.now() < receipt.deadline &&
    performance.now() < receipt.monotonic
      ? receipt.receipt.authorization_token
      : null;
  function stop() {
    const active = currentState.current;
    if (
      active.owner === owner &&
      (active.state.phase === "submitting" || active.state.phase === "uncertain")
    )
      return false;
    request.current?.controller.abort();
    request.current = null;
    update({ phase: "unavailable", notice: "Recuperación cerrada." });
    return true;
  }
  return { state, token, load, prepare, confirm, stop, withdraw };
}
