import { useId } from "react";
import type { Membership } from "../../api/identity-response";
import { Input } from "../../components/Input";
import { businessDateInput } from "./administration-intent";
import type { SupportTarget } from "./support-intent";

export function SupportChangeForm({
  actor,
  target,
  onPrepare,
  onClose,
}: {
  actor: Membership;
  target: SupportTarget;
  onPrepare: (data: FormData) => void;
  onClose: () => void;
}) {
  const id = useId();
  const snapshot = typeof target === "object" ? target : null;
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onPrepare(new FormData(event.currentTarget));
      }}
    >
      <fieldset>
        <legend>
          {target === "invite"
            ? "Invitar cuenta técnica nueva"
            : snapshot
              ? "Revisar o revocar soporte"
              : "Conceder soporte a una cuenta existente"}
        </legend>
        {target === "invite" ? (
          <>
            <label htmlFor={`${id}-name`}>Nombre de la cuenta técnica</label>
            <Input id={`${id}-name`} name="name" required maxLength={255} autoComplete="off" />
            <label htmlFor={`${id}-email`}>Correo de invitación técnica</label>
            <Input
              id={`${id}-email`}
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
            />
            <p className="help">
              Se entrega un enlace de un solo uso. La cuenta debe configurar MFA antes de entrar por
              /soporte.
            </p>
          </>
        ) : snapshot ? (
          <p>
            Usuario {snapshot.user_id} · Revisión esperada {snapshot.revision}
          </p>
        ) : (
          <>
            <label htmlFor={`${id}-user`}>ID de cuenta existente</label>
            <Input id={`${id}-user`} name="user_id" type="number" min={1} step={1} required />
            <p className="help">
              Consulta el ID en el directorio de usuarios. Solo admite cuentas ya vinculadas a este
              operador.
            </p>
          </>
        )}
        <label htmlFor={`${id}-ticket`}>Ticket de soporte</label>
        <Input
          id={`${id}-ticket`}
          name="support_ticket"
          required
          maxLength={120}
          defaultValue={snapshot?.support_ticket}
          aria-describedby={`${id}-ticket-help`}
        />
        <p id={`${id}-ticket-help`} className="help">
          Usa letras sin acentos, números, punto, guion, barra o guion bajo. No incluyas contraseñas
          ni datos personales.
        </p>
        <label htmlFor={`${id}-branch`}>Sucursal de soporte (vacía: todo el operador)</label>
        <Input
          id={`${id}-branch`}
          name="branch_id"
          maxLength={64}
          defaultValue={actor.scope.branch_id ?? snapshot?.branch_id ?? ""}
          readOnly={actor.scope.branch_id !== null}
        />
        {target !== "invite" && (
          <>
            <label htmlFor={`${id}-start`}>Inicio del soporte</label>
            <Input
              id={`${id}-start`}
              name="starts_at"
              type="datetime-local"
              step={1}
              required
              defaultValue={businessDateInput(snapshot?.starts_at ?? new Date().toISOString())}
            />
            <label htmlFor={`${id}-active`}>
              <input
                id={`${id}-active`}
                name="active"
                type="checkbox"
                defaultChecked={snapshot?.active ?? true}
              />
              Concesión de soporte habilitada
            </label>
          </>
        )}
        <label htmlFor={`${id}-end`}>Fin obligatorio del soporte</label>
        <Input
          id={`${id}-end`}
          name="ends_at"
          type="datetime-local"
          step={1}
          required
          defaultValue={snapshot ? businessDateInput(snapshot.ends_at) : ""}
        />
        <p className="help">
          Fechas en America/Santo_Domingo. Desmarca la concesión para revocarla; no se borrará su
          historial.
        </p>
        <label htmlFor={`${id}-reason`}>Motivo y constancia de aprobación personal</label>
        <textarea id={`${id}-reason`} className="input" name="reason" required maxLength={500} />
        <div className="actions">
          <button type="submit" className="primary">
            Revisar soporte antes de confirmar
          </button>
          <button type="button" onClick={onClose}>
            Cancelar edición de soporte
          </button>
        </div>
      </fieldset>
    </form>
  );
}
