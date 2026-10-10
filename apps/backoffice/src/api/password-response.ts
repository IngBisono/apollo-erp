import { exactObject } from "./platform-response";
import type { components, operations } from "./platform-v1.generated";

export type PasswordRecoveryInput =
  operations["requestPasswordRecovery"]["requestBody"]["content"]["application/json"];
export type PasswordRecoveryAccepted =
  operations["requestPasswordRecovery"]["responses"][202]["content"]["application/json"]["data"];
export type PasswordResetInput = components["schemas"]["PasswordResetInput"];
export type PasswordResetCompleted =
  operations["resetPassword"]["responses"][200]["content"]["application/json"]["data"];

function isEmail(value: unknown): value is string {
  // The canonical Laravel validator owns RFC syntax, including internal domains.
  return typeof value === "string" && value.length > 0 && [...value].length <= 254;
}

export function isPasswordRecoveryInput(value: unknown): value is PasswordRecoveryInput {
  return exactObject(value, ["email"]) && isEmail(value.email);
}

export function isPasswordResetInput(value: unknown): value is PasswordResetInput {
  return (
    exactObject(value, ["email", "token", "password", "password_confirmation"]) &&
    isEmail(value.email) &&
    typeof value.token === "string" &&
    value.token.length === 64 &&
    /^[a-f0-9]{64}$/.test(value.token) &&
    typeof value.password === "string" &&
    [...value.password].length >= 12 &&
    new TextEncoder().encode(value.password).length <= 72 &&
    !value.password.includes("\0") &&
    value.password_confirmation === value.password
  );
}

export function isPasswordRecoveryAccepted(
  value: unknown,
): value is { data: PasswordRecoveryAccepted } {
  return (
    exactObject(value, ["data"]) &&
    exactObject(value.data, ["status"]) &&
    value.data.status === "reset_link_requested"
  );
}

export function isPasswordResetCompleted(
  value: unknown,
): value is { data: PasswordResetCompleted } {
  return (
    exactObject(value, ["data"]) &&
    exactObject(value.data, ["status", "csrf_token"]) &&
    value.data.status === "password_reset" &&
    typeof value.data.csrf_token === "string" &&
    value.data.csrf_token.length > 0
  );
}
