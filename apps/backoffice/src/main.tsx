import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createAdministrationQueriesApi } from "./api/administration-api";
import { createAdministrationWritesApi } from "./api/administration-write-api";
import { createIdentityApi } from "./api/identity-api";
import { createSessionApi } from "./api/session-api";
import { createSupportApi } from "./api/support-api";
import { createZonesApi } from "./api/zones-client";
import { ApplicationShell } from "./components/ApplicationShell";
import { AccessWorkspace } from "./features/identity/AccessWorkspace";
import { PasswordRecovery } from "./features/identity/PasswordRecovery";
import { consumePasswordRecoveryLink } from "./features/identity/password-link";
import "./theme/tokens.css";
import "./styles.css";

const element = document.getElementById("root");
if (!element) throw new Error("Missing application root");
const takeRecoveryLink =
  window.location.pathname === "/recuperar-acceso"
    ? consumePasswordRecoveryLink(window.location, window.history)
    : undefined;
createRoot(element).render(
  <StrictMode>
    {takeRecoveryLink ? (
      <ApplicationShell>
        <PasswordRecovery
          api={createSessionApi()}
          takeLink={takeRecoveryLink}
          onExit={() => window.location.assign("/access")}
        />
      </ApplicationShell>
    ) : ["/access", "/soporte"].includes(window.location.pathname) ? (
      <ApplicationShell>
        <AccessWorkspace
          api={createSessionApi()}
          identityApi={createIdentityApi()}
          administrationApi={createAdministrationQueriesApi()}
          administrationWrites={createAdministrationWritesApi()}
          supportApi={createSupportApi()}
          initialContext={window.location.pathname === "/soporte" ? "support" : "business"}
        />
      </ApplicationShell>
    ) : (
      <App api={createZonesApi()} />
    )}
  </StrictMode>,
);
