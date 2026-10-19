import { isMembershipId, isPositiveInteger } from "./identity-response";
import { exactObject } from "./platform-response";
import type { components } from "./platform-v1.generated";

export type MfaRecoveryState = components["schemas"]["MfaRecoveryStateResponse"]["data"];
export type MfaRecoveryAuthorizationInput = components["schemas"]["MfaRecoveryAuthorizationInput"];
export type MfaRecoveryAuthorization =
  components["schemas"]["MfaRecoveryAuthorizationResponse"]["data"];

export function isMfaRecoveryUserId(value: unknown): value is number {
  return isPositiveInteger(value) && value <= 2147483647;
}

function revision(value: unknown, maximum: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

function trimmedUtf8(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    new TextEncoder().encode(value).length <= maximum
  );
}

export function isMfaRecoveryAuthorizationInput(
  value: unknown,
): value is MfaRecoveryAuthorizationInput {
  return (
    exactObject(value, [
      "operation_id",
      "user_id",
      "expected_revision",
      "reason",
      "evidence_reference",
    ]) &&
    isMembershipId(value.operation_id) &&
    isMfaRecoveryUserId(value.user_id) &&
    revision(value.expected_revision, 2147483646) &&
    trimmedUtf8(value.reason, 2000) &&
    !value.reason.includes("\0") &&
    trimmedUtf8(value.evidence_reference, 200) &&
    [...value.evidence_reference].every(
      (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
    )
  );
}

export function mfaRecoveryStateResponse(value: unknown, userId: number): MfaRecoveryState | null {
  if (!exactObject(value, ["data"]) || !exactObject(value.data, ["user_id", "revision", "pending"]))
    return null;
  const data = value.data;
  return isMfaRecoveryUserId(data.user_id) &&
    data.user_id === userId &&
    revision(data.revision, 2147483647) &&
    typeof data.pending === "boolean"
    ? (data as MfaRecoveryState)
    : null;
}

function utcInstant(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length !== 27 ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/.test(value)
  )
    return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === `${value.slice(0, 23)}Z`;
}

export function mfaRecoveryAuthorizationResponse(
  value: unknown,
  input: MfaRecoveryAuthorizationInput,
): MfaRecoveryAuthorization | null {
  if (
    !exactObject(value, ["data"]) ||
    !exactObject(value.data, [
      "user_id",
      "revision",
      "expires_at",
      "authorization_token",
      "replayed",
    ])
  )
    return null;
  const data = value.data;
  // Replay is an immutable historical receipt; expiration is a UI secret-display concern.
  return isMfaRecoveryUserId(data.user_id) &&
    data.user_id === input.user_id &&
    isPositiveInteger(data.revision) &&
    data.revision <= 2147483646 &&
    data.revision === input.expected_revision + 1 &&
    utcInstant(data.expires_at) &&
    typeof data.replayed === "boolean" &&
    (data.replayed
      ? data.authorization_token === null
      : typeof data.authorization_token === "string" &&
        data.authorization_token.length === 64 &&
        /^[a-f0-9]{64}$/.test(data.authorization_token))
    ? (data as MfaRecoveryAuthorization)
    : null;
}
