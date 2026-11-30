import { useEffect, useRef } from "react";
import { hasAdministrationQueryAccess } from "../../api/administration-response";
import type { Membership } from "../../api/identity-response";
import type { MfaAdministrationApi } from "../../api/mfa-administration-api";
import { MfaRecoveryAdministrationForm } from "./MfaRecoveryAdministrationForm";
import {
  type MfaRecoveryProtection,
  type MfaRecoveryTarget,
  useMfaAdministration,
} from "./use-mfa-administration";

export function MfaRecoveryAdministration({
  api,
  actor,
  csrf,
  target,
  actorUserId,
  onClose,
  onFailure,
  verifyAccess,
  onProtectionChange,
}: {
  api: MfaAdministrationApi;
  actor: Membership;
  csrf: string;
  target: MfaRecoveryTarget;
  actorUserId?: number;
  onClose: () => void;
  onFailure: (error: unknown) => void;
  verifyAccess: (signal: AbortSignal) => Promise<void>;
  onProtectionChange?: (protection: MfaRecoveryProtection) => void;
}) {
  const allowed =
    hasAdministrationQueryAccess(actor, "identity.members.manage", true) &&
    actorUserId !== target.user_id;
  const flow = useMfaAdministration(
    api,
    actor,
    csrf,
    target,
    allowed,
    onFailure,
    verifyAccess,
    onProtectionChange,
  );
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLParagraphElement>(null);
  const { state } = flow;
  useEffect(() => {
    if (
      ["loading", "form", "review"].includes(state.phase) &&
      !(state.phase === "form" && state.notice)
    )
      heading.current?.focus();
    else notice.current?.focus();
  }, [state.phase, state.notice]);
  const close = () => {
    if (flow.stop()) onClose();
  };
  return (
    <section
      className="administrative-workspace administrative-editor"
      aria-labelledby="mfa-administration-heading"
    >
      <h4 id="mfa-administration-heading" ref={heading} tabIndex={-1}>
        Autorizar recuperación MFA
      </h4>
      {!allowed ? (
        <p role="alert">
          Esta autorización requiere administración de todo el operador y una cuenta distinta de la
          propia.
        </p>
      ) : (
        <>
          <p>
            <strong>{target.name}</strong> · {target.email}
          </p>
          {state.notice && (
            <p
              ref={notice}
              tabIndex={-1}
              role={
                ["unavailable", "uncertain", "rejected"].includes(state.phase) ||
                (state.phase === "form" && state.notice)
                  ? "alert"
                  : "status"
              }
              className={
                ["unavailable", "uncertain", "rejected"].includes(state.phase) ? "error" : "help"
              }
            >
              {state.notice}
            </p>
          )}
          {state.phase === "form" && (
            <>
              <p>
                Revisión actual: {state.status.revision} · Recuperación pendiente:{" "}
                {state.status.pending ? "Sí" : "No"}
              </p>
              <MfaRecoveryAdministrationForm onPrepare={flow.prepare} />
            </>
          )}
          {"intent" in state && (
            <dl className="administrative-details">
              <dt>Operación</dt>
              <dd>{state.intent.operation_id}</dd>
              <dt>Revisión esperada</dt>
              <dd>{state.intent.expected_revision}</dd>
              <dt>Motivo</dt>
              <dd>{state.intent.reason}</dd>
              <dt>Referencia</dt>
              <dd>{state.intent.evidence_reference}</dd>
            </dl>
          )}
          {state.phase === "review" && (
            <>
              <p>
                Confirmar revoca sesiones y factores anteriores y bloquea el acceso hasta inscribir
                MFA nuevo. No cambia la contraseña ni los permisos.
              </p>
              <button type="button" className="primary" onClick={() => void flow.confirm()}>
                Confirmar autorización MFA
              </button>
            </>
          )}
          {state.phase === "uncertain" && (
            <button type="button" onClick={() => void flow.confirm()}>
              Reconciliar la misma autorización
            </button>
          )}
          {state.phase === "receipt" && (
            <>
              <p>
                Revisión confirmada: {state.receipt.revision} · Caducidad UTC:{" "}
                {state.receipt.expires_at}
              </p>
              {flow.token ? (
                <>
                  <p>Autorización personal de un uso:</p>
                  <p>
                    <code>{flow.token}</code>
                  </p>
                  <p className="help">
                    Máximo diez minutos. Se retira al vencer, ocultar esta página o cambiar de
                    contexto.
                  </p>
                  <button type="button" onClick={flow.withdraw}>
                    Ocultar autorización personal
                  </button>
                </>
              ) : (
                <p>
                  El secreto no está disponible. Un recibo o una consulta no lo recupera; renueva la
                  verificación personal si necesitas otra autorización.
                </p>
              )}
            </>
          )}
          {["receipt", "rejected"].includes(state.phase) && (
            <button type="button" onClick={() => void flow.load()}>
              Preparar una autorización nueva
            </button>
          )}
          {state.phase === "unavailable" && (
            <button type="button" onClick={() => void flow.load()}>
              Consultar estado de nuevo
            </button>
          )}
        </>
      )}
      <div className="actions">
        <button
          type="button"
          disabled={state.phase === "submitting" || state.phase === "uncertain"}
          onClick={close}
        >
          Cerrar recuperación MFA
        </button>
        {(state.phase === "submitting" || state.phase === "uncertain") && (
          <p className="help">
            Antes de cerrar, espera el resultado o reconcilia esta misma autorización.
          </p>
        )}
      </div>
    </section>
  );
}
