import { type IdentityApi, IdentityApiError } from "../api/identity-api";
import type { Identity, Membership } from "../api/identity-response";
import type { createSessionApi, SessionApiError } from "../api/session-api";
import { buildAccessEntryUrl } from "../lib/redirect";

export type SessionClient = Pick<ReturnType<typeof createSessionApi>, "read" | "login" | "logout">;

export type AuthSnapshot =
  | { status: "unauthenticated" }
  | { status: "needs_membership"; csrfToken: string; identity: Identity }
  | { status: "ready"; csrfToken: string; identity: Identity; membership: Membership };

export type AuthInvalidationReason = "unauthorized" | "membership_lost" | "logout";

export interface AuthGateway {
  getSnapshot(): AuthSnapshot;
  subscribe(listener: () => void): () => void;
  onCacheClear(
    listener: (reason: AuthInvalidationReason | "membership_switch") => void,
  ): () => void;
  bootstrap(signal?: AbortSignal): Promise<AuthSnapshot>;
  selectMembership(membershipId: string, signal?: AbortSignal): Promise<Membership>;
  revalidateActiveMembership(signal?: AbortSignal): Promise<boolean>;
  logout(signal?: AbortSignal): Promise<void>;
  invalidate(reason: AuthInvalidationReason, returnTo?: string): void;
  syncFromAccessWorkspace(
    csrfToken: string | null,
    identity: Identity | null,
    membership: Membership | null,
  ): void;
  getLoginUrl(returnTo: string): string;
  navigateToLogin(returnTo?: string): void;
}

function sameMembershipContext(left: Membership, right: Membership): boolean {
  return (
    left.id === right.id &&
    left.profile === right.profile &&
    left.revision === right.revision &&
    left.scope.operator_id === right.scope.operator_id &&
    left.scope.branch_id === right.scope.branch_id &&
    left.scope.assigned_user_id === right.scope.assigned_user_id &&
    left.capabilities.length === right.capabilities.length &&
    left.capabilities.every((capability) => right.capabilities.includes(capability))
  );
}

/**
 * Single substitutable authentication/context entrypoint for the business shell.
 * Currently backed by Apollo session + identity contracts; designed to swap to
 * Keycloak OIDC without changing routes or business screens.
 */
export function createApolloAuthGateway(options: {
  sessionApi: SessionClient;
  identityApi: IdentityApi;
  navigate: (to: string) => void;
  getCurrentPath?: () => string;
}): AuthGateway {
  const { sessionApi, identityApi, navigate, getCurrentPath } = options;
  let snapshot: AuthSnapshot = { status: "unauthenticated" };
  let chosenMembershipId: string | null = null;
  const listeners = new Set<() => void>();
  const cacheListeners = new Set<(reason: AuthInvalidationReason | "membership_switch") => void>();

  function emit() {
    for (const listener of listeners) listener();
  }

  function clearCache(reason: AuthInvalidationReason | "membership_switch") {
    for (const listener of cacheListeners) listener(reason);
  }

  function updateSnapshot(next: AuthSnapshot) {
    snapshot = next;
    emit();
  }

  function resolveCurrentAppPath(override?: string): string {
    if (override) return override;
    if (getCurrentPath) return getCurrentPath();
    if (typeof window !== "undefined") {
      return `${window.location.pathname}${window.location.search}`;
    }
    return "/app";
  }

  function getLoginUrl(returnTo: string): string {
    return buildAccessEntryUrl(returnTo);
  }

  function navigateToLogin(returnTo?: string): void {
    const target = returnTo ? getLoginUrl(returnTo) : "/access";
    navigate(target);
  }

  function invalidate(reason: AuthInvalidationReason, returnTo?: string): void {
    chosenMembershipId = null;
    clearCache(reason);
    if (reason === "membership_lost" && snapshot.status !== "unauthenticated") {
      updateSnapshot({
        status: "needs_membership",
        csrfToken: snapshot.csrfToken,
        identity: snapshot.identity,
      });
    } else {
      updateSnapshot({ status: "unauthenticated" });
    }
    if (reason === "logout") {
      navigateToLogin();
    } else {
      navigateToLogin(resolveCurrentAppPath(returnTo));
    }
  }

  async function bootstrap(signal?: AbortSignal): Promise<AuthSnapshot> {
    try {
      const session = await sessionApi.read(signal);
      if (!session.authenticated) {
        chosenMembershipId = null;
        clearCache("unauthorized");
        updateSnapshot({ status: "unauthenticated" });
        return snapshot;
      }

      const identity = await identityApi.identity(signal);
      const targetId =
        chosenMembershipId && identity.memberships.some((item) => item.id === chosenMembershipId)
          ? chosenMembershipId
          : identity.memberships.length === 1
            ? identity.memberships[0].id
            : null;

      if (!targetId) {
        chosenMembershipId = null;
        clearCache("membership_lost");
        updateSnapshot({
          status: "needs_membership",
          csrfToken: session.csrf_token,
          identity,
        });
        return snapshot;
      }

      const membership = await identityApi.context(identity, targetId, signal);
      chosenMembershipId = membership.id;
      updateSnapshot({
        status: "ready",
        csrfToken: session.csrf_token,
        identity,
        membership,
      });
      return snapshot;
    } catch (error) {
      chosenMembershipId = null;
      const isIdentityRejection =
        error instanceof IdentityApiError &&
        (error.status === 401 || error.status === 403 || error.status === 409);
      const isSessionFailure =
        error !== null &&
        typeof error === "object" &&
        (error as SessionApiError).name === "SessionApiError";

      clearCache(isIdentityRejection && !isSessionFailure ? "membership_lost" : "unauthorized");
      updateSnapshot({ status: "unauthenticated" });
      return snapshot;
    }
  }

  async function selectMembership(membershipId: string, signal?: AbortSignal): Promise<Membership> {
    if (snapshot.status === "unauthenticated") {
      invalidate("unauthorized");
      throw new IdentityApiError("api", 401, "unauthenticated");
    }
    const previousId = snapshot.status === "ready" ? snapshot.membership.id : null;
    if (previousId && previousId !== membershipId) {
      clearCache("membership_switch");
    }
    try {
      const membership = await identityApi.context(snapshot.identity, membershipId, signal);
      chosenMembershipId = membership.id;
      updateSnapshot({
        status: "ready",
        csrfToken: snapshot.csrfToken,
        identity: snapshot.identity,
        membership,
      });
      return membership;
    } catch (error) {
      const status = error instanceof IdentityApiError ? error.status : undefined;
      invalidate(status === 401 ? "unauthorized" : "membership_lost");
      throw error;
    }
  }

  async function revalidateActiveMembership(signal?: AbortSignal): Promise<boolean> {
    if (snapshot.status !== "ready") {
      invalidate("unauthorized");
      return false;
    }
    const previous = snapshot.membership;
    try {
      const identity = await identityApi.identity(signal);
      if (!identity.memberships.some((item) => item.id === previous.id)) {
        invalidate("membership_lost");
        return false;
      }
      const current = await identityApi.context(identity, previous.id, signal);
      if (!sameMembershipContext(previous, current)) {
        invalidate("membership_lost");
        return false;
      }
      updateSnapshot({
        status: "ready",
        csrfToken: snapshot.csrfToken,
        identity,
        membership: current,
      });
      return true;
    } catch (error) {
      const status = error instanceof IdentityApiError ? error.status : undefined;
      invalidate(status === 401 ? "unauthorized" : "membership_lost");
      return false;
    }
  }

  async function logout(signal?: AbortSignal): Promise<void> {
    const csrfToken = snapshot.status === "unauthenticated" ? null : snapshot.csrfToken;
    chosenMembershipId = null;
    clearCache("logout");
    updateSnapshot({ status: "unauthenticated" });
    try {
      if (csrfToken) {
        await sessionApi.logout(csrfToken, signal);
      }
    } catch {
      // Local state and query cache are already cleared; navigate back to login entrypoint.
    } finally {
      navigateToLogin();
    }
  }

  function syncFromAccessWorkspace(
    csrfToken: string | null,
    identity: Identity | null,
    membership: Membership | null,
  ): void {
    const previousMembershipId = snapshot.status === "ready" ? snapshot.membership.id : null;
    if (!csrfToken || !identity) {
      chosenMembershipId = null;
      if (previousMembershipId) clearCache("unauthorized");
      updateSnapshot({ status: "unauthenticated" });
      return;
    }
    if (!membership) {
      chosenMembershipId = null;
      if (previousMembershipId) clearCache("membership_lost");
      updateSnapshot({ status: "needs_membership", csrfToken, identity });
      return;
    }
    if (previousMembershipId && previousMembershipId !== membership.id) {
      clearCache("membership_switch");
    }
    chosenMembershipId = membership.id;
    updateSnapshot({ status: "ready", csrfToken, identity, membership });
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onCacheClear(listener) {
      cacheListeners.add(listener);
      return () => cacheListeners.delete(listener);
    },
    bootstrap,
    selectMembership,
    revalidateActiveMembership,
    logout,
    invalidate,
    syncFromAccessWorkspace,
    getLoginUrl,
    navigateToLogin,
  };
}
