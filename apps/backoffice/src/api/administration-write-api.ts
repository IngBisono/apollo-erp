import {
  administrationWriteResponse,
  isMembershipChangeInput,
  isUserInvitationInput,
  type MembershipChangeInput,
  type UserInvitationInput,
} from "./administration-write-response";
import type { Membership } from "./identity-response";
import { createPlatformClient } from "./platform-client";
import { type ErrorCode, isApiError } from "./platform-response";

export class AdministrationWriteError extends Error {
  constructor(
    public readonly kind: "input" | "api" | "protocol" | "unavailable",
    public readonly uncertain: boolean,
    public readonly status?: number,
    public readonly code?: ErrorCode,
  ) {
    super(
      uncertain
        ? "No se pudo verificar el resultado. Conserva la misma operación antes de volver a consultar o intentar."
        : "No se pudo completar el cambio de acceso. Revisa la sesión y los datos antes de continuar.",
    );
    this.name = "AdministrationWriteError";
  }
}

type Result = { response: Response; data?: unknown; error?: unknown };

export function administrationWriteHeaders(actor: Membership, csrf: string) {
  if (typeof csrf !== "string" || !csrf || csrf.length > 512 || /[\r\n\0]/.test(csrf))
    throw new AdministrationWriteError("input", false);
  return { header: { "X-Apollo-Membership": actor.id, "X-CSRF-TOKEN": csrf } };
}

export async function writeAdministrationProjection<T>(
  operation: (signal: AbortSignal) => Promise<Result>,
  validate: (value: unknown) => T | null,
  signal?: AbortSignal,
): Promise<T> {
  let dispatched = false;
  try {
    signal?.throwIfAborted();
    const bounded = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000);
    dispatched = true;
    const { response, data, error } = await operation(bounded);
    if (!/^application\/json\s*(?:;|$)/i.test(response.headers.get("Content-Type") ?? ""))
      throw new AdministrationWriteError("protocol", true, response.status);
    if (!response.ok) {
      if (response.status < 400 || !isApiError(error))
        throw new AdministrationWriteError("protocol", true, response.status);
      throw new AdministrationWriteError(
        "api",
        response.status >= 500,
        response.status,
        error.error.code,
      );
    }
    const snapshot = response.status === 200 ? validate(data) : null;
    if (!snapshot) throw new AdministrationWriteError("protocol", true, response.status);
    return snapshot;
  } catch (error) {
    if (error instanceof AdministrationWriteError) throw error;
    throw new AdministrationWriteError("unavailable", dispatched);
  }
}

export function createAdministrationWritesApi(
  origin = window.location.origin,
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);
  return {
    create(actor: Membership, csrf: string, input: MembershipChangeInput, signal?: AbortSignal) {
      if (!isMembershipChangeInput(input, actor))
        throw new AdministrationWriteError("input", false);
      const body = { ...input };
      const context = structuredClone(actor);
      const request = administrationWriteHeaders(actor, csrf);
      return writeAdministrationProjection(
        (bounded) =>
          client.POST("/api/apollo/v1/identity/memberships", {
            params: request,
            body,
            signal: bounded,
          }),
        (value) => administrationWriteResponse(value, context, body),
        signal,
      );
    },
    revise(
      actor: Membership,
      csrf: string,
      id: string,
      input: MembershipChangeInput,
      signal?: AbortSignal,
    ) {
      if (!isMembershipChangeInput(input, actor, id))
        throw new AdministrationWriteError("input", false);
      const body = { ...input };
      const context = structuredClone(actor);
      const request = administrationWriteHeaders(actor, csrf);
      return writeAdministrationProjection(
        (bounded) =>
          client.PATCH("/api/apollo/v1/identity/memberships/{membership}", {
            params: { ...request, path: { membership: id } },
            body,
            signal: bounded,
          }),
        (value) => administrationWriteResponse(value, context, body, id),
        signal,
      );
    },
    invite(actor: Membership, csrf: string, input: UserInvitationInput, signal?: AbortSignal) {
      if (!isUserInvitationInput(input, actor)) throw new AdministrationWriteError("input", false);
      const body = { ...input };
      const context = structuredClone(actor);
      const request = administrationWriteHeaders(actor, csrf);
      return writeAdministrationProjection(
        (bounded) =>
          client.POST("/api/apollo/v1/identity/users/invite", {
            params: request,
            body,
            signal: bounded,
          }),
        (value) => administrationWriteResponse(value, context, body),
        signal,
      );
    },
  };
}

export type AdministrationWritesApi = ReturnType<typeof createAdministrationWritesApi>;
