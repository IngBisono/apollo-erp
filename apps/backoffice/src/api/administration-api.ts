import {
  directoryResponse,
  hasAdministrationQueryAccess,
  historyResponse,
  isQueryPage,
  securityResponse,
} from "./administration-response";
import { IdentityApiError, readIdentityProjection } from "./identity-api";
import { isMembershipId, type Membership } from "./identity-response";
import { createPlatformClient } from "./platform-client";

export function createAdministrationQueriesApi(
  origin = window.location.origin,
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);
  function params(
    actor: Membership,
    page: number,
    capability: "identity.members.manage" | "audit.view",
    operatorWide = false,
  ) {
    if (!isQueryPage(page) || !hasAdministrationQueryAccess(actor, capability, operatorWide))
      throw new IdentityApiError("input");
    return { header: { "X-Apollo-Membership": actor.id }, query: { page } };
  }
  return {
    directory(actor: Membership, page = 1, signal?: AbortSignal) {
      const request = params(actor, page, "identity.members.manage");
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/memberships", { params: request, signal: bounded }),
        (value) => directoryResponse(value, actor, page),
        signal,
      );
    },
    history(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      const request = params(actor, page, "audit.view");
      if (!isMembershipId(id)) throw new IdentityApiError("input");
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/memberships/{membership}/history", {
            params: { ...request, path: { membership: id } },
            signal: bounded,
          }),
        (value) => historyResponse(value, actor, id, page),
        signal,
      );
    },
    security(actor: Membership, page = 1, signal?: AbortSignal) {
      const request = params(actor, page, "audit.view", true);
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/security-events", {
            params: request,
            signal: bounded,
          }),
        (value) => securityResponse(value, actor, page),
        signal,
      );
    },
  };
}

export type AdministrationQueriesApi = ReturnType<typeof createAdministrationQueriesApi>;
