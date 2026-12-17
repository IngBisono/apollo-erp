import { type IdentityApi, IdentityApiError } from "../api/identity-api";
import type { Identity, Membership } from "../api/identity-response";
import { type createSessionApi, SessionApiError } from "../api/session-api";
import { es } from "../i18n/es";
import { buildAccessEntryUrl } from "../lib/redirect";

export type SessionClient = Pick<ReturnType<typeof createSessionApi>, "read" | "login" | "logout">;

export type NavigateOptions = {
  replace?: boolean;
};

export type AuthSnapshot =
  | { status: "unauthenticated" }
  | { status: "bootstrap_error"; message: string }
  | { status: "needs_membership"; csrfToken: string; identity: Identity }
  | { status: "ready"; csrfToken: string; identity: Identity; membership: Membership }
  | { status: "logging_out"; csrfToken: string; identity: Identity; membership: Membership }
  | {
      status: "logout_failed";
      csrfToken: string;
      identity: Identity;
      membership: Membership;
      message: string;
    };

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
  navigateToLogin(returnTo?: string, options?: NavigateOptions): void;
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

function classifyFailure(error: unknown): "unauthorized" | "membership_lost" | "transient" {
  if (
    error instanceof SessionApiError ||
    (error instanceof Error && error.name === "SessionApiError")
  ) {
    const status = (error as SessionApiError).status;
    return status === 401 ? "unauthorized" : "transient";
  }
  if (
    error instanceof IdentityApiError ||
    (error instanceof Error && error.name === "IdentityApiError")
  ) {
    const status = (error as IdentityApiError).status;
    if (status === 401) return "unauthorized";
    if (status === 403 || status === 409) return "membership_lost";
    return "transient";
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number" &&
    error.status === 401
  ) {
    return "unauthorized";
  }
  return "transient";
}

/**
 * Single substitutable authentication/context entrypoint for the business shell.
 * Currently backed by Apollo session + identity contracts; designed to swap to
 * Keycloak OIDC without changing routes or business screens.
 */
export function createApolloAuthGateway(options: {
  sessionApi: SessionClient;
  identityApi: IdentityApi;
  navigate: (to: string, navOptions?: NavigateOptions) => void;
  getCurrentPath?: () => string;
}): AuthGateway {
  const { sessionApi, identityApi, navigate, getCurrentPath } = options;
  let snapshot: AuthSnapshot = { status: "unauthenticated" };
  let chosenMembershipId: string | null = null;
  let generation = 0;
  let userActionDepth = 0;
  let redirectedGeneration: number | null = null;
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

  function isActive(opGen: number, signal?: AbortSignal): boolean {
    return opGen === generation && !signal?.aborted;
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

  function navigateToLogin(returnTo?: string, navOptions?: NavigateOptions): void {
    if (redirectedGeneration === generation) return;
    redirectedGeneration = generation;
    const target = getLoginUrl(resolveCurrentAppPath(returnTo));
    navigate(target, navOptions);
  }

  function invalidate(reason: AuthInvalidationReason, returnTo?: string): void {
    const opGen = ++generation;
    chosenMembershipId = null;
    clearCache(reason);
    if (
      reason === "membership_lost" &&
      (snapshot.status === "ready" ||
        snapshot.status === "needs_membership" ||
        snapshot.status === "logging_out" ||
        snapshot.status === "logout_failed")
    ) {
      updateSnapshot({
        status: "needs_membership",
        csrfToken: snapshot.csrfToken,
        identity: snapshot.identity,
      });
    } else {
      updateSnapshot({ status: "unauthenticated" });
    }
    if (reason === "logout") {
      redirectedGeneration = opGen;
      navigate("/access", { replace: true });
    } else {
      navigateToLogin(resolveCurrentAppPath(returnTo), { replace: true });
    }
  }

  async function bootstrap(signal?: AbortSignal): Promise<AuthSnapshot> {
    const opGen = ++generation;
    userActionDepth += 1;
    let loadedIdentity: Identity | null = null;
    let loadedCsrf: string | null = null;

    try {
      const session = await sessionApi.read(signal);
      if (!isActive(opGen, signal)) return snapshot;
      if (!session.authenticated) {
        chosenMembershipId = null;
        clearCache("unauthorized");
        updateSnapshot({ status: "unauthenticated" });
        return snapshot;
      }
      loadedCsrf = session.csrf_token;

      const identity = await identityApi.identity(signal);
      if (!isActive(opGen, signal)) return snapshot;
      loadedIdentity = identity;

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
      if (!isActive(opGen, signal)) return snapshot;

      chosenMembershipId = membership.id;
      updateSnapshot({
        status: "ready",
        csrfToken: session.csrf_token,
        identity,
        membership,
      });
      return snapshot;
    } catch (error) {
      if (!isActive(opGen, signal)) return snapshot;

      const kind = classifyFailure(error);
      if (kind === "transient") {
        updateSnapshot({ status: "bootstrap_error", message: es.auth.bootstrapError });
        return snapshot;
      }

      chosenMembershipId = null;
      if (kind === "membership_lost" && loadedIdentity && loadedCsrf) {
        clearCache("membership_lost");
        updateSnapshot({
          status: "needs_membership",
          csrfToken: loadedCsrf,
          identity: loadedIdentity,
        });
        return snapshot;
      }

      clearCache(kind === "membership_lost" ? "membership_lost" : "unauthorized");
      updateSnapshot({ status: "unauthenticated" });
      return snapshot;
    } finally {
      userActionDepth -= 1;
    }
  }

  async function selectMembership(membershipId: string, signal?: AbortSignal): Promise<Membership> {
    if (snapshot.status !== "ready" && snapshot.status !== "needs_membership") {
      invalidate("unauthorized");
      throw new IdentityApiError("api", 401, "unauthenticated");
    }
    const baseSnapshot = snapshot;
    const opGen = ++generation;
    userActionDepth += 1;

    try {
      const membership = await identityApi.context(baseSnapshot.identity, membershipId, signal);
      if (!isActive(opGen, signal)) {
        throw Object.assign(new Error("Membership selection superseded"), { name: "AbortError" });
      }
      if (membership.id !== membershipId) {
        throw new IdentityApiError("api", 409, "conflict");
      }
      // Atomic step: clear previous profile cache and commit new context together.
      chosenMembershipId = membership.id;
      clearCache("membership_switch");
      updateSnapshot({
        status: "ready",
        csrfToken: baseSnapshot.csrfToken,
        identity: baseSnapshot.identity,
        membership,
      });
      return membership;
    } catch (error) {
      if (!isActive(opGen, signal)) {
        throw error;
      }
      const kind = classifyFailure(error);
      if (kind === "unauthorized") {
        invalidate("unauthorized");
      } else if (kind === "membership_lost") {
        invalidate("membership_lost");
      }
      // Transient failures preserve the previous active membership and cache.
      throw error;
    } finally {
      userActionDepth -= 1;
    }
  }

  async function revalidateActiveMembership(signal?: AbortSignal): Promise<boolean> {
    // Background revalidation must never displace an in-progress user action (profile switch or logout).
    if (snapshot.status !== "ready" || userActionDepth > 0) {
      return false;
    }
    const base = snapshot;
    const opGen = ++generation;

    try {
      const identity = await identityApi.identity(signal);
      if (!isActive(opGen, signal)) return false;

      if (!identity.memberships.some((item) => item.id === base.membership.id)) {
        invalidate("membership_lost");
        return false;
      }
      const current = await identityApi.context(identity, base.membership.id, signal);
      if (!isActive(opGen, signal)) return false;

      if (!sameMembershipContext(base.membership, current)) {
        invalidate("membership_lost");
        return false;
      }
      updateSnapshot({
        status: "ready",
        csrfToken: base.csrfToken,
        identity,
        membership: current,
      });
      return true;
    } catch (error) {
      if (!isActive(opGen, signal)) return false;
      const kind = classifyFailure(error);
      if (kind === "unauthorized") {
        invalidate("unauthorized");
        return false;
      }
      if (kind === "membership_lost") {
        invalidate("membership_lost");
        return false;
      }
      // Transient failures must not revoke access or wipe the active screen.
      return true;
    }
  }

  async function logout(signal?: AbortSignal): Promise<void> {
    if (snapshot.status !== "ready" && snapshot.status !== "logout_failed") {
      return;
    }
    const base = snapshot;
    const opGen = ++generation;
    userActionDepth += 1;
    // Deliberate: clear cached business data immediately so nothing remains visible while signing out;
    // if logout fails transiently, `logout_failed` lets the user retry or return to work via bootstrap().
    clearCache("logout");
    updateSnapshot({
      status: "logging_out",
      csrfToken: base.csrfToken,
      identity: base.identity,
      membership: base.membership,
    });

    try {
      let csrf = base.csrfToken;
      try {
        await sessionApi.logout(csrf, signal);
      } catch (error) {
        if (!isActive(opGen, signal)) return;
        if (
          error instanceof SessionApiError &&
          error.status === 419 &&
          error.code === "csrf_mismatch"
        ) {
          const fresh = await sessionApi.read(signal);
          if (!isActive(opGen, signal)) return;
          if (!fresh.authenticated) {
            chosenMembershipId = null;
            updateSnapshot({ status: "unauthenticated" });
            redirectedGeneration = opGen;
            navigate("/access", { replace: true });
            return;
          }
          csrf = fresh.csrf_token;
          await sessionApi.logout(csrf, signal);
        } else {
          throw error;
        }
      }

      if (!isActive(opGen, signal)) return;
      chosenMembershipId = null;
      updateSnapshot({ status: "unauthenticated" });
      redirectedGeneration = opGen;
      navigate("/access", { replace: true });
    } catch (error) {
      if (!isActive(opGen, signal)) return;
      if (classifyFailure(error) === "unauthorized") {
        chosenMembershipId = null;
        updateSnapshot({ status: "unauthenticated" });
        redirectedGeneration = opGen;
        navigate("/access", { replace: true });
        return;
      }
      updateSnapshot({
        status: "logout_failed",
        csrfToken: base.csrfToken,
        identity: base.identity,
        membership: base.membership,
        message: es.auth.logoutFailed,
      });
    } finally {
      userActionDepth -= 1;
    }
  }

  function syncFromAccessWorkspace(
    csrfToken: string | null,
    identity: Identity | null,
    membership: Membership | null,
  ): void {
    ++generation;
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
