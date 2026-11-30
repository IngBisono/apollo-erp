import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { IdentityApiError } from "../../api/identity-api";
import type { Membership } from "../../api/identity-response";
import {
  isMfaAccessDenied,
  isMfaSessionLoss,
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
export type MfaRecoveryProtection = "none" | "pending" | "receipt" | "oversized-retry";
type CodeTiming = {
  monotonicDeadline: number;
  wallStartedAt: number;
  lastWallTime: number | null;
};
type State =
  | { phase: "loading" | "unavailable"; notice: string }
  | { phase: "form"; status: MfaRecoveryState; notice: string }
  | {
      phase: "review" | "submitting" | "uncertain" | "rejected";
      intent: MfaRecoveryAuthorizationInput;
      notice: string;
      oversizedRetry?: boolean;
    }
  | {
      phase: "receipt";
      receipt: MfaRecoveryAuthorization;
      timing: CodeTiming;
      notice: string;
    };
const loading: State = { phase: "loading", notice: "Consultando estado MFA…" };
const codeUnavailable =
  "Autorización confirmada; el código ya no se muestra. Si necesitas otro, renueva la verificación personal.";
const codeWindowMs = 600_000; // TTL in MfaRecoveryGrant::TTL_SECONDS.

function remainingCodeTime(timing: CodeTiming) {
  const wallTime = Date.now();
  const remaining = Math.min(
    timing.monotonicDeadline - performance.now(),
    codeWindowMs - (wallTime - timing.wallStartedAt),
  );
  // The wall clock counts suspension even if the monotonic clock pauses. Remember
  // an observed rollback so a later clock correction cannot reveal the code again.
  if (timing.lastWallTime === null || wallTime < timing.lastWallTime || remaining <= 0) {
    timing.lastWallTime = null;
    return 0;
  }
  timing.lastWallTime = wallTime;
  return remaining;
}

export function useMfaAdministration(
  api: MfaAdministrationApi,
  actor: Membership,
  csrf: string,
  target: MfaRecoveryTarget,
  allowed: boolean,
  onFailure: (error: unknown) => void,
  verifyAccess: (signal: AbortSignal) => Promise<void>,
  onProtectionChange?: (protection: MfaRecoveryProtection) => void,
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
  const verify = useRef(verifyAccess);
  verify.current = verifyAccess;
  const protection = useRef(onProtectionChange);
  protection.current = onProtectionChange;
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
      protection.current?.(recoveryProtection(next));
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
    async (error: unknown, controller: AbortController, keepIntent = false) => {
      let cause: unknown = error;
      if (isMfaAccessDenied(error)) {
        try {
          await verify.current(controller.signal);
          if (keepIntent) return "unverified";
          if (current(controller))
            update({
              phase: "unavailable",
              notice: "No se puede autorizar la recuperación MFA de esta cuenta.",
            });
          return "handled";
        } catch (denial) {
          if (!isMfaSessionLoss(denial) && !isMfaAccessDenied(denial)) return "unverified";
          cause = denial;
        }
      } else if (!isMfaSessionLoss(error)) return null;
      if (current(controller)) {
        update({
          phase: "unavailable",
          notice: "La autorización ya no está disponible. Actualiza los perfiles.",
        });
        failure.current(cause);
      }
      return "handled";
    },
    [current, update],
  );
  const load = useCallback(async () => {
    const active = currentState.current;
    if (
      active.owner !== owner ||
      !owner.allowed ||
      request.current?.owner === owner ||
      active.state.phase === "submitting" ||
      active.state.phase === "uncertain"
    )
      return;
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
      if (
        current(controller) &&
        (await deny(error, controller)) !== "handled" &&
        current(controller)
      )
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
  }, [load]);
  useLayoutEffect(() => {
    return () => {
      if (request.current?.owner === owner) {
        request.current.controller.abort();
        request.current = null;
      }
      protection.current?.("none");
    };
  }, [owner]);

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
      // Start before the server issues the grant so network and processing time shorten exposure.
      const wallStartedAt = Date.now();
      const timing: CodeTiming = {
        monotonicDeadline: performance.now() + codeWindowMs,
        wallStartedAt,
        lastWallTime: wallStartedAt,
      };
      const result = await api.authorize(owner.actor, owner.csrf, intent, controller.signal);
      if (!current(controller)) return;
      const receipt = mfaRecoveryAuthorizationResponse({ data: result }, intent);
      if (!receipt) throw new MfaAdministrationError("protocol", true);
      const authorizationToken =
        document.visibilityState === "visible" && remainingCodeTime(timing) > 0
          ? receipt.authorization_token
          : null;
      update({
        phase: "receipt",
        receipt: Object.freeze({ ...receipt, authorization_token: authorizationToken }),
        timing,
        notice: receipt.replayed
          ? "Resultado reconciliado. El replay no recupera el secreto ni emite otra autorización."
          : authorizationToken
            ? "Autorización confirmada. Entrega personalmente el código vigente; no se envía por correo."
            : codeUnavailable,
      });
    } catch (error) {
      if (!current(controller)) return;
      const denial = await deny(error, controller, active.state.phase === "uncertain");
      if (denial === "handled" || !current(controller)) return;
      // The server checks for a committed receipt before checking the target revision.
      const conflict =
        error instanceof MfaAdministrationError &&
        error.kind === "api" &&
        error.status === 409 &&
        error.code === "conflict";
      const uncertain =
        denial === "unverified" ||
        (active.state.phase === "uncertain" && !conflict) ||
        !(error instanceof MfaAdministrationError) ||
        error.uncertain;
      // A 413 rejects this attempt only. An earlier response may have been lost.
      const oversizedRetry =
        uncertain &&
        active.state.phase === "uncertain" &&
        (active.state.oversizedRetry ||
          (error instanceof MfaAdministrationError && error.status === 413));
      update({
        phase: uncertain ? "uncertain" : "rejected",
        intent,
        oversizedRetry,
        notice: uncertain ? uncertainNotice(error) : rejectedNotice(error),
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
        notice: active.state.receipt.replayed ? active.state.notice : codeUnavailable,
      });
  }, [owner, update]);
  const token =
    receipt?.receipt.authorization_token &&
    document.visibilityState === "visible" &&
    remainingCodeTime(receipt.timing) > 0
      ? receipt.receipt.authorization_token
      : null;
  // Recheck before paint after each render and on page events.
  useLayoutEffect(() => {
    if (!receipt?.receipt.authorization_token) return;
    if (!token) {
      withdraw();
      return;
    }
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      const remaining = remainingCodeTime(receipt.timing);
      if (document.visibilityState !== "visible" || remaining === 0) {
        withdraw();
        return;
      }
      // Poll for wake without page events and shorten the last wait to the deadline.
      timer = window.setTimeout(check, Math.min(1000, Math.ceil(remaining)));
    };
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    // Visibility may change during the commit before subscriptions exist.
    // Subscribe before paint and inspect current state, not only future events.
    check();
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
    };
  });
  function stop() {
    const active = currentState.current;
    if (
      active.owner !== owner ||
      active.state.phase === "submitting" ||
      active.state.phase === "uncertain"
    )
      return false;
    request.current?.controller.abort();
    request.current = null;
    update({ phase: "unavailable", notice: "Recuperación cerrada." });
    return true;
  }
  return { state, token, load, prepare, confirm, stop, withdraw };
}

function recoveryProtection(state: State): MfaRecoveryProtection {
  if (state.phase === "submitting") return "pending";
  if (state.phase === "uncertain") return state.oversizedRetry ? "oversized-retry" : "pending";
  return state.phase === "receipt" ? "receipt" : "none";
}

function uncertainNotice(error: unknown) {
  if (error instanceof MfaAdministrationError) {
    if (error.status === 429)
      return "Resultado no verificado. Espera a que pase el límite de solicitudes y reconcilia esta misma autorización.";
    if (error.status === 413)
      return "El servidor rechazó el tamaño del reintento. El envío anterior pudo aplicarse. Conserva esta autorización para reconciliarla cuando el servidor acepte la solicitud.";
  }
  return "Resultado no verificado: pudo aplicarse. No prepares otra autorización. Reconcilia explícitamente esta misma intención; no recuperarás el secreto por replay.";
}

function rejectedNotice(error: unknown) {
  if (error instanceof MfaAdministrationError) {
    if (error.status === 409)
      return "Conflicto de revisión. Consulta el estado actual y renueva la constancia antes de preparar otra intención. No se ajustará la revisión automáticamente.";
    if (error.status === 413)
      return "El servidor rechazó el tamaño de la solicitud. Puedes cerrar o volver a preparar la autorización con una constancia más breve.";
    if (error.status === 429)
      return "El servidor rechazó el envío. Espera a que pase el límite de solicitudes antes de intentar de nuevo.";
  }
  return "Autorización rechazada. Consulta el estado actual y renueva la constancia antes de preparar otra intención.";
}
