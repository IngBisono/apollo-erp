import type { components } from "./platform-v1.generated";

export type ErrorCode = components["schemas"]["ApiError"]["error"]["code"];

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

export function exactObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function isApiError(value: unknown): value is components["schemas"]["ApiError"] {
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
