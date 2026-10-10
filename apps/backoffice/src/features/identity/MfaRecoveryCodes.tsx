import { useState } from "react";

export function MfaRecoveryCodes({
  codes,
  onContinue,
}: {
  codes: readonly string[];
  onContinue: () => void;
}) {
  const [saved, setSaved] = useState(false);
  return (
    <>
      <p>
        MFA activado. Estos ocho códigos se muestran una sola vez. Guárdalos en un lugar seguro
        antes de continuar; cada código permite un único acceso.
      </p>
      <ul aria-label="Códigos de recuperación MFA">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <label>
        <input
          type="checkbox"
          checked={saved}
          onChange={(event) => setSaved(event.target.checked)}
        />{" "}
        He guardado los códigos de recuperación
      </label>
      <button className="primary" type="button" disabled={!saved} onClick={onContinue}>
        Continuar al acceso
      </button>
    </>
  );
}
