import { ArrowRight, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import { type IdentityApi, IdentityApiError } from "../../api/identity-api";
import type { Identity, Membership } from "../../api/identity-response";
import type { SupportApi } from "../../api/support-api";
import { AdministrationQueries } from "./AdministrationQueries";
import { AdministrationWorkspace } from "./AdministrationWorkspace";
import { areas, profiles } from "./context-navigation";
import type { SupportWriteState } from "./support-intent";
import { useMembershipContext } from "./use-membership-context";
import type { MfaRecoveryProtection } from "./use-mfa-administration";

export function MembershipContextAccess({
  api,
  administrationApi,
  administrationWrites,
  csrf,
  supportApi,
  onProtectionChange,
  onSupportWriteChange,
  onContextSync,
  onOpenBusinessApp,
}: {
  api: IdentityApi;
  administrationApi?: AdministrationQueriesApi;
  administrationWrites?: AdministrationWritesApi;
  csrf?: string;
  supportApi?: SupportApi;
  onProtectionChange?: (protection: MfaRecoveryProtection) => void;
  onSupportWriteChange?: (state: SupportWriteState) => void;
  onContextSync?: (identity: Identity | null, membership: Membership | null) => void;
  onOpenBusinessApp?: () => void;
}) {
  const { state, refresh, select, open, retire } = useMembershipContext(api);
  const [mfaCritical, setMfaCritical] = useState(false);
  const [supportBusy, setSupportBusy] = useState(false);
  const mfaCriticalNow = useRef(false);
  const supportBusyNow = useRef(false);
  const critical = mfaCritical || supportBusy;
  const criticalNow = {
    get current() {
      return mfaCriticalNow.current || supportBusyNow.current;
    },
  };
  const changeProtection = useCallback(
    (protection: MfaRecoveryProtection) => {
      const pending = protection === "pending" || protection === "oversized-retry";
      mfaCriticalNow.current = pending;
      setMfaCritical(pending);
      onProtectionChange?.(protection);
    },
    [onProtectionChange],
  );
  const changeSupportWrite = useCallback(
    (state: SupportWriteState) => {
      supportBusyNow.current = state !== "none";
      setSupportBusy(state !== "none");
      onSupportWriteChange?.(state);
    },
    [onSupportWriteChange],
  );
  const queryFailure = useCallback(
    (error: unknown) => {
      if (state.area) retire(state.area, error);
    },
    [state.area, retire],
  );
  const alert = useRef<HTMLParagraphElement>(null);
  const result = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state.notice) alert.current?.focus();
    else if (state.area) result.current?.focus();
  }, [state.notice, state.area]);
  const membership = state.membership;
  const identity = state.identity;
  useEffect(() => {
    onContextSync?.(identity, membership);
  }, [identity, membership, onContextSync]);
  const verifyMfaAccess = useCallback(
    async (signal: AbortSignal) => {
      if (!identity || !membership) throw new IdentityApiError("api", 403, "access_denied");
      const current = await api.context(identity, membership.id, signal);
      if (
        current.id !== membership.id ||
        current.profile !== membership.profile ||
        current.scope.operator_id !== membership.scope.operator_id ||
        current.scope.branch_id !== membership.scope.branch_id ||
        current.scope.assigned_user_id !== membership.scope.assigned_user_id ||
        current.capabilities.length !== membership.capabilities.length ||
        membership.capabilities.some((capability) => !current.capabilities.includes(capability))
      )
        throw new IdentityApiError("api", 403, "access_denied");
    },
    [api, identity, membership],
  );
  const allowed = membership
    ? areas.filter((area) => membership.capabilities.includes(area.capability))
    : [];
  const loading = state.phase === "loading" || state.phase === "area-loading";
  return (
    <div className="membership-context">
      <h3>Perfil y alcance</h3>
      <p className="help">
        Un perfil activo a la vez. Sus permisos no se combinan con los de otros perfiles.
      </p>
      {critical && (
        <p className="help" role="status">
          {supportBusy
            ? "Antes de cambiar de perfil o área, espera el resultado o reconcilia el cambio de soporte pendiente."
            : "Antes de cambiar de perfil o área, espera el resultado o reconcilia la autorización MFA pendiente."}
        </p>
      )}
      {state.notice && (
        <p className="error" role="alert" ref={alert} tabIndex={-1}>
          {state.notice}
        </p>
      )}
      {loading && (
        <p role="status" aria-atomic="true">
          {state.phase === "area-loading" ? "Verificando acceso al área…" : "Verificando perfiles…"}
        </p>
      )}
      {state.identity && (
        <>
          <label htmlFor="membership-select">Perfil disponible</label>
          <select
            id="membership-select"
            className="input"
            value={membership?.id ?? state.selectedId ?? ""}
            disabled={critical}
            onChange={(event) => {
              if (!criticalNow.current) void select(event.target.value);
            }}
            aria-describedby="membership-help"
          >
            <option value="" disabled>
              Selecciona un perfil
            </option>
            {state.identity.memberships.map((item) => {
              const option = membership?.id === item.id ? membership : item;
              return (
                <option key={item.id} value={item.id}>
                  {option.label} · {option.scope.branch_id ?? "Todo el operador"}
                </option>
              );
            })}
          </select>
          <p id="membership-help" className="help">
            Seleccionar un perfil consulta sus permisos vigentes en el servidor.
          </p>
          {state.identity.memberships.length === 0 && (
            <p role="status">No tienes perfiles disponibles. Contacta a administración.</p>
          )}
        </>
      )}
      {membership && (
        <>
          <dl className="context-details">
            <dt>Perfil activo</dt>
            <dd>{profiles[membership.profile]}</dd>
            <dt>Operador</dt>
            <dd>{membership.scope.operator_id}</dd>
            <dt>Sucursal</dt>
            <dd>{membership.scope.branch_id ?? "Todo el operador"}</dd>
            <dt>Asignación</dt>
            <dd>
              {membership.scope.assigned_user_id === null
                ? "Según el perfil"
                : "Solo tus registros asignados"}
            </dd>
          </dl>
          <nav aria-label="Áreas autorizadas" className="context-navigation">
            {allowed.map((area) => (
              <button
                key={area.id}
                type="button"
                disabled={loading || critical}
                aria-current={state.area?.area === area.id ? "page" : undefined}
                onClick={() => {
                  if (!criticalNow.current) void open(area.id);
                }}
              >
                {area.label}
                <ArrowRight aria-hidden="true" />
              </button>
            ))}
          </nav>
          {allowed.length === 0 && <p role="status">Este perfil no tiene áreas habilitadas.</p>}
          {onOpenBusinessApp && (
            <p className="actions">
              <a
                href="/app"
                className="module-link-action"
                onClick={(event) => {
                  event.preventDefault();
                  onOpenBusinessApp();
                }}
              >
                Abrir espacio de negocio
                <ArrowRight aria-hidden="true" />
              </a>
            </p>
          )}
        </>
      )}
      {state.area && (
        <section
          className="authorized-area"
          aria-labelledby="authorized-area-heading"
          tabIndex={-1}
          ref={result}
        >
          <h3 id="authorized-area-heading">
            <ShieldCheck aria-hidden="true" />
            {areas.find((area) => area.id === state.area?.area)?.label}: acceso verificado
          </h3>
          {state.area.area === "administration" && administrationApi && membership ? (
            administrationWrites && csrf ? (
              <AdministrationWorkspace
                key={JSON.stringify([membership, csrf])}
                queries={administrationApi}
                writes={administrationWrites}
                actor={membership}
                actorUserId={state.identity?.user_id}
                csrf={csrf}
                onFailure={queryFailure}
                supportApi={supportApi}
                onProtectionChange={changeProtection}
                onSupportWriteChange={changeSupportWrite}
                verifyMfaAccess={verifyMfaAccess}
              />
            ) : (
              <AdministrationQueries
                api={administrationApi}
                actor={membership}
                onFailure={queryFailure}
              />
            )
          ) : (
            <p>
              El servidor autorizó este perfil y alcance. El módulo turístico de esta área todavía
              no está implementado.
            </p>
          )}
        </section>
      )}
      <button
        type="button"
        disabled={critical}
        onClick={() => {
          if (!criticalNow.current) void refresh();
        }}
      >
        <RefreshCw aria-hidden="true" />
        Actualizar perfiles
      </button>
    </div>
  );
}
