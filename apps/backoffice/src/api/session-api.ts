import { createPlatformClient } from "./platform-client";
import type { components } from "./platform-v1.generated";

export type Session = components["schemas"]["SessionResponse"]["data"];
export type LoginInput = components["schemas"]["LoginInput"];
type ErrorCode = components["schemas"]["ApiError"]["error"]["code"];

const errorCodes: Record<ErrorCode, true> = {
  bad_request: true,
  unauthenticated: true,
  access_denied: true,
  not_found: true,
  method_not_allowed: true,
  conflict: true,
  csrf_mismatch: true,
  validation_failed: true,
  too_many_attempts: true,
  server_error: true,
  service_unavailable: true,
  already_authenticated: true,
  origin_denied: true,
  invalid_credentials: true,
  mfa_required: true,
  mfa_enrollment_required: true,
  enrollment_invalid: true,
  invalid_code: true,
  membership_conflict: true,
  invalid_membership: true,
  identity_conflict: true,
  invalid_invitation: true,
  reset_invalid: true,
};

function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isSessionResponse(value: unknown): value is components["schemas"]["SessionResponse"] {
  return (
    exactObject(value, ["data"]) &&
    exactObject(value.data, ["authenticated", "csrf_token"]) &&
    typeof value.data.authenticated === "boolean" &&
    typeof value.data.csrf_token === "string" &&
    value.data.csrf_token.length > 0
  );
}

function isApiError(value: unknown): value is components["schemas"]["ApiError"] {
  return (
    exactObject(value, ["error"]) &&
    exactObject(value.error, ["code", "message"]) &&
    typeof value.error.code === "string" &&
    Object.hasOwn(errorCodes, value.error.code) &&
    typeof value.error.message === "string" &&
    [...value.error.message].length > 0 &&
    [...value.error.message].length <= 256
  );
}

export class SessionApiError extends Error {
  constructor(
    public readonly kind: "input" | "api" | "protocol" | "unavailable",
    public readonly uncertain: boolean,
    public readonly status?: number,
    public readonly code?: ErrorCode,
  ) {
    // Never interpolate server bodies, credentials, abort reasons or transport errors.
    super(
      kind === "protocol"
        ? "La respuesta no coincide con el contrato de Apollo."
        : kind === "input"
          ? "Actualiza la sesión antes de continuar."
          : kind === "unavailable"
            ? "No se pudo verificar la respuesta. Comprueba la sesión antes de repetir la acción."
            : "No se pudo completar la acción de acceso.",
    );
    this.name = "SessionApiError";
  }
}

type Result = { response: Response; data?: unknown; error?: unknown };

export function createSessionApi(origin = window.location.origin, transport: typeof fetch = fetch) {
  const client = createPlatformClient(origin, transport);

  async function request(
    operation: (signal: AbortSignal) => Promise<Result>,
    expectedAuthenticated: boolean | undefined,
    write: boolean,
    signal?: AbortSignal,
  ): Promise<Session> {
    let dispatched = false;
    try {
      signal?.throwIfAborted();
      const bounded = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000);
      dispatched = true;
      const result = await operation(bounded);
      const { response } = result;
      const json = /^application\/json\s*(?:;|$)/i.test(response.headers.get("Content-Type") ?? "");
      if (!json) throw new SessionApiError("protocol", write, response.status);
      if (!response.ok) {
        if (response.status < 400 || !isApiError(result.error)) {
          throw new SessionApiError("protocol", write, response.status);
        }
        throw new SessionApiError(
          "api",
          write && response.status >= 500,
          response.status,
          result.error.error.code,
        );
      }
      if (
        response.status !== 200 ||
        !isSessionResponse(result.data) ||
        (expectedAuthenticated !== undefined &&
          result.data.data.authenticated !== expectedAuthenticated)
      ) {
        throw new SessionApiError("protocol", write, response.status);
      }
      return result.data.data;
    } catch (error) {
      if (error instanceof SessionApiError) throw error;
      throw new SessionApiError("unavailable", write && dispatched);
    }
  }

  function csrfHeader(token: string) {
    if (!token || /[\r\n\0]/.test(token)) throw new SessionApiError("input", false);
    return { header: { "X-CSRF-TOKEN": token } };
  }

  return {
    read: (signal?: AbortSignal) =>
      request(
        (bounded) => client.GET("/api/apollo/v1/session", { signal: bounded }),
        undefined,
        false,
        signal,
      ),
    login: (csrf: string, input: LoginInput, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/login", { params, body: input, signal: bounded }),
        true,
        true,
        signal,
      );
    },
    logout: (csrf: string, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      return request(
        (bounded) => client.POST("/api/apollo/v1/session/logout", { params, signal: bounded }),
        false,
        true,
        signal,
      );
    },
  };
}
