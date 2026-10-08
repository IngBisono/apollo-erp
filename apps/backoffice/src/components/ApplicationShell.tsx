import { FlaskConical, Layers3 } from "lucide-react";
import type { ReactNode } from "react";

export function ApplicationShell({ children }: { children: ReactNode }) {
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
        {children}
      </main>
      <footer>Plataforma en desarrollo · Entorno local · No apto para datos reales</footer>
    </>
  );
}
