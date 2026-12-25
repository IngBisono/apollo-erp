import { es } from "../i18n/es";
import { ApiRequestError, parseApiFailure, parseRetryAfterMs } from "../lib/server-errors";
import type { Membership } from "./identity-response";

export type PlatformFetchResult = {
  response: Response;
  data?: unknown;
  error?: unknown;
};

export function requireMembershipHeader(actor: Membership) {
  return { "X-Apollo-Membership": actor.id };
}

export function requireWriteHeaders(actor: Membership, csrf: string) {
  if (typeof csrf !== "string" || !csrf || csrf.length > 512 || /[\r\n\0]/.test(csrf)) {
    throw new ApiRequestError(419, "csrf_mismatch", es.auth.sessionExpired, { uncertain: false });
  }
  return {
    "X-Apollo-Membership": actor.id,
    "X-CSRF-TOKEN": csrf,
  };
}

export async function runPlatformCall<T>(
  operation: (signal: AbortSignal) => Promise<PlatformFetchResult>,
  fallbackMessage: string,
  signal?: AbortSignal,
  mediaType = "application/json",
  timeoutMs = 15000,
): Promise<T> {
  let dispatched = false;
  try {
    signal?.throwIfAborted();
    const bounded = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    dispatched = true;
    const { response, data, error } = await operation(bounded);

    const contentType = response.headers.get("Content-Type") ?? "";
    // Failures are always JSON, also for a request that answers with a file.
    const expected = response.ok ? mediaType : "application/json";
    if (contentType.split(";")[0].trim().toLowerCase() !== expected) {
      throw new ApiRequestError(response.status || 502, "protocol_error", fallbackMessage, {
        uncertain: true,
      });
    }

    if (!response.ok) {
      throw parseApiFailure(response.status, error, fallbackMessage, {
        retryAfterMs: parseRetryAfterMs(response.headers.get("Retry-After")),
      });
    }

    if (data === undefined) {
      throw new ApiRequestError(502, "protocol_error", fallbackMessage, { uncertain: true });
    }
    return data as T;
  } catch (error) {
    if (error instanceof ApiRequestError) {
      throw error;
    }
    throw new ApiRequestError(503, "unavailable", fallbackMessage, { uncertain: dispatched });
  }
}
