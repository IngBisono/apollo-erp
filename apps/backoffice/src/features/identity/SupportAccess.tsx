import { useCallback, useEffect, useId, useState } from "react";
import type { SupportApi } from "../../api/support-api";
import { AdministrativeInstant } from "./AdministrativeRecords";
import { useSupportQuery } from "./use-support-query";

const keepLocal = () => {};

export function SupportAccess({
  api,
  onFailure = keepLocal,
}: {
  api: SupportApi;
  onFailure?: (error: unknown) => void;
}) {
  const read = useCallback((signal: AbortSignal) => api.identity(signal), [api]);
  const {
    data: identity,
    denied,
    notice,
    loading,
    status,
    reload,
    retire,
  } = useSupportQuery(read, onFailure, false, true);
  const [selected, setSelected] = useState("");
  const field = useId();
  useEffect(() => {
    window.addEventListener("focus", reload);
    return () => window.removeEventListener("focus", reload);
  }, [reload]);
  const context =
    identity?.memberships.find((row) => row.id === selected) ?? identity?.memberships[0];
  useEffect(() => {
    if (!context) return;
    const delay = Date.parse(context.ends_at) - Date.now();
    // The server remains the authority. Retire visible authorization at its known end too.
    const timer = window.setTimeout(
      () => {
        if (Date.now() < Date.parse(context.ends_at)) {
          reload();
          return;
        }
        retire("La vigencia del acceso técnico terminó. Actualiza para verificar otra concesión.");
      },
      Math.max(0, Math.min(delay, 2147483647)),
    );
    return () => window.clearTimeout(timer);
  }, [context, reload, retire]);
  return (
    <section aria-labelledby={`${field}-heading`}>
      <h3 id={`${field}-heading`}>Diagnóstico de acceso técnico</h3>
      <p className="help">
        Acceso temporal y de solo lectura. No permite consultar reservas, clientes, proveedores,
        costos ni finanzas.
      </p>
      {loading && <p role="status">Verificando soporte temporal…</p>}
      {notice && (
        <p className="error" role="alert" ref={status} tabIndex={-1}>
          {notice}
        </p>
      )}
      {((identity && identity.memberships.length === 0) || denied) && (
        <p role="status">No tienes concesiones técnicas vigentes.</p>
      )}
      {identity && identity.memberships.length > 0 && (
        <>
          <label htmlFor={field}>Concesión técnica</label>
          <select
            id={field}
            className="input"
            value={context?.id ?? ""}
            onChange={(event) => setSelected(event.target.value)}
          >
            {identity.memberships.map((row) => (
              <option key={row.id} value={row.id}>
                {row.support_ticket}
              </option>
            ))}
          </select>
        </>
      )}
      {context && (
        <dl className="administrative-details">
          <dt>Conexión y autorización</dt>
          <dd>Verificadas por el servidor</dd>
          <dt>Operador</dt>
          <dd>{context.scope.operator_id}</dd>
          <dt>Sucursal</dt>
          <dd>{context.scope.branch_id ?? "Todo el operador"}</dd>
          <dt>Ticket</dt>
          <dd>{context.support_ticket}</dd>
          <dt>Fin del acceso</dt>
          <dd>
            <AdministrativeInstant value={context.ends_at} />
          </dd>
          <dt>Revisión de la concesión</dt>
          <dd>{context.revision}</dd>
        </dl>
      )}
      <button type="button" disabled={loading} onClick={reload}>
        Actualizar acceso técnico
      </button>
    </section>
  );
}
