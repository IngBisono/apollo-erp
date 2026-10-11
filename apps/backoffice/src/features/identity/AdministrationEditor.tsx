import { useEffect, useRef, useState } from "react";
import {
  AdministrationWriteError,
  type AdministrationWritesApi,
} from "../../api/administration-write-api";
import type { MembershipSnapshot } from "../../api/administration-write-response";
import type { Membership } from "../../api/identity-response";
import { AdministrationChangeForm } from "./AdministrationChangeForm";
import { AdministrationIntentDetails } from "./AdministrationIntentDetails";
import { MembershipSnapshotDetails } from "./AdministrativeRecords";
import {
  type AdministrationIntent,
  type EditorTarget,
  prepareAdministrationIntent,
} from "./administration-intent";

export function AdministrationEditor({
  api,
  actor,
  csrf,
  target,
  onClose,
  onFailure,
  onSaved,
  verifyAccess,
}: {
  api: AdministrationWritesApi;
  actor: Membership;
  csrf: string;
  target: EditorTarget | null;
  onClose: () => void;
  onFailure: (error: unknown) => void;
  onSaved: () => void;
  verifyAccess: (signal: AbortSignal) => Promise<void>;
}) {
  const [intent, setIntent] = useState<AdministrationIntent | null>(null);
  const [phase, setPhase] = useState<
    "editing" | "prepared" | "submitting" | "revalidating" | "uncertain" | "rejected" | "saved"
  >("editing");
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<MembershipSnapshot | null>(null);
  const request = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const alive = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      request.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (notice || phase === "submitting" || phase === "revalidating") status.current?.focus();
    else if (phase === "editing" || phase === "prepared") heading.current?.focus();
  }, [notice, phase]);
  function prepare(fields: FormData) {
    try {
      setIntent(prepareAdministrationIntent(fields, actor, crypto.randomUUID(), target));
      setNotice(null);
      setPhase("prepared");
    } catch {
      setNotice(
        "Revisa el nombre, correo, perfil, sucursal, fechas y motivo. No se envió ningún cambio.",
      );
    }
  }
  async function confirm() {
    if (!intent || busy.current) return;
    busy.current = true;
    setPhase("submitting");
    setNotice(null);
    const control = new AbortController();
    request.current = control;
    try {
      const result =
        intent.kind === "invite"
          ? await api.invite(actor, csrf, intent.input, control.signal)
          : intent.kind === "create"
            ? await api.create(actor, csrf, intent.input, control.signal)
            : await api.revise(actor, csrf, intent.target, intent.input, control.signal);
      if (!alive.current) return;
      setSaved(result);
      setPhase("saved");
      setNotice("Cambio confirmado por el servidor. Consulta actualizada.");
      onSaved();
    } catch (error) {
      if (!alive.current) return;
      const known = error instanceof AdministrationWriteError;
      if (
        known &&
        error.kind === "api" &&
        !error.uncertain &&
        error.status === 403 &&
        error.code === "access_denied"
      ) {
        // A command denial may concern its target, not the actor's live mandate.
        // Recheck MembersManage through the published read contract, never retry the write.
        setPhase("revalidating");
        try {
          await verifyAccess(control.signal);
        } catch (denial) {
          if (alive.current) onFailure(denial);
          return;
        }
        if (!alive.current) return;
      } else if (known && [401, 403, 419].includes(error.status ?? 0)) {
        onFailure(error);
        return;
      }
      const uncertain = !known || error.uncertain;
      setPhase(uncertain ? "uncertain" : "rejected");
      setNotice(
        uncertain
          ? "Resultado no verificado: el cambio podría haberse aplicado. No crees otra operación. Consulta el directorio o reintenta explícitamente esta misma intención."
          : "Cambio rechazado. Actualiza el directorio y revisa la concesión antes de preparar una nueva intención; no se ajustará su revisión automáticamente.",
      );
    } finally {
      busy.current = false;
    }
  }
  return (
    <section className="administrative-editor" aria-labelledby="grant-editor-heading">
      <h4 id="grant-editor-heading" ref={heading} tabIndex={-1}>
        Cambio de acceso
      </h4>
      {notice && (
        <p
          role={phase === "saved" ? "status" : "alert"}
          className={phase === "saved" ? "help" : "error"}
          ref={status}
          tabIndex={-1}
        >
          {notice}
        </p>
      )}
      {phase === "editing" && (
        <AdministrationChangeForm
          actor={actor}
          target={target}
          onPrepare={prepare}
          onCancel={onClose}
        />
      )}
      {phase === "revalidating" && (
        <p role="status" ref={status} tabIndex={-1}>
          Verificando autorización administrativa…
        </p>
      )}
      {intent && phase !== "editing" && phase !== "saved" && phase !== "revalidating" && (
        <>
          <AdministrationIntentDetails intent={intent} actor={actor} />
          {phase === "submitting" ? (
            <p role="status" ref={status} tabIndex={-1}>
              Enviando esta operación…
            </p>
          ) : (
            <div className="actions">
              {phase !== "rejected" && (
                <button type="button" className="primary" onClick={() => void confirm()}>
                  {phase === "uncertain"
                    ? "Reintentar la misma operación"
                    : "Confirmar cambio de acceso"}
                </button>
              )}
              {phase !== "uncertain" && (
                <button type="button" onClick={onClose}>
                  Cerrar sin otro intento
                </button>
              )}
            </div>
          )}
        </>
      )}
      {saved && (
        <>
          <MembershipSnapshotDetails snapshot={saved} />
          <button type="button" onClick={onClose}>
            Cerrar cambio confirmado
          </button>
        </>
      )}
    </section>
  );
}
