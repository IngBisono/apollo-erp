import { hasAdministrationQueryAccess } from "./administration-response";
import { IdentityApiError, readIdentityProjection } from "./identity-api";
import type { Membership } from "./identity-response";
import {
  isMfaRecoveryAuthorizationInput,
  isMfaRecoveryUserId,
  type MfaRecoveryAuthorizationInput,
  mfaRecoveryAuthorizationResponse,
  mfaRecoveryStateResponse,
} from "./mfa-administration-response";
import { createPlatformClient } from "./platform-client";
import { type ErrorCode, isApiError } from "./platform-response";

export type {
  MfaRecoveryAuthorization,
  MfaRecoveryAuthorizationInput,
  MfaRecoveryState,
} from "./mfa-administration-response";

export class MfaAdministrationError extends Error {
  constructor(
    public readonly kind: "input" | "api" | "protocol" | "unavailable",
    public readonly uncertain: boolean,
    public readonly status?: number,
    public readonly code?: ErrorCode,
  ) {
    super(
      uncertain
        ? "No se pudo verificar la autorización. Conserva la operación para reconciliar el resultado; repetirla no recupera el secreto."
        : "No se pudo autorizar la recuperación MFA. Revisa la sesión y la constancia antes de continuar.",
    );
    this.name = "MfaAdministrationError";
  }
}

function isContractAccessError(
  error: unknown,
): error is (IdentityApiError | MfaAdministrationError) & { kind: "api" } {
  return (
    (error instanceof IdentityApiError || error instanceof MfaAdministrationError) &&
    error.kind === "api"
  );
}

export function isMfaSessionLoss(error: unknown) {
  return (
    isContractAccessError(error) &&
    ((error.status === 401 && error.code === "unauthenticated") ||
      (error.status === 419 && error.code === "csrf_mismatch"))
  );
}

export function isMfaAccessDenied(error: unknown) {
  return isContractAccessError(error) && error.status === 403 && error.code === "access_denied";
}

function actorSnapshot(actor: Membership): Membership | null {
  try {
    const context = structuredClone(actor);
    if (!hasAdministrationQueryAccess(context, "identity.members.manage", true)) return null;
    Object.freeze(context.scope);
    Object.freeze(context.capabilities);
    return Object.freeze(context);
  } catch {
    return null;
  }
}

export function createMfaAdministrationApi(
  origin = window.location.origin,
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);
  client.use({
    onResponse({ request, response }) {
      // An ingress can reject a body without a readable API error envelope.
      if (request.method === "POST" && response.status === 413)
        throw new MfaAdministrationError("api", false, 413);
    },
  });

  async function sendAuthorization(
    context: Membership,
    csrf: string,
    body: MfaRecoveryAuthorizationInput,
    signal?: AbortSignal,
  ) {
    let dispatched = false;
    try {
      signal?.throwIfAborted();
      const bounded = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000);
      dispatched = true;
      const { response, data, error } = await client.POST(
        "/api/apollo/v1/identity/mfa-recovery/authorizations",
        {
          params: { header: { "X-Apollo-Membership": context.id, "X-CSRF-TOKEN": csrf } },
          body,
          signal: bounded,
        },
      );
      if (!/^application\/json\s*(?:;|$)/i.test(response.headers.get("Content-Type") ?? ""))
        throw new MfaAdministrationError("protocol", true, response.status);
      if (!response.ok) {
        if (response.status < 400 || !isApiError(error))
          throw new MfaAdministrationError("protocol", true, response.status);
        const code = error.error.code;
        const rejected =
          (response.status === 401 && code === "unauthenticated") ||
          (response.status === 403 && code === "access_denied") ||
          (response.status === 409 && code === "conflict") ||
          (response.status === 419 && code === "csrf_mismatch") ||
          (response.status === 422 && code === "validation_failed") ||
          (response.status === 429 && code === "too_many_attempts");
        throw new MfaAdministrationError("api", !rejected, response.status, code);
      }
      const authorization =
        response.status === 200 ? mfaRecoveryAuthorizationResponse(data, body) : null;
      if (!authorization) throw new MfaAdministrationError("protocol", true, response.status);
      return authorization;
    } catch (error) {
      if (error instanceof MfaAdministrationError) throw error;
      throw new MfaAdministrationError("unavailable", dispatched);
    }
  }

  return {
    status(actor: Membership, userId: number, signal?: AbortSignal) {
      const context = actorSnapshot(actor);
      if (!context || !isMfaRecoveryUserId(userId)) throw new IdentityApiError("input");
      return readIdentityProjection(
        (bounded) =>
          client.GET("/api/apollo/v1/identity/users/{user}/mfa-recovery", {
            params: { header: { "X-Apollo-Membership": context.id }, path: { user: userId } },
            signal: bounded,
          }),
        (value) => mfaRecoveryStateResponse(value, userId),
        signal,
      );
    },
    authorize(
      actor: Membership,
      csrf: string,
      input: MfaRecoveryAuthorizationInput,
      signal?: AbortSignal,
    ) {
      const context = actorSnapshot(actor);
      let body: MfaRecoveryAuthorizationInput;
      try {
        body = structuredClone(input);
      } catch {
        throw new MfaAdministrationError("input", false);
      }
      if (
        !context ||
        typeof csrf !== "string" ||
        !/^[\x21-\x7e]{1,512}$/.test(csrf) ||
        !isMfaRecoveryAuthorizationInput(body)
      )
        throw new MfaAdministrationError("input", false);
      return sendAuthorization(context, csrf, Object.freeze(body), signal);
    },
  };
}

export type MfaAdministrationApi = ReturnType<typeof createMfaAdministrationApi>;
