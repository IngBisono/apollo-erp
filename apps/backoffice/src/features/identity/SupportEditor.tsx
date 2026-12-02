import { useEffect, useId, useRef, useState } from "react";
import { AdministrationWriteError } from "../../api/administration-write-api";
import type { Membership } from "../../api/identity-response";
import type { SupportApi } from "../../api/support-api";
import type { SupportSnapshot } from "../../api/support-response";
import { AdministrativeInstant } from "./AdministrativeRecords";
import { SupportChangeForm } from "./SupportChangeForm";
import {
  prepareSupportIntent,
  type SupportIntent,
  type SupportTarget,
  type SupportWriteState,
} from "./support-intent";

export function SupportEditor({
  api,
  actor,
  csrf,
  target,
  onClose,
  onSaved,
  onFailure,
  onPendingChange,
  onDiscard,
}: {
  api: SupportApi;
  actor: Membership;
  csrf: string;
  target: SupportTarget;
  onClose: () => void;
  onSaved: () => void;
  onFailure: (error: unknown) => void;
  /** True while a write is in flight or its outcome is unknown. */
  onPendingChange?: (state: SupportWriteState) => void;
  /** The administrator gave up an uncertain operation: the host must verify the directory. */
  onDiscard?: () => void;
}) {
  const [intent, setIntent] = useState<SupportIntent | null>(null);
  const [phase, setPhase] = useState<
    "editing" | "prepared" | "sending" | "uncertain" | "throttled" | "rejected" | "saved"
  >("editing");
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<SupportSnapshot | null>(null);
  const request = useRef<AbortController | null>(null);
  const alive = useRef(false);
  const busy = useRef(false);
  // Set once any attempt of this operation ended with an unknown result.
  const unknownBefore = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const status = useRef<HTMLParagraphElement>(null);
  const id = useId();
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
    };
  }, []);
  const writeState: SupportWriteState =
    phase === "sending" ? "sending" : phase === "uncertain" ? "uncertain" : "none";
  useEffect(() => {
    onPendingChange?.(writeState);
  }, [writeState, onPendingChange]);
  useEffect(() => () => onPendingChange?.("none"), [onPendingChange]);
  useEffect(() => {
    if (notice || phase === "sending") status.current?.focus();
    else heading.current?.focus();
  }, [notice, phase]);
  function prepare(data: FormData) {
    try {
      setIntent(prepareSupportIntent(data, actor, crypto.randomUUID(), target));
      setNotice(null);
      setPhase("prepared");
    } catch {
      setNotice("Revisa la cuenta, ticket, fechas, sucursal y motivo. No se envió ningún cambio.");
    }
  }
  async function confirm() {
    if (!intent || busy.current) return;
    busy.current = true;
    setPhase("sending");
    setNotice(null);
    const control = new AbortController();
    request.current = control;
    try {
      const result =
        intent.kind === "invite"
          ? await api.invite(actor, csrf, intent.input, control.signal)
          : intent.kind === "create"
            ? await api.create(actor, csrf, intent.input, control.signal)
            : await api.revise(actor, csrf, intent.target, intent.input, control.signal);
      if (!alive.current) return;
      setSaved(result);
      setPhase("saved");
      setNotice("Cambio de soporte confirmado por el servidor.");
      onSaved();
    } catch (error) {
      if (!alive.current) return;
      const known = error instanceof AdministrationWriteError;
      if (known && [401, 419].includes(error.status ?? 0)) {
        onFailure(error);
        return;
      }
      if (known && error.status === 403) {
        // Target refusal is distinct from losing administrator authority.
        try {
          await api.directory(actor, 1, control.signal);
        } catch (denial) {
          if (alive.current) onFailure(denial);
          return;
        }
        if (!alive.current) return;
      }
      // The route throttle (canonical 429 too_many_attempts) answers before the write
      // handler runs, so on a first attempt it cannot have applied anything.
      const status = known ? error.status : undefined;
      const canonicalThrottle =
        known &&
        error.kind === "api" &&
        !error.uncertain &&
        status === 429 &&
        error.code === "too_many_attempts";
      // After an unknown result only a validated 200 releases the operation; every error
      // keeps the same operation pending until the administrator resolves it explicitly.
      // The backend checks actor and recipient before looking up the operation, and 403/404/409/422
      // can come from routing or another registration, so none of them proves non-application.
      const rejected = known && !error.uncertain && status !== 429 && !unknownBefore.current;
      const closableThrottle = canonicalThrottle && !unknownBefore.current;
      if (!rejected && !closableThrottle) unknownBefore.current = true;
      setPhase(rejected ? "rejected" : closableThrottle ? "throttled" : "uncertain");
      setNotice(
        closableThrottle
          ? "El servidor limitó las solicitudes antes de procesar el cambio. No se aplicó nada. Espera a que pase el límite y reintenta esta misma operación, o cierra la revisión."
          : rejected
            ? "Cambio rechazado. Actualiza el directorio antes de preparar otra intención. La revisión no se ajustará automáticamente."
            : status === 429
              ? "El servidor limitó las solicitudes y el resultado original no está verificado. Espera a que pase el límite y reintenta esta misma operación; el cambio podría haberse aplicado."
              : "Resultado no verificado. El cambio podría haberse aplicado. Reintenta esta misma operación o compruébala en el directorio; no prepares otra intención.",
      );
    } finally {
      busy.current = false;
    }
  }
  function discard() {
    if (
      !window.confirm(
        "La operación de soporte pudo haberse aplicado. Si la descartas, perderás la posibilidad de reconciliarla aquí y deberás verificarla en el directorio. ¿Quieres descartarla?",
      )
    )
      return;
    setPhase("rejected");
    setNotice(null);
    onDiscard?.();
    onClose();
  }
  return (
    <section aria-labelledby={id} className="administrative-editor">
      <h4 id={id} ref={heading} tabIndex={-1}>
        Cambio de soporte temporal
      </h4>
      {notice && (
        <p
          className={phase === "saved" ? "help" : "error"}
          role={phase === "saved" ? "status" : "alert"}
          ref={status}
          tabIndex={-1}
        >
          {notice}
        </p>
      )}
      {phase === "editing" && (
        <SupportChangeForm actor={actor} target={target} onPrepare={prepare} onClose={onClose} />
      )}
      {intent && phase !== "editing" && phase !== "saved" && (
        <>
          <dl className="administrative-details">
            <dt>Operación</dt>
            <dd>{intent.input.operation_id}</dd>
            <dt>Acción</dt>
            <dd>
              {intent.kind === "invite"
                ? "Invitar cuenta técnica"
                : intent.kind === "create"
                  ? "Conceder soporte"
                  : "Revisar soporte"}
            </dd>
            <dt>Cuenta</dt>
            <dd>
              {"email" in intent.input
                ? `${intent.input.name} · ${intent.input.email}`
                : intent.input.user_id}
            </dd>
            <dt>Operador</dt>
            <dd>{actor.scope.operator_id}</dd>
            <dt>Sucursal</dt>
            <dd>{intent.input.branch_id ?? "Todo el operador"}</dd>
            <dt>Ticket</dt>
            <dd>{intent.input.support_ticket}</dd>
            <dt>Fin del acceso</dt>
            <dd>
              <AdministrativeInstant value={intent.input.ends_at} />
            </dd>
            {"active" in intent.input && (
              <>
                <dt>Habilitada</dt>
                <dd>{intent.input.active ? "Sí" : "No"}</dd>
                <dt>Inicio</dt>
                <dd>
                  <AdministrativeInstant value={intent.input.starts_at} />
                </dd>
                <dt>Revisión esperada</dt>
                <dd>{intent.input.expected_revision}</dd>
              </>
            )}
            <dt>Motivo y constancia</dt>
            <dd>{intent.input.reason}</dd>
          </dl>
          {phase === "sending" ? (
            <p role="status" ref={status} tabIndex={-1}>
              Enviando esta operación de soporte…
            </p>
          ) : (
            <div className="actions">
              {phase !== "rejected" && (
                <button type="button" className="primary" onClick={() => void confirm()}>
                  {phase === "uncertain" || phase === "throttled"
                    ? "Reintentar la misma operación de soporte"
                    : "Confirmar cambio de soporte"}
                </button>
              )}
              {phase !== "uncertain" ? (
                <button type="button" onClick={onClose}>
                  Cerrar revisión de soporte
                </button>
              ) : (
                <button type="button" onClick={discard}>
                  Descartar y revisar en el directorio
                </button>
              )}
            </div>
          )}
        </>
      )}
      {saved && (
        <>
          <p>
            Ticket {saved.support_ticket} · Revisión {saved.revision} ·{" "}
            {saved.active ? "Habilitada" : "Revocada"}
          </p>
          <button type="button" onClick={onClose}>
            Cerrar soporte confirmado
          </button>
        </>
      )}
    </section>
  );
}
