import type { Membership } from "../../api/identity-response";
import { AdministrativeInstant } from "./AdministrativeRecords";
import type { AdministrationIntent } from "./administration-intent";
import { profiles } from "./context-navigation";

export function AdministrationIntentDetails({
  intent,
  actor,
}: {
  intent: AdministrationIntent;
  actor: Membership;
}) {
  return (
    <>
      <p>
        Operación: <code>{intent.input.operation_id}</code>. Conserva este identificador si se
        interrumpe la conexión.
      </p>
      <dl className="administrative-details">
        <dt>Acción</dt>
        <dd>
          {intent.kind === "invite"
            ? "Invitar cuenta"
            : intent.kind === "create"
              ? "Crear concesión"
              : intent.input.active
                ? "Revisar concesión"
                : "Revocar concesión"}
        </dd>
        <dt>Destinatario</dt>
        <dd>
          {intent.kind === "invite"
            ? `${intent.input.name} · ${intent.input.email}`
            : `Usuario ${intent.input.user_id}`}
        </dd>
        <dt>Operador</dt>
        <dd>{actor.scope.operator_id}</dd>
        <dt>Perfil</dt>
        <dd>{profiles[intent.input.profile]}</dd>
        <dt>Sucursal</dt>
        <dd>{intent.input.branch_id ?? "Todo el operador"}</dd>
        <dt>Paquete adicional</dt>
        <dd>{intent.input.additional_package ?? "Ninguno"}</dd>
        <dt>Inicio</dt>
        <dd>
          {intent.kind === "invite" ? (
            "Al confirmar la invitación"
          ) : (
            <AdministrativeInstant value={intent.input.starts_at} />
          )}
        </dd>
        <dt>Fin</dt>
        <dd>
          <AdministrativeInstant value={intent.input.ends_at ?? null} />
        </dd>
        <dt>Motivo</dt>
        <dd>{intent.input.reason}</dd>
      </dl>
    </>
  );
}
