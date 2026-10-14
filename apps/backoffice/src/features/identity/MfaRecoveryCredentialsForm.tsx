import type { MfaRecoveryEnrolmentInput } from "../../api/mfa-response";
import { Input } from "../../components/Input";

export function MfaRecoveryCredentialsForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (input: MfaRecoveryEnrolmentInput) => Promise<void>;
}) {
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const input = {
      email: String(fields.get("email") ?? ""),
      password: String(fields.get("password") ?? ""),
      authorization_token: String(fields.get("authorization_token") ?? ""),
    };
    for (const name of ["password", "authorization_token"]) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement) field.value = "";
    }
    await onSubmit(input);
  }
  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend className="sr-only">Verificar cuenta y autorización personal MFA</legend>
        <label htmlFor="recovery-enrollment-email">Correo electrónico</label>
        <Input
          id="recovery-enrollment-email"
          name="email"
          type="text"
          inputMode="email"
          required
          maxLength={254}
          autoComplete="username"
        />
        <label htmlFor="recovery-enrollment-password">Contraseña</label>
        <Input
          id="recovery-enrollment-password"
          name="password"
          type="password"
          required
          maxLength={1024}
          autoComplete="current-password"
        />
        <label htmlFor="recovery-enrollment-token">Autorización personal</label>
        <Input
          id="recovery-enrollment-token"
          name="authorization_token"
          type="password"
          required
          pattern="[a-f0-9]{64}"
          minLength={64}
          maxLength={64}
          autoComplete="off"
          aria-describedby="recovery-enrollment-help"
        />
        <p id="recovery-enrollment-help" className="help">
          Pega la autorización entregada personalmente. Vence a los diez minutos y solo permite
          iniciar un desafío. Si lo abandonas o vence, solicita otra autorización. La contraseña
          sola no recupera el acceso ni cambia permisos.
        </p>
        <button className="primary" type="submit">
          Iniciar recuperación MFA
        </button>
      </fieldset>
    </form>
  );
}
