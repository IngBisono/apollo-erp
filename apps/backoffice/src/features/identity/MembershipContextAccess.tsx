import { ArrowRight, RefreshCw, ShieldCheck } from "lucide-react";
import { useEffect, useRef } from "react";
import type { IdentityApi } from "../../api/identity-api";
import { areas, profiles } from "./context-navigation";
import { useMembershipContext } from "./use-membership-context";

export function MembershipContextAccess({ api }: { api: IdentityApi }) {
  const { state, refresh, select, open } = useMembershipContext(api);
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
            onChange={(event) => void select(event.target.value)}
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
                disabled={loading}
                aria-current={state.area?.area === area.id ? "page" : undefined}
                onClick={() => void open(area.id)}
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
          <p>
            El servidor autorizó este perfil y alcance. El módulo turístico de esta área todavía no
            está implementado.
          </p>
        </section>
      )}
      <button type="button" onClick={() => void refresh()}>
        <RefreshCw aria-hidden="true" />
        Actualizar perfiles
      </button>
    </div>
  );
}
