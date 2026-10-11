import { useEffect, useRef, useState } from "react";
import { Input } from "../../components/Input";

export function PasswordRecoveryForm({
  reset,
  busy,
  onSubmit,
}: {
  reset: boolean;
  busy: boolean;
  onSubmit: (
    input: { email: string } | { password: string; password_confirmation: string },
  ) => Promise<void>;
}) {
  const [notice, setNotice] = useState("");
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (notice) alert.current?.focus();
  }, [notice]);
  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (!reset) {
      await onSubmit({ email: String(fields.get("email") ?? "") });
      return;
    }
    const password = String(fields.get("password") ?? "");
    const confirmation = String(fields.get("password_confirmation") ?? "");
    for (const name of ["password", "password_confirmation"]) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement) field.value = "";
    }
    if (
      [...password].length < 12 ||
      new TextEncoder().encode(password).length > 72 ||
      password.includes("\0") ||
      password !== confirmation
    ) {
      setNotice(
        "Introduce al menos 12 caracteres, máximo 72 bytes, sin caracteres nulos. Las dos contraseñas deben coincidir.",
      );
      return;
    }
    setNotice("");
    await onSubmit({ password, password_confirmation: confirmation });
  }
  return (
    <form onSubmit={submit}>
      {notice && (
        <p ref={alert} role="alert" className="error" tabIndex={-1}>
          {notice}
        </p>
      )}
      <fieldset disabled={busy}>
        <legend className="sr-only">
          {reset ? "Nueva contraseña" : "Solicitud de recuperación"}
        </legend>
        {reset ? (
          <>
            <label htmlFor="reset-password">Nueva contraseña</label>
            <Input
              id="reset-password"
              name="password"
              type="password"
              required
              autoComplete="new-password"
              aria-describedby="reset-password-help"
            />
            <p id="reset-password-help" className="help">
              Mínimo 12 caracteres y máximo 72 bytes. Puedes pegar una contraseña; algunos
              caracteres ocupan varios bytes.
            </p>
            <label htmlFor="reset-confirmation">Confirmar nueva contraseña</label>
            <Input
              id="reset-confirmation"
              name="password_confirmation"
              type="password"
              required
              autoComplete="new-password"
            />
          </>
        ) : (
          <>
            <label htmlFor="recovery-email">Correo electrónico de acceso</label>
            <Input
              id="recovery-email"
              name="email"
              type="text"
              inputMode="email"
              required
              autoComplete="username"
            />
          </>
        )}
        <div className="actions">
          <button className="primary" type="submit">
            {reset ? "Cambiar contraseña" : "Solicitar enlace"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
