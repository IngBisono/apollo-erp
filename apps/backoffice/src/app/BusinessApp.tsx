import { QueryClientProvider } from "@tanstack/react-query";
import { type RouterHistory, RouterProvider } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ApplicationShell } from "../components/ApplicationShell";
import { StatePanel } from "../components/StatePanel";
import { es } from "../i18n/es";
import type { AuthGateway } from "./auth-gateway";
import { attachCacheIsolation, createBusinessQueryClient } from "./query-client";
import { createBusinessRouter } from "./router";

export function BusinessApp({
  authGateway,
  onNavigateExternal,
  history,
}: {
  authGateway: AuthGateway;
  onNavigateExternal: (to: string, options?: { replace?: boolean }) => void;
  currentPath?: string;
  history?: RouterHistory;
}) {
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const [bootstrapping, setBootstrapping] = useState(true);
  const [bootstrapAttempt, setBootstrapAttempt] = useState(0);

  const queryClient = useMemo(
    () => createBusinessQueryClient(authGateway, { attachListener: false }),
    [authGateway],
  );

  useEffect(() => attachCacheIsolation(queryClient, authGateway), [authGateway, queryClient]);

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

  const retryBootstrap = useCallback(() => {
    setBootstrapAttempt((attempt) => attempt + 1);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: bootstrapAttempt triggers an explicit user retry of bootstrap.
  useEffect(() => {
    const controller = new AbortController();
    setBootstrapping(true);
    void authGateway.bootstrap(controller.signal).then((resolved) => {
      if (controller.signal.aborted) return;
      setBootstrapping(false);
      if (resolved.status === "unauthenticated" || resolved.status === "needs_membership") {
        authGateway.navigateToLogin(undefined, { replace: true });
      }
    });
    return () => {
      controller.abort();
    };
  }, [authGateway, bootstrapAttempt]);

  if (bootstrapping) {
    return (
      <ApplicationShell>
        <StatePanel kind="loading" title={es.auth.checking} />
      </ApplicationShell>
    );
  }

  if (snapshot.status === "bootstrap_error") {
    return (
      <ApplicationShell>
        <StatePanel
          kind="error"
          title={es.auth.bootstrapErrorTitle}
          description={snapshot.message}
          onRetry={retryBootstrap}
        />
      </ApplicationShell>
    );
  }

  if (snapshot.status === "logging_out") {
    return (
      <ApplicationShell>
        <StatePanel kind="loading" title={es.auth.loggingOut} />
      </ApplicationShell>
    );
  }

  if (snapshot.status === "logout_failed") {
    return (
      <ApplicationShell>
        <StatePanel
          kind="error"
          title={es.auth.logoutFailedTitle}
          description={snapshot.message}
          onRetry={() => void authGateway.logout()}
          secondaryAction={{ label: es.auth.returnToWork, onClick: retryBootstrap }}
        />
      </ApplicationShell>
    );
  }

  if (snapshot.status !== "ready") {
    return (
      <ApplicationShell>
        <StatePanel kind="loading" title={es.auth.redirectingToAccess} />
      </ApplicationShell>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
