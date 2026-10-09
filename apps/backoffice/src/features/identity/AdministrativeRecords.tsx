import type { components } from "../../api/platform-v1.generated";
import { profiles } from "./context-navigation";

type Snapshot = components["schemas"]["MembershipSnapshot"];
const instant = new Intl.DateTimeFormat("es-DO", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "America/Santo_Domingo",
});
export function AdministrativeInstant({ value }: { value: string | null }) {
  return value === null ? (
    <>Sin fecha de fin</>
  ) : (
    <time dateTime={value}>{instant.format(new Date(value))}</time>
  );
}
export function MembershipSnapshotDetails({ snapshot }: { snapshot: Snapshot }) {
  return (
    <dl className="administrative-details">
      <dt>Membresía</dt>
      <dd>{snapshot.id}</dd>
      <dt>Usuario</dt>
      <dd>{snapshot.user_id}</dd>
      <dt>Operador</dt>
      <dd>{snapshot.operator_id}</dd>
      <dt>Perfil</dt>
      <dd>{profiles[snapshot.profile]}</dd>
      <dt>Paquete</dt>
      <dd>
        Versión {snapshot.package_version} ·{" "}
        {snapshot.additional_package ?? "Sin paquete adicional"}
      </dd>
      <dt>Sucursal</dt>
      <dd>{snapshot.branch_id ?? "Todo el operador"}</dd>
      <dt>Concesión</dt>
      <dd>{snapshot.active ? "Habilitada" : "Deshabilitada"}</dd>
      <dt>Inicio de vigencia</dt>
      <dd>
        <AdministrativeInstant value={snapshot.starts_at} />
      </dd>
      <dt>Fin de vigencia</dt>
      <dd>
        <AdministrativeInstant value={snapshot.ends_at} />
      </dd>
      <dt>Revisión</dt>
      <dd>{snapshot.revision}</dd>
    </dl>
  );
}
