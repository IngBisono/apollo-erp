import type { Enrollment } from "../../api/mfa-response";
import { Input } from "../../components/Input";

export function MfaChallengeForm({
  challenge,
  busy,
  onConfirm,
}: {
  challenge: Enrollment;
  busy: boolean;
  onConfirm: (code: string) => Promise<void>;
}) {
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const field = event.currentTarget.elements.namedItem("code");
    if (!(field instanceof HTMLInputElement)) return;
    const code = field.value;
    field.value = "";
    await onConfirm(code);
  }
  return (
    <>
      <p>
        En tu aplicación autenticadora, agrega una cuenta TOTP con esta clave secreta. Usa como
        nombre Apollo y el correo de tu cuenta.
      </p>
      <p className="help">
        La clave vence a los cinco minutos. No la compartas; todavía no estás autenticado.
      </p>
      <p>
        Clave secreta MFA: <code>{challenge.secret}</code>
      </p>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend className="sr-only">Confirmar aplicación MFA</legend>
          <label htmlFor="enrollment-code">Código MFA de configuración</label>
          <Input
            id="enrollment-code"
            name="code"
            required
            pattern="[0-9]{6}"
            minLength={6}
            maxLength={6}
            inputMode="numeric"
            autoComplete="one-time-code"
          />
          <button className="primary" type="submit">
            Confirmar configuración MFA
          </button>
        </fieldset>
      </form>
    </>
  );
}
