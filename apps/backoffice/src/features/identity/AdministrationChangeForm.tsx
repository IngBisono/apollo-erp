import { useState } from "react";
import type { Membership } from "../../api/identity-response";
import { Input } from "../../components/Input";
import { businessDateInput, type EditorTarget } from "./administration-intent";
import { profiles } from "./context-navigation";

export function AdministrationChangeForm({
  actor,
  target,
  onPrepare,
  onCancel,
}: {
  actor: Membership;
  target: EditorTarget | null;
  onPrepare: (fields: FormData) => void;
  onCancel: () => void;
}) {
  const snapshot = target?.kind === "revise" ? target.snapshot : null;
  const [profile, setProfile] = useState<Membership["profile"]>(snapshot?.profile ?? "sales");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onPrepare(new FormData(event.currentTarget));
      }}
    >
      <fieldset>
        <legend>
          {!target
            ? "Invitar una cuenta nueva"
            : target.kind === "create"
              ? "Agregar perfil a una cuenta existente"
              : "Revisar o revocar una concesión"}
        </legend>
        {!target ? (
          <>
            <label htmlFor="grant-name">Nombre de la cuenta</label>
            <Input id="grant-name" name="name" required maxLength={255} autoComplete="off" />
            <label htmlFor="grant-email">Correo de invitación</label>
            <Input
              id="grant-email"
              name="email"
              type="email"
              required
              maxLength={254}
              autoComplete="off"
            />
            <p className="help">
              No se crea una contraseña visible. El acceso inicial se entrega mediante un enlace de
              un solo uso.
            </p>
          </>
        ) : (
          <p>
            Usuario {target.snapshot.user_id}
            {target.kind === "revise"
              ? ` · Revisión esperada ${target.snapshot.revision}`
              : " · Concesión nueva"}
          </p>
        )}
        <label htmlFor="grant-profile">Perfil de trabajo</label>
        <select
          id="grant-profile"
          className="input"
          name="profile"
          value={profile}
          onChange={(event) => setProfile(event.target.value as Membership["profile"])}
        >
          {Object.entries(profiles).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <label htmlFor="grant-branch">Sucursal (vacía: todo el operador)</label>
        <Input
          id="grant-branch"
          name="branch_id"
          defaultValue={actor.scope.branch_id ?? snapshot?.branch_id ?? ""}
          readOnly={actor.scope.branch_id !== null}
          maxLength={64}
          pattern="[a-z0-9][a-z0-9-]{2,63}"
        />
        {target && (
          <>
            <label htmlFor="grant-start">Inicio de vigencia · hora dominicana</label>
            <Input
              id="grant-start"
              name="starts_at"
              type="datetime-local"
              step="1"
              required
              defaultValue={businessDateInput(snapshot?.starts_at ?? new Date().toISOString())}
            />
            <label>
              <input name="active" type="checkbox" defaultChecked={snapshot?.active ?? true} />{" "}
              Concesión habilitada
            </label>
            <p className="help">
              Desmarcarla revoca esta concesión. No desactiva la cuenta ni sus otros perfiles.
            </p>
          </>
        )}
        <label htmlFor="grant-end">Fin de vigencia · hora dominicana (opcional)</label>
        <Input
          id="grant-end"
          name="ends_at"
          type="datetime-local"
          step="1"
          defaultValue={snapshot?.ends_at ? businessDateInput(snapshot.ends_at) : ""}
        />
        {profile === "reservations" && (
          <label>
            <input
              name="payments"
              type="checkbox"
              defaultChecked={snapshot?.additional_package === "reservation-payments:v1"}
            />{" "}
            Permitir registro de pagos de reservas
          </label>
        )}
        <p className="help">
          Los permisos se validan en el servidor. Administración y Finanzas necesitan MFA. Las
          aprobaciones gerenciales se obtienen personalmente, no mediante este formulario.
        </p>
        <label htmlFor="grant-reason">Motivo del cambio</label>
        <textarea id="grant-reason" className="input" name="reason" required maxLength={500} />
        <div className="actions">
          <button type="submit" className="primary">
            Revisar antes de confirmar
          </button>
          <button type="button" onClick={onCancel}>
            Cancelar edición
          </button>
        </div>
      </fieldset>
    </form>
  );
}
