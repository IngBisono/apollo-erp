import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import type { Membership } from "../api/identity-response";
import { isAuthInvalidationError } from "../lib/server-errors";
import type { AuthGateway } from "./auth-gateway";

export type MembershipScopeKey = Pick<Membership, "id" | "revision">;

/**
 * Mandatory query key helper for business screens under `/app`.
 * Always embeds both membership `id` and `revision` so stale responses from
 * a previous profile or revision can never leak into a new context.
 */
export function scopedQueryKey<TParts extends readonly unknown[]>(
  membership: MembershipScopeKey,
  ...parts: TParts
): readonly ["membership", string, number, ...TParts] {
  return ["membership", membership.id, membership.revision, ...parts] as const;
}

export function attachCacheIsolation(client: QueryClient, authGateway: AuthGateway): () => void {
  return authGateway.onCacheClear(() => {
    void client.cancelQueries();
    client.clear();
  });
}

export function createBusinessQueryClient(
  authGateway: AuthGateway,
  options?: { attachListener?: boolean },
): QueryClient {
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
        // Several people work on the same records: every visit reads them again behind what is shown.
        staleTime: 0,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
      },
    },
  });

  if (options?.attachListener !== false) {
    attachCacheIsolation(client, authGateway);
  }

  return client;
}
