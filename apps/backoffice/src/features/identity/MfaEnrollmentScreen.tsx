import { type ComponentType, useEffect, useRef } from "react";
import { MfaChallengeForm } from "./MfaChallengeForm";
import { MfaRecoveryCodes } from "./MfaRecoveryCodes";
import { type MfaEnrollmentFlow, useMfaEnrollment } from "./use-mfa-enrollment";

export function MfaEnrollmentScreen<Input>({
  api,
  onExit,
  credentials: CredentialsForm,
  recovery = false,
}: {
  api: MfaEnrollmentFlow<Input>;
  onExit: () => void;
  credentials: ComponentType<{ busy: boolean; onSubmit: (input: Input) => Promise<void> }>;
  recovery?: boolean;
}) {
  const { state, check, start, confirm } = useMfaEnrollment(api, recovery);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const progress = useRef<HTMLParagraphElement>(null);
  const busy = state.phase === "starting" || state.phase === "confirming";
  const notice = "notice" in state ? state.notice : "";
  useEffect(() => {
    if (notice) alert.current?.focus();
    else if (busy || state.phase === "checking") progress.current?.focus();
    else heading.current?.focus();
  }, [notice, busy, state.phase]);

  return (
    <section className="access-workspace" aria-labelledby="enrollment-heading">
      <div>
        <p className="eyebrow">SEGURIDAD · APOLLO-020</p>
        <h1 id="enrollment-heading" ref={heading} tabIndex={-1}>
          {recovery ? "Recuperar acceso MFA" : "Configurar MFA"}
        </h1>
        <p className="muted">
          {recovery
            ? "Usa la autorización entregada por el administrador tras la verificación personal fuera de Apollo. No existe recuperación automática por correo."
            : "Verifica tu cuenta, configura tu aplicación y conserva los códigos de recuperación."}
        </p>
        <p className="lab-notice">
          Entorno local de desarrollo: usa solo cuentas sintéticas. No habilita usuarios reales.
        </p>
        {(busy || state.phase === "checking") && (
          <p role="status" aria-atomic="true" ref={progress} tabIndex={-1}>
            {state.phase === "starting"
              ? "Preparando configuración MFA…"
              : state.phase === "confirming"
                ? "Confirmando configuración MFA…"
                : "Comprobando sesión…"}
          </p>
        )}
        {notice && (
          <p role="alert" className="error" ref={alert} tabIndex={-1}>
            {notice}
          </p>
        )}
      </div>
      <div className="editor access-panel" aria-busy={busy}>
        <h2>
          {state.phase === "confirmed"
            ? "Códigos de recuperación"
            : state.phase === "challenge" || state.phase === "confirming"
              ? "Aplicación autenticadora"
              : "Verificación de cuenta"}
        </h2>
        {(state.phase === "credentials" || state.phase === "starting") && (
          <CredentialsForm busy={busy} onSubmit={start} />
        )}
        {state.phase === "challenge" && (
          <MfaChallengeForm challenge={state.challenge} busy={busy} onConfirm={confirm} />
        )}
        {state.phase === "confirmed" && (
          <MfaRecoveryCodes
            key={state.confirmation.csrf_token}
            codes={state.confirmation.recovery_codes}
            onContinue={onExit}
          />
        )}
        {state.phase === "authenticated" && (
          <>
            <p>
              El servidor confirmó una sesión activa. No repitas el enrolamiento. Si no recibiste
              los códigos de recuperación, solicita el procedimiento de recuperación al
              administrador.
            </p>
            <button type="button" onClick={onExit}>
              Continuar al acceso
            </button>
          </>
        )}
        {state.phase === "unavailable" && (
          <button type="button" onClick={() => void check()}>
            Verificar sesión MFA
          </button>
        )}
        {!busy && state.phase !== "confirmed" && state.phase !== "authenticated" && (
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
