import { useId, useState } from "react";
import { Input } from "../../components/Input";

export function MfaRecoveryAdministrationForm({
  onPrepare,
}: {
  onPrepare: (fields: FormData) => void;
}) {
  const prefix = useId();
  const [verified, setVerified] = useState(false);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onPrepare(new FormData(event.currentTarget));
      }}
    >
      <fieldset>
        <legend>Constancia de verificación personal</legend>
        <p className="help">
          La identidad se verifica personalmente fuera del ERP. Este formulario registra la
          constancia; no sustituye esa verificación ni crea una aprobación electrónica. No incluyas
          documentos, contraseñas ni secretos.
        </p>
        <label htmlFor={`${prefix}-reason`}>Motivo de la recuperación MFA</label>
        <textarea
          id={`${prefix}-reason`}
          className="input"
          name="reason"
          required
          maxLength={2000}
          aria-describedby={`${prefix}-limits`}
        />
        <label htmlFor={`${prefix}-evidence`}>Referencia de la constancia</label>
        <Input
          id={`${prefix}-evidence`}
          name="evidence_reference"
          required
          maxLength={200}
          autoComplete="off"
          aria-describedby={`${prefix}-limits`}
        />
        <p className="help" id={`${prefix}-limits`}>
          Motivo: máximo 2000 bytes UTF-8; permite varias líneas. Referencia: máximo 200 bytes, sin
          controles. Sin espacios al inicio o final.
        </p>
        <label>
          <input
            name="verified"
            type="checkbox"
            checked={verified}
            onChange={(event) => setVerified(event.target.checked)}
          />{" "}
          Verifiqué personalmente la identidad fuera del ERP y registré una referencia de la
          constancia.
        </label>
        <div className="actions">
          <button type="submit" className="primary" disabled={!verified}>
            Revisar autorización MFA
          </button>
        </div>
      </fieldset>
    </form>
  );
}
