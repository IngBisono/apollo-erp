import { KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import { type IdentityApi, IdentityApiError } from "../../api/identity-api";
import type { Identity, Membership } from "../../api/identity-response";
import type { LoginInput } from "../../api/session-api";
import type { SupportApi } from "../../api/support-api";
import { Input } from "../../components/Input";
import { MembershipContextAccess } from "./MembershipContextAccess";
import { SupportAccess } from "./SupportAccess";
import type { SupportWriteState } from "./support-intent";
import type { MfaRecoveryProtection } from "./use-mfa-administration";
import { type SessionApi, useSessionAccess } from "./use-session-access";

export function SessionAccess({
  api,
  identityApi,
  administrationApi,
  administrationWrites,
  supportApi,
  initialContext = "business",
  onConfigureMfa,
  onRecoverPassword,
  onRecoverMfa,
  onAuthSync,
  onOpenBusinessApp,
}: {
  api: SessionApi;
  identityApi?: IdentityApi;
  administrationApi?: AdministrationQueriesApi;
  administrationWrites?: AdministrationWritesApi;
  supportApi?: SupportApi;
  initialContext?: "business" | "support";
  onConfigureMfa?: () => void;
  onRecoverPassword?: () => void;
  onRecoverMfa?: () => void;
  onAuthSync?: (
    csrfToken: string | null,
    identity: Identity | null,
    membership: Membership | null,
  ) => void;
  onOpenBusinessApp?: () => void;
}) {
  const { state, check, login, logout } = useSessionAccess(api);
  const supportFailure = useCallback(
    (error: unknown) => {
      if (error instanceof IdentityApiError && [401, 419].includes(error.status ?? 0)) void check();
    },
    [check],
  );
  const [method, setMethod] = useState("none");
  const [context, setContext] = useState(initialContext);
  const [mfaProtection, setMfaProtection] = useState<MfaRecoveryProtection>("none");
  const mfaProtectionNow = useRef<MfaRecoveryProtection>("none");
  const logoutHelp = useId();
  const changeMfaProtection = useCallback((value: MfaRecoveryProtection) => {
    mfaProtectionNow.current = value;
    setMfaProtection(value);
  }, []);
  const [supportState, setSupportState] = useState<SupportWriteState>("none");
  const supportWriteNow = useRef<SupportWriteState>("none");
  const changeSupportWrite = useCallback((value: SupportWriteState) => {
    supportWriteNow.current = value;
    setSupportState(value);
  }, []);
  const supportWrite = supportState !== "none";
  const supportSending = supportState === "sending";
  const modeHelp = useId();
  const mfaPending = mfaProtection === "pending";
  const oversizedRetry = mfaProtection === "oversized-retry";
  const alert = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const progress = useRef<HTMLParagraphElement>(null);
  const email = useRef<HTMLInputElement>(null);
  const previouslyAuthenticated = useRef(false);
  const focusAfterCheck = useRef(false);
  const authenticated = state.session?.authenticated === true;
  const activeCsrf = state.session?.csrf_token ?? null;
  const handleContextSync = useCallback(
    (identity: Identity | null, membership: Membership | null) => {
      onAuthSync?.(activeCsrf, identity, membership);
    },
    [activeCsrf, onAuthSync],
  );
  useEffect(() => {
    if (!authenticated) {
      onAuthSync?.(null, null, null);
    }
  }, [authenticated, onAuthSync]);
  useEffect(() => {
    if (state.notice) alert.current?.focus();
    else if (state.phase === "submitting") progress.current?.focus();
    else if (authenticated) heading.current?.focus();
    else if (
      state.phase === "ready" &&
      (previouslyAuthenticated.current || focusAfterCheck.current)
    )
      email.current?.focus();
    if (state.phase === "ready") {
      previouslyAuthenticated.current = authenticated;
      focusAfterCheck.current = false;
    }
  }, [state.notice, state.phase, authenticated]);

  function verifySession() {
    focusAfterCheck.current = true;
    heading.current?.focus();
    void check();
  }

  function endSession() {
    if (mfaProtectionNow.current === "pending" || supportWriteNow.current === "sending") return;
    if (
      mfaProtectionNow.current === "oversized-retry" &&
      !window.confirm(
        "El primer envío pudo aplicarse. Si continúas, perderás la posibilidad de reconciliar esta autorización aunque falle el cierre de sesión. ¿Quieres cerrar sesión?",
      )
    )
      return;
    if (
      supportWriteNow.current === "uncertain" &&
      !window.confirm(
        "Una operación de soporte tiene un resultado no verificado y pudo haberse aplicado. Si cierras sesión, perderás la posibilidad de reconciliarla aquí y deberás verificarla en el directorio. ¿Quieres cerrar sesión?",
      )
    )
      return;
    void logout();
  }

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const input: LoginInput = {
      email: String(fields.get("email") ?? ""),
      password: String(fields.get("password") ?? ""),
      ...(method === "code" ? { code: String(fields.get("code") ?? "") } : {}),
      ...(method === "recovery"
        ? { recovery_code: String(fields.get("recovery_code") ?? "") }
        : {}),
    };
    // Keep the email for correction, but no credentials in React state or storage.
    for (const name of ["password", "code", "recovery_code"]) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement) field.value = "";
    }
    await login(input);
  }

  return (
    <section
      className={authenticated ? "access-workspace authenticated" : "access-workspace"}
      aria-labelledby="access-heading"
    >
      <div>
        <p className="eyebrow">PLATAFORMA INTERNA · APOLLO-020</p>
        <h1 id="access-heading" ref={heading} tabIndex={-1}>
          {authenticated ? "Sesión verificada" : "Acceso a Apollo"}
        </h1>
        <p className="muted">
          Verifica tu identidad para continuar. Los permisos siempre se validan en el servidor.
        </p>
        <p className="lab-notice">
          Entorno local de desarrollo: usa solo cuentas sintéticas. No habilita módulos turísticos
          ni usuarios reales.
        </p>
        {state.phase === "submitting" && (
          <p role="status" aria-atomic="true" ref={progress} tabIndex={-1}>
            {authenticated ? "Cerrando sesión…" : "Verificando credenciales…"}
          </p>
        )}
      </div>
      <div
        className="editor access-panel"
        aria-busy={state.phase === "checking" || state.phase === "submitting"}
      >
        <h2>{authenticated ? "Identidad autenticada" : "Iniciar sesión"}</h2>
        {state.notice && (
          <p role="alert" className="error" ref={alert} tabIndex={-1}>
            {state.notice}
          </p>
        )}
        {state.phase === "checking" && <p role="status">Comprobando sesión…</p>}
        {state.phase === "unavailable" && (
          <button type="button" onClick={verifySession}>
            Verificar sesión
          </button>
        )}
        {authenticated && (
          <>
            <p>
              <ShieldCheck aria-hidden="true" /> La sesión está activa.
            </p>
            {state.phase === "ready" && supportApi && (
              <fieldset className="actions">
                <legend className="sr-only">Modo de acceso</legend>
                <button
                  type="button"
                  aria-pressed={context === "business"}
                  disabled={mfaPending || oversizedRetry || supportWrite}
                  aria-describedby={supportWrite ? modeHelp : undefined}
                  onClick={() => {
                    if (mfaProtectionNow.current === "none" && supportWriteNow.current === "none")
                      setContext("business");
                  }}
                >
                  Áreas de trabajo
                </button>
                <button
                  type="button"
                  aria-pressed={context === "support"}
                  disabled={mfaPending || oversizedRetry || supportWrite}
                  aria-describedby={supportWrite ? modeHelp : undefined}
                  onClick={() => {
                    if (mfaProtectionNow.current === "none" && supportWriteNow.current === "none")
                      setContext("support");
                  }}
                >
                  Soporte técnico
                </button>
              </fieldset>
            )}
            {supportWrite && (
              <p id={modeHelp} role="status" className="help">
                Para cambiar de modo, espera el resultado o reconcilia el cambio de soporte
                pendiente.
              </p>
            )}
            {state.phase === "ready" && context === "support" && supportApi && (
              <SupportAccess api={supportApi} onFailure={supportFailure} />
            )}
            {state.phase === "ready" && context === "business" && identityApi && (
              <MembershipContextAccess
                api={identityApi}
                administrationApi={administrationApi}
                administrationWrites={administrationWrites}
                csrf={state.session?.csrf_token}
                supportApi={supportApi}
                onProtectionChange={changeMfaProtection}
                onSupportWriteChange={changeSupportWrite}
                onContextSync={onAuthSync ? handleContextSync : undefined}
                onOpenBusinessApp={onOpenBusinessApp}
              />
            )}
            <button
              type="button"
              disabled={state.phase === "submitting" || mfaPending || supportSending}
              aria-describedby={
                mfaPending || oversizedRetry || supportWrite ? logoutHelp : undefined
              }
              onClick={endSession}
            >
              <LogOut aria-hidden="true" />
              {state.phase === "submitting" ? "Cerrando sesión…" : "Cerrar sesión"}
            </button>
            {(mfaPending || oversizedRetry || supportWrite) && (
              <p id={logoutHelp} role="status" className="help">
                {supportWrite && !mfaPending && !oversizedRetry
                  ? supportSending
                    ? "Para cerrar sesión, espera el resultado del cambio de soporte."
                    : "Un cambio de soporte tiene resultado no verificado. Cerrar sesión exige confirmar que perderás su reconciliación."
                  : oversizedRetry
                    ? "El reintento excedió el tamaño permitido. Para cerrar sesión sin reconciliar la autorización MFA, confirma que perderás esta operación."
                    : "Para cerrar sesión, espera el resultado o reconcilia la autorización MFA pendiente."}
              </p>
            )}
          </>
        )}
        {!authenticated && state.session && (
          <form onSubmit={submit}>
            <fieldset disabled={state.phase === "submitting"}>
              <legend className="sr-only">Credenciales de acceso</legend>
              <label htmlFor="access-email">Correo electrónico</label>
              <Input
                id="access-email"
                ref={email}
                name="email"
                type="text"
                inputMode="email"
                required
                maxLength={254}
                autoComplete="username"
              />
              <label htmlFor="access-password">Contraseña</label>
              <Input
                id="access-password"
                name="password"
                type="password"
                required
                maxLength={1024}
                autoComplete="current-password"
              />
              <label htmlFor="access-method">Verificación adicional</label>
              <select
                id="access-method"
                className="input"
                value={method}
                onChange={(event) => setMethod(event.target.value)}
                aria-describedby="access-mfa-help"
              >
                <option value="none">Sin código adicional</option>
                <option value="code">Código de la aplicación MFA</option>
                <option value="recovery">Código de recuperación</option>
              </select>
              <p id="access-mfa-help" className="help">
                MFA es obligatorio para administración, finanzas y soporte técnico. Seleccionar «sin
                código» no omite esa regla.
              </p>
              {method === "code" && (
                <>
                  <label htmlFor="access-code">Código MFA</label>
                  <Input
                    id="access-code"
                    name="code"
                    required
                    pattern="[0-9]{6}"
                    minLength={6}
                    maxLength={6}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                  />
                </>
              )}
              {method === "recovery" && (
                <>
                  <label htmlFor="access-recovery">Código de recuperación</label>
                  <Input
                    id="access-recovery"
                    name="recovery_code"
                    type="password"
                    required
                    maxLength={64}
                    autoComplete="off"
                    aria-describedby="access-recovery-help"
                  />
                  <p id="access-recovery-help" className="help">
                    Cada código puede utilizarse una sola vez. Se permite pegarlo.
                  </p>
                </>
              )}
              <div className="actions">
                <button type="submit" className="primary">
                  <KeyRound aria-hidden="true" />
                  {state.phase === "submitting" ? "Verificando…" : "Iniciar sesión"}
                </button>
              </div>
            </fieldset>
          </form>
        )}
        {!authenticated && state.phase === "ready" && onConfigureMfa && (
          <div className="actions">
            <button type="button" onClick={onConfigureMfa}>
              Configurar MFA
            </button>
          </div>
        )}
        {!authenticated && state.phase === "ready" && onRecoverPassword && (
          <button type="button" onClick={onRecoverPassword}>
            Recuperar contraseña
          </button>
        )}
        {!authenticated && state.phase === "ready" && onRecoverMfa && (
          <button type="button" onClick={onRecoverMfa}>
            Recuperar acceso MFA
          </button>
        )}
      </div>
    </section>
  );
}
