import { useCallback, useEffect, useId, useRef, useState } from "react";
import { hasAdministrationQueryAccess } from "../../api/administration-response";
import type { Membership } from "../../api/identity-response";
import type { SupportApi } from "../../api/support-api";
import { isCurrentMembership } from "./AdministrationQueries";
import { AdministrativeInstant } from "./AdministrativeRecords";
import { SupportEditor } from "./SupportEditor";
import type { SupportTarget, SupportWriteState } from "./support-intent";
import type { MfaRecoveryTarget } from "./use-mfa-administration";
import { useSupportQuery } from "./use-support-query";

type Props = {
  api: SupportApi;
  actor: Membership;
  csrf: string;
  onFailure: (error: unknown) => void;
  onWriteChange?: (state: SupportWriteState) => void;
  /** True while the support editor is open, so the workspace can keep MFA recovery exclusive. */
  onEditorChange?: (open: boolean) => void;
  /** True while an MFA recovery is open: grant changes must wait for it to close. */
  recoveryOpen?: boolean;
  /** Reuses the existing MFA recovery flow; omitted while another editor owns the workspace. */
  onMfaRecovery?: (target: MfaRecoveryTarget) => void;
  actorUserId?: number;
};
export function SupportAdministration(props: Props) {
  return hasAdministrationQueryAccess(props.actor, "identity.members.manage") ? (
    <SupportManagement {...props} />
  ) : null;
}
function SupportManagement({
  api,
  actor,
  csrf,
  onFailure,
  onWriteChange,
  onEditorChange,
  recoveryOpen = false,
  onMfaRecovery,
  actorUserId,
}: Props) {
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<{ target: SupportTarget } | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const read = useCallback(
    (signal: AbortSignal) => api.directory(actor, page, signal),
    [api, actor, page],
  );
  const query = useSupportQuery(read, onFailure, true);
  const [expired, setExpired] = useState<{
    data: typeof query.data;
    label: string;
  } | null>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const recoveryHelp = useId();
  const [verifying, setVerifying] = useState(false);
  const verifyHelp = useId();
  const [unconfirmed, setUnconfirmed] = useState(false);
  const focusAfterRetry = useRef(false);
  useEffect(() => {
    if (verifying && !query.loading && query.data && !query.notice) {
      setVerifying(false);
      // The retry control unmounts on success: keep keyboard focus on a stable control.
      if (focusAfterRetry.current) refresh.current?.focus();
      focusAfterRetry.current = false;
    }
  }, [verifying, query.loading, query.data, query.notice]);
  useEffect(() => {
    onEditorChange?.(!!editor);
  }, [editor, onEditorChange]);
  useEffect(() => () => onEditorChange?.(false), [onEditorChange]);
  const id = useId();
  const root = useRef<HTMLElement>(null);
  const opener = useRef<string | null>(null);
  useEffect(() => {
    if (editor || !opener.current) return;
    const control = document.getElementById(opener.current);
    if (control && root.current?.contains(control)) control.focus();
    if (document.activeElement !== control) root.current?.focus();
    opener.current = null;
  }, [editor]);
  function edit(target: SupportTarget) {
    setUnconfirmed(false);
    opener.current = document.activeElement?.id ?? null;
    setEditor({ target });
  }
  return (
    <section ref={root} tabIndex={-1} aria-labelledby={id}>
      <h4 id={id}>Administrar soporte temporal</h4>
      <p className="help">
        El Administrador general registra la aprobación personal, el ticket y el fin. El técnico
        solo podrá comprobar su acceso; no recibe permisos de negocio.
      </p>
      {recoveryOpen && (
        <p id={recoveryHelp} role="status" className="help">
          Cierra la recuperación MFA antes de cambiar una concesión de soporte.
        </p>
      )}
      {verifying && (
        <p id={verifyHelp} role="status" className="help">
          {query.notice
            ? "No se pudo actualizar el directorio. Las ediciones siguen deshabilitadas hasta recargarlo."
            : "Actualizando el directorio de soporte tras descartar la operación…"}
          {query.notice && (
            <>
              {" "}
              <button
                type="button"
                onClick={() => {
                  focusAfterRetry.current = true;
                  query.reload();
                }}
              >
                Reintentar la actualización del directorio
              </button>
            </>
          )}
        </p>
      )}
      {unconfirmed && !verifying && !editor && (
        <p role="status" className="help">
          El resultado de la operación descartada sigue sin confirmarse y podría reflejarse más
          tarde. Revisa de nuevo el directorio y el historial antes de repetir el cambio.{" "}
          <button type="button" onClick={() => setUnconfirmed(false)}>
            Descartar aviso
          </button>
        </p>
      )}
      {!editor && (
        <div className="actions">
          <button
            id={`${id}-invite`}
            type="button"
            disabled={recoveryOpen || verifying}
            aria-describedby={verifying ? verifyHelp : recoveryOpen ? recoveryHelp : undefined}
            onClick={() => edit("invite")}
          >
            Invitar cuenta de soporte
          </button>
          <button
            id={`${id}-create`}
            type="button"
            disabled={recoveryOpen || verifying}
            aria-describedby={verifying ? verifyHelp : recoveryOpen ? recoveryHelp : undefined}
            onClick={() => edit("create")}
          >
            Conceder soporte a cuenta existente
          </button>
        </div>
      )}
      {editor && (
        <SupportEditor
          api={api}
          actor={actor}
          csrf={csrf}
          target={editor.target}
          onClose={() => setEditor(null)}
          onSaved={query.reload}
          onFailure={onFailure}
          onPendingChange={onWriteChange}
          onDiscard={() => {
            setVerifying(true);
            setUnconfirmed(true);
            query.reload();
          }}
        />
      )}
      {query.loading && <p role="status">Consultando concesiones de soporte…</p>}
      {query.notice && (
        <p className="error" role="alert" tabIndex={-1} ref={query.status}>
          {query.notice}
        </p>
      )}
      {query.data && (
        <>
          {query.data.data.length === 0 && <p>No hay concesiones de soporte en esta página.</p>}
          {query.data.data.map((row) => (
            <article
              key={row.id}
              className="administrative-editor"
              aria-labelledby={`${id}-${row.id}`}
            >
              <h5 id={`${id}-${row.id}`}>{row.support_ticket}</h5>
              <dl className="administrative-details">
                <dt>Cuenta</dt>
                <dd>
                  {row.user.name} · {row.user.email} · ID {row.user_id}
                </dd>
                <dt>Cuenta activa</dt>
                <dd>{row.user.active ? "Sí" : "No"}</dd>
                <dt>Membresía</dt>
                <dd>{row.id}</dd>
                <dt>Operador</dt>
                <dd>{row.operator_id}</dd>
                <dt>Sucursal</dt>
                <dd>{row.branch_id ?? "Todo el operador"}</dd>
                <dt>Revisión</dt>
                <dd>{row.revision}</dd>
                <dt>Concesión</dt>
                <dd>
                  {row.active ? "Habilitada (sujeta a vigencia y cuenta activa)" : "Revocada"}
                </dd>
                <dt>Inicio</dt>
                <dd>
                  <AdministrativeInstant value={row.starts_at} />
                </dd>
                <dt>Fin</dt>
                <dd>
                  <AdministrativeInstant value={row.ends_at} />
                </dd>
              </dl>
              <div className="actions">
                <button
                  id={`${id}-edit-${row.id}`}
                  type="button"
                  disabled={!!editor || recoveryOpen || verifying}
                  aria-describedby={
                    verifying ? verifyHelp : recoveryOpen ? recoveryHelp : undefined
                  }
                  onClick={() => {
                    const { user: _user, ...snapshot } = row;
                    edit(snapshot);
                  }}
                >
                  Revisar soporte {row.support_ticket}
                </button>
                {hasAdministrationQueryAccess(actor, "audit.view") && (
                  <button type="button" onClick={() => setHistory(row.id)}>
                    Historial de soporte {row.support_ticket}
                  </button>
                )}
                {onMfaRecovery &&
                  !editor &&
                  hasAdministrationQueryAccess(actor, "identity.members.manage", true) &&
                  row.user.active &&
                  isCurrentMembership(row) &&
                  row.user_id !== actorUserId && (
                    <button
                      id={`${id}-mfa-${row.id}`}
                      type="button"
                      aria-label={`Autorizar recuperación MFA de ${row.user.email}, membresía ${row.id}`}
                      onClick={() => {
                        // The displayed directory can outlive the grant. Announce it and keep
                        // focus on a stable control before the stale row stops offering actions.
                        if (!isCurrentMembership(row)) {
                          setExpired({
                            data: query.data,
                            label: `${row.support_ticket} de ${row.user.name} (${row.user.email}), membresía ${row.id}, fin ${row.ends_at}`,
                          });
                          refresh.current?.focus();
                          return;
                        }
                        onMfaRecovery({
                          user_id: row.user_id,
                          name: row.user.name,
                          email: row.user.email,
                        });
                      }}
                    >
                      Autorizar recuperación MFA
                    </button>
                  )}
              </div>
            </article>
          ))}
          <nav className="actions" aria-label="Páginas de soporte">
            <button
              type="button"
              disabled={page <= 1 || !!editor}
              onClick={() => {
                setHistory(null);
                setPage((value) => value - 1);
              }}
            >
              Soporte: página anterior
            </button>
            <span>Página {page}</span>
            <button
              type="button"
              disabled={!query.data.has_more || page >= 1000 || !!editor}
              onClick={() => {
                setHistory(null);
                setPage((value) => value + 1);
              }}
            >
              Soporte: página siguiente
            </button>
          </nav>
        </>
      )}
      <div aria-live="polite" aria-atomic="true">
        {query.data && query.data === expired?.data && (
          <p>
            La concesión de soporte {expired.label} ya no está vigente. Actualiza el directorio.
          </p>
        )}
      </div>
      <button ref={refresh} type="button" disabled={query.loading} onClick={query.reload}>
        Actualizar directorio de soporte
      </button>
      {history && (
        <SupportHistoryPanel
          key={history}
          api={api}
          actor={actor}
          id={history}
          onFailure={onFailure}
        />
      )}
    </section>
  );
}

function SupportHistoryPanel({ api, actor, id, onFailure }: Omit<Props, "csrf"> & { id: string }) {
  const [page, setPage] = useState(1);
  const read = useCallback(
    (signal: AbortSignal) => api.history(actor, id, page, signal),
    [api, actor, id, page],
  );
  const query = useSupportQuery(read, onFailure);
  const heading = useRef<HTMLHeadingElement>(null);
  const field = useId();
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section aria-labelledby={field}>
      <h5 id={field} tabIndex={-1} ref={heading}>
        Historial del soporte seleccionado
      </h5>
      {query.loading && <p role="status">Consultando historial de soporte…</p>}
      {query.notice && (
        <p role="alert" className="error" tabIndex={-1} ref={query.status}>
          {query.notice}
        </p>
      )}
      {query.data && (
        <>
          {query.data.data.length === 0 && <p>No hay cambios en esta página.</p>}
          {query.data.data.map((event) => (
            <dl key={event.operation_id} className="administrative-details">
              <dt>Operación</dt>
              <dd>{event.operation_id}</dd>
              <dt>Registrada</dt>
              <dd>
                <AdministrativeInstant value={event.occurred_at} />
              </dd>
              <dt>Administrador</dt>
              <dd>
                {event.actor_user_id} · {event.actor_membership_id}
              </dd>
              <dt>Motivo y constancia</dt>
              <dd>{event.reason}</dd>
              <dt>Revisión anterior</dt>
              <dd>{event.before?.revision ?? "Concesión nueva"}</dd>
              <dt>Revisión resultante</dt>
              <dd>{event.after.revision}</dd>
              <dt>Ticket anterior → nuevo</dt>
              <dd>
                {event.before?.support_ticket ?? "—"} → {event.after.support_ticket}
              </dd>
              <dt>Habilitada antes → después</dt>
              <dd>
                {event.before === null ? "—" : event.before.active ? "Sí" : "No"} →{" "}
                {event.after.active ? "Sí" : "No"}
              </dd>
              <dt>Fin anterior</dt>
              <dd>{event.before ? <AdministrativeInstant value={event.before.ends_at} /> : "—"}</dd>
              <dt>Fin resultante</dt>
              <dd>
                <AdministrativeInstant value={event.after.ends_at} />
              </dd>
              <dt>Sucursal anterior → nueva</dt>
              <dd>
                {event.before ? (event.before.branch_id ?? "Todo el operador") : "—"} →{" "}
                {event.after.branch_id ?? "Todo el operador"}
              </dd>
              <dt>Inicio anterior</dt>
              <dd>
                {event.before ? <AdministrativeInstant value={event.before.starts_at} /> : "—"}
              </dd>
              <dt>Inicio resultante</dt>
              <dd>
                <AdministrativeInstant value={event.after.starts_at} />
              </dd>
            </dl>
          ))}
          <div className="actions">
            <button
              type="button"
              disabled={page === 1}
              onClick={() => setPage((value) => value - 1)}
            >
              Historial de soporte: anterior
            </button>
            <button
              type="button"
              disabled={!query.data.has_more || page >= 1000}
              onClick={() => setPage((value) => value + 1)}
            >
              Historial de soporte: siguiente
            </button>
          </div>
        </>
      )}
      <button type="button" disabled={query.loading} onClick={query.reload}>
        Actualizar historial de soporte
      </button>
    </section>
  );
}
