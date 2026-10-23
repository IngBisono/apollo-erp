import { ArrowRight, RefreshCw, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import type { AdministrationWritesApi } from "../../api/administration-write-api";
import type { IdentityApi } from "../../api/identity-api";
import { AdministrationQueries } from "./AdministrationQueries";
import { AdministrationWorkspace } from "./AdministrationWorkspace";
import { areas, profiles } from "./context-navigation";
import { useMembershipContext } from "./use-membership-context";

export function MembershipContextAccess({
  api,
  administrationApi,
  administrationWrites,
  csrf,
}: {
  api: IdentityApi;
  administrationApi?: AdministrationQueriesApi;
  administrationWrites?: AdministrationWritesApi;
  csrf?: string;
}) {
  const { state, refresh, select, open, retire } = useMembershipContext(api);
  const [critical, setCritical] = useState(false);
  const criticalNow = useRef(false);
  const changeCritical = useCallback((value: boolean) => {
    criticalNow.current = value;
    setCritical(value);
  }, []);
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
          Antes de cambiar de perfil o área, espera el resultado o reconcilia la autorización MFA
          pendiente.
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
                onCriticalChange={changeCritical}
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
