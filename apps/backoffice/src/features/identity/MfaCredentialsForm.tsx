import type { EnrollmentCredentials } from "../../api/mfa-response";
import { Input } from "../../components/Input";

export function MfaCredentialsForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (input: EnrollmentCredentials) => Promise<void>;
}) {
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const input = {
      email: String(fields.get("email") ?? ""),
      password: String(fields.get("password") ?? ""),
    };
    const password = form.elements.namedItem("password");
    if (password instanceof HTMLInputElement) password.value = "";
    await onSubmit(input);
  }
  return (
    <form onSubmit={submit}>
      <fieldset disabled={busy}>
        <legend className="sr-only">Verificar cuenta para configurar MFA</legend>
        <label htmlFor="enrollment-email">Correo electrónico</label>
        <Input
          id="enrollment-email"
          name="email"
          type="text"
          inputMode="email"
          required
          maxLength={254}
          autoComplete="username"
        />
        <label htmlFor="enrollment-password">Contraseña</label>
        <Input
          id="enrollment-password"
          name="password"
          type="password"
          required
          maxLength={1024}
          autoComplete="current-password"
        />
        <p className="help">
          Solo permite configurar MFA si la cuenta todavía no lo tiene activo. No desactiva ni
          reemplaza factores existentes.
        </p>
        <button className="primary" type="submit">
          Iniciar configuración MFA
        </button>
      </fieldset>
    </form>
  );
}
