import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createAdministrationQueriesApi } from "./api/administration-api";
import { createAdministrationWritesApi } from "./api/administration-write-api";
import { createIdentityApi } from "./api/identity-api";
import type { Identity, Membership } from "./api/identity-response";
import { createSessionApi } from "./api/session-api";
import { createSupportApi } from "./api/support-api";
import { createZonesApi } from "./api/zones-client";
import { createApolloAuthGateway } from "./app/auth-gateway";
import { BusinessApp } from "./app/BusinessApp";
import { ApplicationShell } from "./components/ApplicationShell";
import { AccessWorkspace } from "./features/identity/AccessWorkspace";
import { PasswordRecovery } from "./features/identity/PasswordRecovery";
import { consumePasswordRecoveryLink } from "./features/identity/password-link";
import { cleanEntryAddress, readSafeNextFromSearch } from "./lib/redirect";
import "./theme/tokens.css";
import "./styles.css";

function isBusinessPath(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/");
}

function RootEntry({
  initialTakeRecoveryLink,
}: {
  initialTakeRecoveryLink?: ReturnType<typeof consumePasswordRecoveryLink>;
}) {
  const [locationState, setLocationState] = useState(() => ({
    pathname: window.location.pathname,
    search: window.location.search,
  }));
  const locationRef = useRef(locationState);
  locationRef.current = locationState;

  useEffect(() => {
    const onPopState = () => {
      setLocationState({
        pathname: window.location.pathname,
        search: window.location.search,
      });
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const targetUrl = new URL(to, window.location.origin);
    if (targetUrl.origin !== window.location.origin) {
      return;
    }
    const nextPath = `${targetUrl.pathname}${targetUrl.search}${targetUrl.hash}`;
    const currentPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextPath !== currentPath) {
      if (options?.replace) {
        window.history.replaceState(null, "", nextPath);
      } else {
        window.history.pushState(null, "", nextPath);
      }
    }
    setLocationState({
      pathname: targetUrl.pathname,
      search: targetUrl.search,
    });
  }, []);

  const sessionApi = useMemo(() => createSessionApi(), []);
  const identityApi = useMemo(() => createIdentityApi(), []);
  const authGateway = useMemo(
    () =>
      createApolloAuthGateway({
        sessionApi,
        identityApi,
        navigate,
        getCurrentPath: () => `${window.location.pathname}${window.location.search}`,
      }),
    [identityApi, navigate, sessionApi],
  );

  const nextTarget =
    locationState.pathname === "/access" ? readSafeNextFromSearch(locationState.search) : null;

  const handleAccessSync = useCallback(
    (csrfToken: string | null, identity: Identity | null, membership: Membership | null) => {
      authGateway.syncFromAccessWorkspace(csrfToken, identity, membership);
      if (locationRef.current.pathname === "/access" && csrfToken && identity && membership) {
        const pendingNext = readSafeNextFromSearch(locationRef.current.search);
        if (pendingNext) {
          navigate(pendingNext);
        }
      }
    },
    [authGateway, navigate],
  );

  if (initialTakeRecoveryLink && locationState.pathname === "/recuperar-acceso") {
    return (
      <ApplicationShell>
        <PasswordRecovery
          api={sessionApi}
          takeLink={initialTakeRecoveryLink}
          onExit={() => navigate("/access")}
        />
      </ApplicationShell>
    );
  }

  if (locationState.pathname === "/access" || locationState.pathname === "/soporte") {
    return (
      <ApplicationShell>
        <AccessWorkspace
          api={sessionApi}
          identityApi={identityApi}
          administrationApi={createAdministrationQueriesApi()}
          administrationWrites={createAdministrationWritesApi()}
          supportApi={createSupportApi()}
          initialContext={locationState.pathname === "/soporte" ? "support" : "business"}
          onAuthSync={handleAccessSync}
          onOpenBusinessApp={
            locationState.pathname === "/access" ? () => navigate(nextTarget ?? "/app") : undefined
          }
        />
      </ApplicationShell>
    );
  }

  if (isBusinessPath(locationState.pathname)) {
    return <BusinessApp authGateway={authGateway} onNavigateExternal={navigate} />;
  }

  return <App api={createZonesApi()} />;
}

const element = document.getElementById("root");
if (!element) throw new Error("Missing application root");
const takeRecoveryLink =
  window.location.pathname === "/recuperar-acceso"
    ? consumePasswordRecoveryLink(window.location, window.history)
    : undefined;

const { pathname, search, hash } = window.location;
const entryAddress = cleanEntryAddress(pathname, search);
if (entryAddress !== `${pathname}${search}`) {
  window.history.replaceState(null, "", `${entryAddress}${hash}`);
}

createRoot(element).render(
  <StrictMode>
    <RootEntry initialTakeRecoveryLink={takeRecoveryLink} />
  </StrictMode>,
);
