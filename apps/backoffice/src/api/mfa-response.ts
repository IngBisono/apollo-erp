import { exactObject } from "./platform-response";
import type { components } from "./platform-v1.generated";

export type Enrollment = components["schemas"]["EnrolmentResponse"]["data"];
export type EnrollmentConfirmation = components["schemas"]["EnrolmentConfirmation"]["data"];
export type EnrollmentCredentials = components["schemas"]["Credentials"];
export type MfaRecoveryEnrolmentInput = components["schemas"]["MfaRecoveryEnrolmentInput"];

export function isEnrollment(value: unknown): value is { data: Enrollment } {
  return (
    exactObject(value, ["data"]) &&
    exactObject(value.data, ["authenticated", "csrf_token", "secret", "expires_in"]) &&
    value.data.authenticated === false &&
    typeof value.data.csrf_token === "string" &&
    value.data.csrf_token.length > 0 &&
    typeof value.data.secret === "string" &&
    /^[A-Z2-7]{16}$/.test(value.data.secret) &&
    value.data.expires_in === 300
  );
}

export function isEnrollmentConfirmation(
  value: unknown,
): value is { data: EnrollmentConfirmation } {
  return (
    exactObject(value, ["data"]) &&
    exactObject(value.data, ["authenticated", "csrf_token", "recovery_codes"]) &&
    value.data.authenticated === true &&
    typeof value.data.csrf_token === "string" &&
    value.data.csrf_token.length > 0 &&
    Array.isArray(value.data.recovery_codes) &&
    value.data.recovery_codes.length === 8 &&
    value.data.recovery_codes.every((code) => typeof code === "string" && code.length > 0) &&
    new Set(value.data.recovery_codes).size === 8
  );
}

export function isEnrollmentCredentials(value: unknown): value is EnrollmentCredentials {
  return (
    exactObject(value, ["email", "password"]) &&
    typeof value.email === "string" &&
    value.email.length > 0 &&
    [...value.email].length <= 254 &&
    // Laravel owns RFC email validation; a local regex must not exclude valid accounts.
    typeof value.password === "string" &&
    [...value.password].length > 0 &&
    [...value.password].length <= 1024
  );
}

export function isRecoveryEnrollmentInput(value: unknown): value is MfaRecoveryEnrolmentInput {
  return (
    exactObject(value, ["email", "password", "authorization_token"]) &&
    isEnrollmentCredentials({ email: value.email, password: value.password }) &&
    typeof value.authorization_token === "string" &&
    /^[a-f0-9]{64}$/.test(value.authorization_token)
  );
}
