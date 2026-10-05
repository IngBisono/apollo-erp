import { ChevronLeft, ChevronRight, MapPin, Pencil, Plus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { pageSize, type Zone, type ZonePage, type ZonesApi } from "../../api/zones-v1";
import { ZoneEditor } from "./ZoneEditor";

export function ZoneWorkspace({ api }: { api: ZonesApi }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<ZonePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editor, setEditor] = useState<Zone | "new" | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (editor === null) opener.current?.focus();
  }, [editor]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: revision explicitly reloads an unchanged page after saves or retries.
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api
      .list(page, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("No se pudo cargar el listado. Puedes volver a intentarlo.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [api, page, revision]);

  function open(zone: Zone | "new", button: HTMLButtonElement) {
    opener.current = button;
    setEditor(zone);
    setNotice("");
  }
  function close() {
    setEditor(null);
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">CONFIGURACIÓN / LABORATORIO</p>
          <h1>Zonas de prueba</h1>
          <p className="muted">
            Primer recorrido: listar, crear y editar mediante un contrato HTTP.
          </p>
        </div>
        <button
          className="primary"
          type="button"
          disabled={editor !== null}
          onClick={(event) => open("new", event.currentTarget)}
        >
          <Plus aria-hidden="true" /> Nueva zona
        </button>
      </div>
      <p className="lab-notice">
        <strong>Entorno sintético.</strong> Solo datos de prueba y almacenamiento desechable. No
        ingresar información real de clientes ni de operaciones.
      </p>
      <p className="status" role="status">
        {notice}
      </p>
      <div className={`workspace ${editor ? "with-editor" : ""}`}>
        <section className="list-panel" aria-label="Listado de zonas">
          <div className="list-toolbar">
            <span>
              <MapPin aria-hidden="true" /> Catálogo de ejemplo
            </span>
            <button
              type="button"
              disabled={loading || editor !== null}
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw aria-hidden="true" /> Actualizar
            </button>
          </div>
          {loading ? (
            <p className="list-state" role="status">
              Cargando zonas…
            </p>
          ) : error ? (
            <div className="list-state">
              <p role="alert" className="error">
                {error}
              </p>
              <button type="button" onClick={() => setRevision((value) => value + 1)}>
                Reintentar
              </button>
            </div>
          ) : result?.data.length === 0 ? (
            <p className="list-state">No hay zonas en esta página.</p>
          ) : (
            // biome-ignore lint/a11y/noNoninteractiveTabindex: A horizontal scroll region needs its own keyboard stop when row controls are disabled.
            <section className="table-scroll" tabIndex={0} aria-label="Tabla de zonas desplazable">
              <table>
                <caption className="sr-only">Zonas sintéticas, códigos y acciones</caption>
                <thead>
                  <tr>
                    <th scope="col">Código</th>
                    <th scope="col">Nombre</th>
                    <th scope="col">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {result?.data.map((zone) => (
                    <tr key={zone.id}>
                      <td className="code">{zone.code}</td>
                      <th scope="row">{zone.name}</th>
                      <td>
                        <button
                          type="button"
                          disabled={editor !== null}
                          aria-label={`Editar ${zone.name}`}
                          onClick={(event) => open(zone, event.currentTarget)}
                        >
                          <Pencil aria-hidden="true" />
                          <span>Editar</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          <div className="pagination">
            <span>
              {result && !loading && !error ? `${result.total} zonas · ` : ""}Página {page}
            </span>
            <div className="actions">
              <button
                type="button"
                aria-label="Página anterior"
                disabled={page <= 1 || loading || editor !== null}
                onClick={() => setPage((value) => value - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Página siguiente"
                disabled={
                  !result ||
                  !!error ||
                  page * pageSize >= result.total ||
                  loading ||
                  editor !== null
                }
                onClick={() => setPage((value) => value + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </button>
            </div>
          </div>
        </section>
        {editor !== null && (
          <ZoneEditor
            key={editor === "new" ? "new" : editor.id}
            zone={editor === "new" ? null : editor}
            api={api}
            onCancel={close}
            onSaved={() => {
              close();
              setNotice("Zona guardada en el laboratorio.");
              setPage(1);
              setRevision((value) => value + 1);
            }}
          />
        )}
      </div>
    </>
  );
}
