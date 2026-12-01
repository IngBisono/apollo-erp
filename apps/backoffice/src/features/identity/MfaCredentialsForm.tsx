import type { EnrollmentCredentials } from "../../api/mfa-response";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";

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
        <FormField
          id="enrollment-email"
          label="Correo electrónico"
          name="email"
          type="text"
          inputMode="email"
          required
          maxLength={254}
          autoComplete="username"
        />
        <FormField
          id="enrollment-password"
          label="Contraseña"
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
        <Button variant="primary" type="submit" pending={busy}>
          Iniciar configuración MFA
        </Button>
      </fieldset>
    </form>
  );
}
