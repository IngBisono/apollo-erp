import { ArrowLeft, ArrowRight, History, RefreshCw, Users } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { AdministrationQueriesApi } from "../../api/administration-api";
import { hasAdministrationQueryAccess } from "../../api/administration-response";
import type { MembershipSnapshot } from "../../api/administration-write-response";
import type { Membership } from "../../api/identity-response";
import { AdministrativeInstant, MembershipSnapshotDetails } from "./AdministrativeRecords";
import { profiles } from "./context-navigation";
import { type AdministrationQuery, useAdministrationQueries } from "./use-administration-queries";
import type { MfaRecoveryTarget } from "./use-mfa-administration";

export function isCurrentMembership(
  snapshot: Pick<MembershipSnapshot, "active" | "starts_at" | "ends_at">,
) {
  const now = Date.now();
  return (
    snapshot.active &&
    Date.parse(snapshot.starts_at) <= now &&
    (snapshot.ends_at === null || now < Date.parse(snapshot.ends_at))
  );
}

export function AdministrationQueries({
  api,
  actor,
  onFailure,
  onEdit,
  onAdd,
  actionPrefix,
  focusResults = true,
  disabled = false,
  onMfaRecovery,
  actorUserId,
}: {
  api: AdministrationQueriesApi;
  actor: Membership;
  onFailure: (error: unknown, signal: AbortSignal) => void;
  onEdit?: (snapshot: MembershipSnapshot) => void;
  onAdd?: (snapshot: MembershipSnapshot) => void;
  actionPrefix?: string;
  focusResults?: boolean;
  disabled?: boolean;
  onMfaRecovery?: (target: MfaRecoveryTarget) => void;
  actorUserId?: number;
}) {
  const { query, phase, result, load } = useAdministrationQueries(api, actor, onFailure);
  const [expiredResult, setExpiredResult] = useState<typeof result>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const refresh = useRef<HTMLButtonElement>(null);
  const localPrefix = useId();
  const triggerPrefix = actionPrefix ?? localPrefix;
  const previousPhase = useRef(phase);
  const focusLoad = useRef(focusResults);
  const root = useRef<HTMLDivElement>(null);
  const focusOwner = useRef<Element | null | undefined>(undefined);
  useEffect(() => {
    if (
      focusOwner.current === undefined ||
      (phase === "loading" && previousPhase.current !== "loading")
    )
      focusOwner.current = document.activeElement;
    if (phase === "loading" && previousPhase.current !== "loading")
      focusLoad.current = focusResults;
    if (!focusResults) focusLoad.current = false;
    if (phase === "ready" && focusResults && focusLoad.current) {
      // A late load must not steal focus the user already moved to an unrelated control.
      const active = document.activeElement;
      const host = root.current;
      if (
        !active ||
        active === document.body ||
        active === focusOwner.current ||
        !host ||
        host.contains(active) ||
        active.contains(host)
      )
        heading.current?.focus();
    }
    previousPhase.current = phase;
  }, [phase, focusResults]);
  const security = hasAdministrationQueryAccess(actor, "audit.view", true);
  const auditing = hasAdministrationQueryAccess(actor, "audit.view");
  function page(number: number) {
    void load({ ...query, page: number } as AdministrationQuery);
  }
  const titles = {
    directory: "Directorio de membresías",
    history: "Historial de membresía",
    security: "Eventos de seguridad",
  };
  return (
    <div className="administrative-workspace" ref={root}>
      <h4>Consultas administrativas</h4>
      <p className="help">
        Solo lectura. Una concesión habilitada no garantiza acceso: también se verifican vigencia,
        cuenta y MFA. Fechas en America/Santo_Domingo.
      </p>
      <fieldset className="actions" disabled={disabled}>
        <legend className="sr-only">Consultas disponibles</legend>
        <button
          type="button"
          aria-pressed={query.kind === "directory"}
          onClick={() => void load({ kind: "directory", page: 1 })}
        >
          <Users aria-hidden="true" />
          Directorio
        </button>
        <button
          type="button"
          disabled={!security}
          aria-describedby={!security ? "security-scope-help" : undefined}
          aria-pressed={query.kind === "security"}
          onClick={() => void load({ kind: "security", page: 1 })}
        >
          Eventos de seguridad
        </button>
      </fieldset>
      {!security && (
        <p id="security-scope-help" className="help">
          Los eventos de seguridad requieren alcance de todo el operador; no tienen sucursal
          histórica.
        </p>
      )}
      <h5 ref={heading} tabIndex={-1}>
        {titles[query.kind]} · Página {query.page}
      </h5>
      {query.kind === "history" && <p className="help">Membresía consultada: {query.target}</p>}
      {phase === "loading" && (
        <p role="status" aria-atomic="true">
          Cargando consulta administrativa…
        </p>
      )}
      {phase === "unavailable" && (
        <p role="alert">
          {disabled
            ? "Consulta no disponible. Reconcilia la autorización MFA antes de volver a consultar."
            : "Consulta no disponible. Vuelve a intentar la consulta."}
        </p>
      )}
      <div aria-live="polite" aria-atomic="true">
        {result && result === expiredResult && (
          <p>La membresía ya no está vigente. Actualiza el directorio.</p>
        )}
      </div>
      {result && (
        <>
          {result.value.data.length === 0 && <p role="status">No hay registros en esta página.</p>}
          <ul className="administrative-records">
            {result.kind === "directory" &&
              result.value.data.map((row) => (
                <li key={row.id}>
                  <p>
                    <strong>{row.user.name}</strong> · {row.user.email}
                  </p>
                  <p>Cuenta: {row.user.active ? "Activa" : "Desactivada"}</p>
                  <p>
                    {profiles[row.profile]} · {row.branch_id ?? "Todo el operador"} · Revisión{" "}
                    {row.revision}
                  </p>
                  <p>Concesión: {row.active ? "Habilitada" : "Deshabilitada"}</p>
                  <details>
                    <summary>Detalles de membresía</summary>
                    <MembershipSnapshotDetails snapshot={row} />
                  </details>
                  {onEdit && (
                    <button
                      id={`${triggerPrefix}-revise-${row.id}`}
                      type="button"
                      aria-label={`Revisar o revocar acceso de ${row.user.email}, membresía ${row.id}`}
                      onClick={() => {
                        const { user: _user, ...snapshot } = row;
                        onEdit(snapshot);
                      }}
                    >
                      Revisar o revocar acceso
                    </button>
                  )}
                  {onAdd && (
                    <button
                      id={`${triggerPrefix}-create-${row.id}`}
                      type="button"
                      disabled={!row.user.active}
                      aria-label={`Agregar otro perfil a ${row.user.email}`}
                      onClick={() => {
                        const { user: _user, ...snapshot } = row;
                        onAdd(snapshot);
                      }}
                    >
                      Agregar otro perfil
                    </button>
                  )}
                  {auditing && (
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`Ver historial de ${row.user.email}, membresía ${row.id}`}
                      onClick={() => void load({ kind: "history", target: row.id, page: 1 })}
                    >
                      <History aria-hidden="true" />
                      Ver historial
                    </button>
                  )}
                  {onMfaRecovery &&
                    hasAdministrationQueryAccess(actor, "identity.members.manage", true) &&
                    row.user.active &&
                    isCurrentMembership(row) &&
                    row.user_id !== actorUserId && (
                      <button
                        id={`${triggerPrefix}-mfa-${row.id}`}
                        type="button"
                        aria-label={`Autorizar recuperación MFA de ${row.user.email}, membresía ${row.id}`}
                        onClick={() => {
                          // The displayed directory can outlive the membership's end time.
                          if (!isCurrentMembership(row)) {
                            setExpiredResult(result);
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
                </li>
              ))}
            {result.kind === "history" &&
              result.value.data.map((event) => (
                <li key={event.operation_id}>
                  <p>
                    <strong>Revisión {event.after.revision}</strong> ·{" "}
                    <AdministrativeInstant value={event.occurred_at} />
                  </p>
                  <p>Motivo: {event.reason}</p>
                  <p>
                    Responsable: usuario {event.actor_user_id} · Membresía{" "}
                    {event.actor_membership_id}
                  </p>
                  <p>Operación: {event.operation_id}</p>
                  <div className="snapshot-comparison">
                    <div>
                      <h6>Antes</h6>
                      {event.before ? (
                        <MembershipSnapshotDetails snapshot={event.before} />
                      ) : (
                        <p>Alta inicial: no existía una versión anterior.</p>
                      )}
                    </div>
                    <div>
                      <h6>Después</h6>
                      <MembershipSnapshotDetails snapshot={event.after} />
                    </div>
                  </div>
                </li>
              ))}
            {result.kind === "security" &&
              result.value.data.map((event) => (
                <li key={event.id}>
                  <p>
                    <strong>{event.event}</strong> ·{" "}
                    <AdministrativeInstant value={event.occurred_at} />
                  </p>
                  <p>
                    Usuario: {event.user_id} · Evento: {event.id}
                  </p>
                </li>
              ))}
          </ul>
          {result.value.has_more && query.page === 1000 && (
            <p role="status">
              Se alcanzó el límite de consulta. Contacta a administración para revisar el periodo.
            </p>
          )}
        </>
      )}
      <fieldset className="actions" disabled={disabled}>
        <legend className="sr-only">Paginación administrativa</legend>
        <button
          type="button"
          disabled={phase !== "ready" || query.page <= 1}
          onClick={() => page(query.page - 1)}
        >
          <ArrowLeft aria-hidden="true" />
          Página anterior
        </button>
        <button
          type="button"
          disabled={phase !== "ready" || !result?.value.has_more || query.page >= 1000}
          onClick={() => page(query.page + 1)}
        >
          Página siguiente
          <ArrowRight aria-hidden="true" />
        </button>
        <button
          type="button"
          ref={refresh}
          disabled={phase === "loading"}
          onClick={() => void load({ ...query, page: 1 })}
        >
          <RefreshCw aria-hidden="true" />
          Actualizar consulta
        </button>
      </fieldset>
    </div>
  );
}
