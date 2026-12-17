import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { isAuthInvalidationError } from "../lib/server-errors";
import type { AuthGateway } from "./auth-gateway";

export function createBusinessQueryClient(authGateway: AuthGateway): QueryClient {
  let handlingAuthError = false;

  const handleFailure = (error: unknown) => {
    const invalidation = isAuthInvalidationError(error);
    if (invalidation) {
      authGateway.invalidate(invalidation.reason);
      return;
    }
    const status =
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      typeof error.status === "number"
        ? error.status
        : undefined;
    if (status === 403 && !handlingAuthError) {
      handlingAuthError = true;
      void authGateway.revalidateActiveMembership().finally(() => {
        handlingAuthError = false;
      });
    }
  };

  const client = new QueryClient({
    queryCache: new QueryCache({ onError: handleFailure }),
    mutationCache: new MutationCache({ onError: handleFailure }),
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: 30_000,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });

  authGateway.onCacheClear(() => {
    void client.cancelQueries();
    client.clear();
  });

  return client;
}
