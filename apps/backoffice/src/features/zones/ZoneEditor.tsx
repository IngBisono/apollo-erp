import { useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/zones-client";
import type { Zone, ZoneInput, ZonesApi } from "../../api/zones-v1";
import { Input } from "../../components/Input";

interface Props {
  zone: Zone | null;
  api: ZonesApi;
  onSaved: () => void;
  onCancel: () => void;
}

export function ZoneEditor({ zone, api, onSaved, onCancel }: Props) {
  const [input, setInput] = useState<ZoneInput>({ code: zone?.code ?? "", name: zone?.name ?? "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function save(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const normalized = { code: input.code.trim(), name: input.name.trim() };
      if (zone) await api.update(zone, normalized);
      else await api.create(normalized);
      onSaved();
    } catch (failure) {
      setError(
        failure instanceof ApiError
          ? failure.message
          : "No se pudo confirmar el guardado. Actualiza el listado antes de volver a intentarlo.",
      );
      setSaving(false);
    }
  }

  return (
    <section className="editor" aria-labelledby="editor-heading">
      <p className="eyebrow">RECURSO DE PRUEBA</p>
      <h2 id="editor-heading" ref={heading} tabIndex={-1}>
        {zone ? "Editar zona" : "Nueva zona"}
      </h2>
      <p className="muted">Solo datos ficticios. Este formulario no configura servicios reales.</p>
      <form onSubmit={save}>
        <fieldset disabled={saving}>
          <legend className="sr-only">Datos de la zona de prueba</legend>
          <label htmlFor="zone-code">
            Código <span className="muted">(obligatorio)</span>
          </label>
          <Input
            id="zone-code"
            required
            minLength={2}
            maxLength={12}
            pattern="[A-Z0-9\-]{2,12}"
            value={input.code}
            aria-describedby="code-help"
            autoComplete="off"
            onChange={(event) => setInput({ ...input, code: event.target.value.toUpperCase() })}
          />
          <p id="code-help" className="help">
            De 2 a 12 letras A–Z, números o guiones.
          </p>
          <label htmlFor="zone-name">
            Nombre <span className="muted">(obligatorio)</span>
          </label>
          <Input
            id="zone-name"
            required
            minLength={2}
            maxLength={80}
            value={input.name}
            autoComplete="off"
            onChange={(event) => setInput({ ...input, name: event.target.value })}
          />
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="actions">
            <button type="submit" className="primary">
              {saving ? "Guardando…" : "Guardar zona"}
            </button>
            <button type="button" onClick={onCancel}>
              Cancelar
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
