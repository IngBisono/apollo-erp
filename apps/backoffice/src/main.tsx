import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createAdministrationQueriesApi } from "./api/administration-api";
import { createAdministrationWritesApi } from "./api/administration-write-api";
import { createIdentityApi } from "./api/identity-api";
import { createSessionApi } from "./api/session-api";
import { createZonesApi } from "./api/zones-client";
import { ApplicationShell } from "./components/ApplicationShell";
import { AccessWorkspace } from "./features/identity/AccessWorkspace";
import "./styles.css";

const element = document.getElementById("root");
if (!element) throw new Error("Missing application root");
createRoot(element).render(
  <StrictMode>
    {window.location.pathname === "/access" ? (
      <ApplicationShell>
        <AccessWorkspace
          api={createSessionApi()}
          identityApi={createIdentityApi()}
          administrationApi={createAdministrationQueriesApi()}
          administrationWrites={createAdministrationWritesApi()}
        />
      </ApplicationShell>
    ) : (
      <App api={createZonesApi()} />
    )}
  </StrictMode>,
);
