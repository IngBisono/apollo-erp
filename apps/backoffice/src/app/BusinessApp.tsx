import { QueryClientProvider } from "@tanstack/react-query";
import { type RouterHistory, RouterProvider } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ApplicationShell } from "../components/ApplicationShell";
import { StatePanel } from "../components/StatePanel";
import { es } from "../i18n/es";
import type { AuthGateway } from "./auth-gateway";
import { createBusinessQueryClient } from "./query-client";
import { createBusinessRouter } from "./router";

export function BusinessApp({
  authGateway,
  onNavigateExternal,
  currentPath,
  history,
}: {
  authGateway: AuthGateway;
  onNavigateExternal: (to: string) => void;
  currentPath: string;
  history?: RouterHistory;
}) {
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const [bootstrapping, setBootstrapping] = useState(true);

  const queryClient = useMemo(() => createBusinessQueryClient(authGateway), [authGateway]);
  const router = useMemo(
    () =>
      createBusinessRouter({
        authGateway,
        queryClient,
        onNavigateExternal,
        history,
      }),
    [authGateway, queryClient, onNavigateExternal, history],
  );

  const currentPathRef = useRef(currentPath);
  currentPathRef.current = currentPath;

  useEffect(() => {
    const controller = new AbortController();
    setBootstrapping(true);
    void authGateway.bootstrap(controller.signal).then((resolved) => {
      if (controller.signal.aborted) return;
      setBootstrapping(false);
      if (resolved.status !== "ready") {
        authGateway.navigateToLogin(currentPathRef.current);
      }
    });
    return () => {
      controller.abort();
    };
  }, [authGateway]);

  useEffect(() => {
    if (!bootstrapping && snapshot.status !== "ready") {
      authGateway.navigateToLogin(currentPathRef.current);
    }
  }, [authGateway, bootstrapping, snapshot.status]);

  if (bootstrapping || snapshot.status !== "ready") {
    return (
      <ApplicationShell>
        <StatePanel
          kind="loading"
          title={bootstrapping ? es.auth.checking : es.auth.redirectingToAccess}
        />
      </ApplicationShell>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
