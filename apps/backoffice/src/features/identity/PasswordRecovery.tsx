import { useEffect, useRef } from "react";
import { PasswordRecoveryForm } from "./PasswordRecoveryForm";
import type { PasswordRecoveryLink } from "./password-link";
import { type PasswordRecoveryApi, usePasswordRecovery } from "./use-password-recovery";

export function PasswordRecovery({
  api,
  takeLink,
  onExit,
}: {
  api: PasswordRecoveryApi;
  takeLink?: () => PasswordRecoveryLink | null;
  onExit: () => void;
}) {
  const { state, check, submit } = usePasswordRecovery(api, takeLink);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const progress = useRef<HTMLParagraphElement>(null);
  const busy = state.phase === "checking" || state.phase === "submitting";
  useEffect(() => {
    if (state.notice) alert.current?.focus();
    else if (busy) progress.current?.focus();
    else heading.current?.focus();
  }, [state.notice, busy]);
  return (
    <section className="access-workspace" aria-labelledby="password-heading">
      <div>
        <p className="eyebrow">SEGURIDAD · APOLLO-020</p>
        <h1 id="password-heading" ref={heading} tabIndex={-1}>
          {takeLink ? "Cambiar contraseña" : "Recuperar contraseña"}
        </h1>
        <p className="muted">
          Cambiar la contraseña no elimina MFA ni modifica tus permisos. Inicia sesión por separado
          después del cambio.
        </p>
        <p className="lab-notice">
          Entorno local de desarrollo: usa solo cuentas sintéticas. No habilita usuarios reales.
        </p>
        {busy && (
          <p role="status" ref={progress} tabIndex={-1}>
            {state.phase === "checking" ? "Comprobando sesión…" : "Enviando solicitud…"}
          </p>
        )}
        {state.notice && (
          <p role="alert" className="error" ref={alert} tabIndex={-1}>
            {state.notice}
          </p>
        )}
      </div>
      <div className="editor access-panel" aria-busy={busy}>
        <h2>{takeLink ? "Nueva contraseña" : "Enlace de recuperación"}</h2>
        {(state.phase === "form" || state.phase === "submitting") && (
          <PasswordRecoveryForm reset={Boolean(takeLink)} busy={busy} onSubmit={submit} />
        )}
        {state.phase === "requested" && (
          <p role="status">
            Si la cuenta puede recuperar acceso, recibirá un enlace. Revisa el correo; esta
            respuesta no confirma si la cuenta existe.
          </p>
        )}
        {state.phase === "reset" && (
          <p role="status">
            La contraseña fue cambiada. Las sesiones anteriores fueron invalidadas. Vuelve al acceso
            e inicia sesión con tu verificación MFA si corresponde.
          </p>
        )}
        {state.phase === "unavailable" && (
          <button type="button" onClick={() => void check()}>
            Verificar sesión de recuperación
          </button>
        )}
        {!busy && (
          <div className="actions">
            <button type="button" onClick={onExit}>
              Volver al acceso
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
