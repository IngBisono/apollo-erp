import { FlaskConical, Layers3 } from "lucide-react";
import type { ZonesApi } from "./api/zones-v1";
import { ZoneWorkspace } from "./features/zones/ZoneWorkspace";

export function App({ api }: { api: ZonesApi }) {
  return (
    <>
      <a href="#main" className="skip-link">
        Saltar al contenido
      </a>
      <header className="app-header">
        <span className="brand">
          <Layers3 aria-hidden="true" /> APOLLO <span className="brand-detail">/ Backoffice</span>
        </span>
        <span className="environment">
          <FlaskConical aria-hidden="true" /> Laboratorio local
        </span>
      </header>
      <main id="main" tabIndex={-1}>
        <ZoneWorkspace api={api} />
      </main>
      <footer>APOLLO-012 · Contrato experimental v1 · No apto para datos reales</footer>
    </>
  );
}
