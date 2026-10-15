import {
  type EnrollmentCredentials,
  isEnrollment,
  isEnrollmentConfirmation,
  isEnrollmentCredentials,
  isRecoveryEnrollmentInput,
  type MfaRecoveryEnrolmentInput,
} from "./mfa-response";
import {
  isPasswordRecoveryAccepted,
  isPasswordRecoveryInput,
  isPasswordResetCompleted,
  isPasswordResetInput,
  type PasswordRecoveryInput,
  type PasswordResetInput,
} from "./password-response";
import { createPlatformClient } from "./platform-client";
import { type ErrorCode, exactObject, isApiError } from "./platform-response";
import type { components } from "./platform-v1.generated";

export type Session = components["schemas"]["SessionResponse"]["data"];
export type LoginInput = components["schemas"]["LoginInput"];
function isSessionResponse(value: unknown): value is components["schemas"]["SessionResponse"] {
  return (
    exactObject(value, ["data"]) &&
    exactObject(value.data, ["authenticated", "csrf_token"]) &&
    typeof value.data.authenticated === "boolean" &&
    typeof value.data.csrf_token === "string" &&
    value.data.csrf_token.length > 0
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

  async function request<T>(
    operation: (signal: AbortSignal) => Promise<Result>,
    valid: (value: unknown) => value is { data: T },
    write: boolean,
    signal?: AbortSignal,
    successStatus: 200 | 202 = 200,
  ): Promise<T> {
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
      if (response.status !== successStatus || !valid(result.data)) {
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

  const sessionResponse =
    (authenticated?: boolean) =>
    (value: unknown): value is { data: Session } =>
      isSessionResponse(value) &&
      (authenticated === undefined || value.data.authenticated === authenticated);

  return {
    startRecoveryEnrollment: (
      csrf: string,
      input: MfaRecoveryEnrolmentInput,
      signal?: AbortSignal,
    ) => {
      if (typeof csrf !== "string") throw new SessionApiError("input", false);
      const params = csrfHeader(csrf);
      if (!isRecoveryEnrollmentInput(input)) throw new SessionApiError("input", false);
      const body = {
        email: input.email,
        password: input.password,
        authorization_token: input.authorization_token,
      };
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/mfa/recovery/start", {
            params,
            body,
            signal: bounded,
          }),
        isEnrollment,
        true,
        signal,
      );
    },
    confirmRecoveryEnrollment: (csrf: string, code: string, signal?: AbortSignal) => {
      if (typeof csrf !== "string") throw new SessionApiError("input", false);
      const params = csrfHeader(csrf);
      if (typeof code !== "string" || !/^[0-9]{6}$/.test(code))
        throw new SessionApiError("input", false);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/mfa/recovery/confirm", {
            params,
            body: { code },
            signal: bounded,
          }),
        isEnrollmentConfirmation,
        true,
        signal,
      );
    },
    requestPasswordRecovery: (csrf: string, input: PasswordRecoveryInput, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      if (!isPasswordRecoveryInput(input)) throw new SessionApiError("input", false);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/password/request", {
            params,
            body: input,
            signal: bounded,
          }),
        isPasswordRecoveryAccepted,
        true,
        signal,
        202,
      );
    },
    resetPassword: (csrf: string, input: PasswordResetInput, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      if (!isPasswordResetInput(input)) throw new SessionApiError("input", false);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/password/reset", {
            params,
            body: input,
            signal: bounded,
          }),
        isPasswordResetCompleted,
        true,
        signal,
      );
    },
    read: (signal?: AbortSignal) =>
      request(
        (bounded) => client.GET("/api/apollo/v1/session", { signal: bounded }),
        sessionResponse(),
        false,
        signal,
      ),
    login: (csrf: string, input: LoginInput, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/login", { params, body: input, signal: bounded }),
        sessionResponse(true),
        true,
        signal,
      );
    },
    logout: (csrf: string, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      return request(
        (bounded) => client.POST("/api/apollo/v1/session/logout", { params, signal: bounded }),
        sessionResponse(false),
        true,
        signal,
      );
    },
    startEnrollment: (csrf: string, input: EnrollmentCredentials, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      if (!isEnrollmentCredentials(input)) throw new SessionApiError("input", false);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/mfa/enroll", {
            params,
            body: input,
            signal: bounded,
          }),
        isEnrollment,
        true,
        signal,
      );
    },
    confirmEnrollment: (csrf: string, code: string, signal?: AbortSignal) => {
      const params = csrfHeader(csrf);
      if (typeof code !== "string" || !/^[0-9]{6}$/.test(code))
        throw new SessionApiError("input", false);
      return request(
        (bounded) =>
          client.POST("/api/apollo/v1/session/mfa/confirm", {
            params,
            body: { code },
            signal: bounded,
          }),
        isEnrollmentConfirmation,
        true,
        signal,
      );
    },
  };
}
