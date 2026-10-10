import {
  hasAdministrationQueryAccess,
  isMembershipInstant,
  isMembershipSnapshot,
} from "./administration-response";
import {
  isMembershipId,
  isPositiveInteger,
  isProfile,
  isScopeId,
  type Membership,
} from "./identity-response";
import { exactObject } from "./platform-response";
import type { components } from "./platform-v1.generated";

export type MembershipChangeInput = components["schemas"]["MembershipChangeInput"];
export type UserInvitationInput = components["schemas"]["UserInvitationInput"];
export type MembershipSnapshot = components["schemas"]["MembershipSnapshot"];

function text(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" &&
    value.trim() === value &&
    value.length > 0 &&
    [...value].length <= maximum &&
    !value.includes("\0")
  );
}

function allowedObject(value: unknown, required: string[], optional: string[]) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  );
}

function grant(input: MembershipChangeInput | UserInvitationInput, actor: Membership) {
  return (
    hasAdministrationQueryAccess(actor, "identity.members.manage") &&
    isMembershipId(input.operation_id) &&
    isProfile(input.profile) &&
    text(input.reason, 500) &&
    (input.branch_id == null || isScopeId(input.branch_id)) &&
    (actor.scope.branch_id === null || input.branch_id === actor.scope.branch_id) &&
    (input.additional_package == null ||
      (input.profile === "reservations" &&
        input.additional_package === "reservation-payments:v1")) &&
    (input.ends_at == null || isMembershipInstant(input.ends_at))
  );
}

export function isMembershipChangeInput(
  input: MembershipChangeInput,
  actor: Membership,
  id?: string,
) {
  return (
    allowedObject(
      input,
      [
        "operation_id",
        "user_id",
        "profile",
        "package_version",
        "active",
        "starts_at",
        "expected_revision",
        "reason",
      ],
      ["branch_id", "ends_at", "additional_package"],
    ) &&
    grant(input, actor) &&
    isPositiveInteger(input.user_id) &&
    input.package_version === 1 &&
    typeof input.active === "boolean" &&
    isMembershipInstant(input.starts_at) &&
    (input.ends_at == null || Date.parse(input.ends_at) > Date.parse(input.starts_at)) &&
    Number.isSafeInteger(input.expected_revision) &&
    (id === undefined
      ? input.expected_revision === 0
      : isMembershipId(id) && input.expected_revision >= 1 && input.expected_revision <= 2147483646)
  );
}

export function isUserInvitationInput(input: UserInvitationInput, actor: Membership) {
  return (
    allowedObject(
      input,
      ["operation_id", "name", "email", "profile", "reason"],
      ["branch_id", "ends_at", "additional_package"],
    ) &&
    grant(input, actor) &&
    text(input.name, 255) &&
    new TextEncoder().encode(input.name).length <= 255 &&
    typeof input.email === "string" &&
    input.email.length <= 254 &&
    input.email === input.email.trim().toLowerCase() &&
    /^[^\s@]+@[^\s@]+$/.test(input.email)
  );
}

function sameInstant(left: string | null, right: string | null | undefined) {
  return left === null
    ? right == null
    : typeof right === "string" && Date.parse(left) === Date.parse(right);
}

export function administrationWriteResponse(
  value: unknown,
  actor: Membership,
  input: MembershipChangeInput | UserInvitationInput,
  id = input.operation_id,
): MembershipSnapshot | null {
  if (!exactObject(value, ["data"]) || !isMembershipSnapshot(value.data, actor, id)) return null;
  const result = value.data;
  const isChange = "expected_revision" in input;
  if (
    !(isChange
      ? isMembershipChangeInput(
          input,
          actor,
          id === input.operation_id && input.expected_revision === 0 ? undefined : id,
        )
      : isUserInvitationInput(input, actor))
  )
    return null;
  return result.profile === input.profile &&
    result.package_version === 1 &&
    result.additional_package === (input.additional_package ?? null) &&
    result.branch_id === (input.branch_id ?? null) &&
    sameInstant(result.ends_at, input.ends_at) &&
    result.revision === (isChange ? input.expected_revision + 1 : 1) &&
    result.active === (isChange ? input.active : true) &&
    (!isChange ||
      (result.user_id === input.user_id && sameInstant(result.starts_at, input.starts_at)))
    ? result
    : null;
}
