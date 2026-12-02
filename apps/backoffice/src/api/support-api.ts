import { hasAdministrationQueryAccess, isQueryPage } from "./administration-response";
import {
  AdministrationWriteError,
  administrationWriteHeaders,
  writeAdministrationProjection,
} from "./administration-write-api";
import { IdentityApiError, readIdentityProjection } from "./identity-api";
import { isMembershipId, type Membership } from "./identity-response";
import { createPlatformClient } from "./platform-client";
import {
  isSupportInput,
  type SupportChange,
  type SupportInvitation,
  supportDirectoryResponse,
  supportHistoryResponse,
  supportIdentityResponse,
  supportWriteResponse,
} from "./support-response";

export function createSupportApi(origin = window.location.origin, transport: typeof fetch = fetch) {
  const client = createPlatformClient(origin, transport);
  function readParams(
    actor: Membership,
    page: number,
    capability: "identity.members.manage" | "audit.view",
  ) {
    if (!hasAdministrationQueryAccess(actor, capability) || !isQueryPage(page))
      throw new IdentityApiError("input");
    return { header: { "X-Apollo-Membership": actor.id }, query: { page } };
  }
  return {
    identity: (signal?: AbortSignal) =>
      readIdentityProjection(
        (bounded) => client.GET("/api/apollo/v1/identity/support", { signal: bounded }),
        supportIdentityResponse,
        signal,
      ),
    directory(actor: Membership, page: number, signal?: AbortSignal) {
      const params = readParams(actor, page, "identity.members.manage");
      const context = structuredClone(actor);
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/support/memberships", { params, signal: bounded }),
        (value) => supportDirectoryResponse(value, context, page),
        signal,
      );
    },
    history(actor: Membership, id: string, page: number, signal?: AbortSignal) {
      const params = readParams(actor, page, "audit.view");
      if (!isMembershipId(id)) throw new IdentityApiError("input");
      const context = structuredClone(actor);
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/support/memberships/{membership}/history", {
            params: { ...params, path: { membership: id } },
            signal: bounded,
          }),
        (value) => supportHistoryResponse(value, context, id, page),
        signal,
      );
    },
    create(actor: Membership, csrf: string, input: SupportChange, signal?: AbortSignal) {
      if (!isSupportInput(input, actor) || !("expected_revision" in input))
        throw new AdministrationWriteError("input", false);
      const { additional_package: _package, ...body } = input;
      const context = structuredClone(actor);
      const params = administrationWriteHeaders(actor, csrf);
      return writeAdministrationProjection(
        (bounded) =>
          client.POST("/api/apollo/v1/identity/support/memberships", {
            params,
            body,
            signal: bounded,
          }),
        (value) => supportWriteResponse(value, context, body),
        signal,
      );
    },
    revise(
      actor: Membership,
      csrf: string,
      id: string,
      input: SupportChange,
      signal?: AbortSignal,
    ) {
      if (!isSupportInput(input, actor, id) || !("expected_revision" in input))
        throw new AdministrationWriteError("input", false);
      const { additional_package: _package, ...body } = input;
      const context = structuredClone(actor);
      const params = administrationWriteHeaders(actor, csrf);
      return writeAdministrationProjection(
        (bounded) =>
          client.PATCH("/api/apollo/v1/identity/support/memberships/{membership}", {
            params: { ...params, path: { membership: id } },
            body,
            signal: bounded,
          }),
        (value) => supportWriteResponse(value, context, body, id),
        signal,
      );
    },
    invite(actor: Membership, csrf: string, input: SupportInvitation, signal?: AbortSignal) {
      if (!isSupportInput(input, actor) || "expected_revision" in input)
        throw new AdministrationWriteError("input", false);
      const { additional_package: _package, ...body } = input;
      const context = structuredClone(actor);
      const params = administrationWriteHeaders(actor, csrf);
      return writeAdministrationProjection(
        (bounded) =>
          client.POST("/api/apollo/v1/identity/support/users/invite", {
            params,
            body,
            signal: bounded,
          }),
        (value) => supportWriteResponse(value, context, body),
        signal,
      );
    },
  };
}
export type SupportApi = ReturnType<typeof createSupportApi>;
