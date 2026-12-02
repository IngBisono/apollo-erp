import {
  hasAdministrationQueryAccess,
  isMembershipInstant,
  isQueryPage,
} from "./administration-response";
import {
  isMembershipId,
  isPositiveInteger,
  isScope,
  isScopeId,
  type Membership,
} from "./identity-response";
import { exactObject } from "./platform-response";
import type { components, operations } from "./platform-v1.generated";

export type SupportContext = components["schemas"]["SupportMembershipContext"];
export type SupportSnapshot = components["schemas"]["SupportMembershipSnapshot"];
export type SupportDirectory = components["schemas"]["SupportMembershipPage"];
export type SupportHistory = components["schemas"]["SupportMembershipHistoryPage"];
export type SupportChange = components["schemas"]["SupportMembershipChangeInput"];
export type SupportInvitation = components["schemas"]["SupportUserInvitationInput"];
export type SupportIdentity =
  operations["supportGetIdentity"]["responses"][200]["content"]["application/json"]["data"];
const snapshotKeys: (keyof SupportSnapshot)[] = [
  "id",
  "user_id",
  "operator_id",
  "profile",
  "package_version",
  "additional_package",
  "branch_id",
  "active",
  "starts_at",
  "ends_at",
  "revision",
  "support_ticket",
];
export const isSupportTicket = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= 120 &&
  !/[\r\n]/.test(value) &&
  /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(value);

export function supportIdentityResponse(value: unknown): SupportIdentity | null {
  if (
    !exactObject(value, ["data"]) ||
    !exactObject(value.data, ["user_id", "operator_id", "memberships"])
  )
    return null;
  const data = value.data;
  if (
    !isPositiveInteger(data.user_id) ||
    !isScopeId(data.operator_id) ||
    !Array.isArray(data.memberships) ||
    !data.memberships.every(
      (row) =>
        exactObject(row, [
          "id",
          "profile",
          "label",
          "package_version",
          "revision",
          "additional_package",
          "capabilities",
          "scope",
          "ends_at",
          "support_ticket",
        ]) &&
        isMembershipId(row.id) &&
        row.profile === "technical-support" &&
        typeof row.label === "string" &&
        row.package_version === 1 &&
        isPositiveInteger(row.revision) &&
        row.additional_package === null &&
        Array.isArray(row.capabilities) &&
        row.capabilities.length === 1 &&
        row.capabilities[0] === "technical.diagnostics.view" &&
        isScope(row.scope) &&
        row.scope.operator_id === data.operator_id &&
        row.scope.assigned_user_id === null &&
        isMembershipInstant(row.ends_at) &&
        isSupportTicket(row.support_ticket),
    ) ||
    new Set(data.memberships.map((row) => row.id)).size !== data.memberships.length
  )
    return null;
  return data as SupportIdentity;
}

export function isSupportSnapshot(
  value: unknown,
  actor: Membership,
  id?: string,
): value is SupportSnapshot {
  return (
    exactObject(value, snapshotKeys) &&
    isMembershipId(value.id) &&
    (id === undefined || value.id === id) &&
    isPositiveInteger(value.user_id) &&
    value.operator_id === actor.scope.operator_id &&
    (value.branch_id === null || isScopeId(value.branch_id)) &&
    (actor.scope.branch_id === null || value.branch_id === actor.scope.branch_id) &&
    value.profile === "technical-support" &&
    value.package_version === 1 &&
    value.additional_package === null &&
    typeof value.active === "boolean" &&
    isPositiveInteger(value.revision) &&
    isSupportTicket(value.support_ticket) &&
    isMembershipInstant(value.starts_at) &&
    isMembershipInstant(value.ends_at) &&
    Date.parse(value.ends_at) > Date.parse(value.starts_at)
  );
}

function pageEnvelope(
  value: unknown,
  page: number,
): value is { data: unknown[]; page: number; has_more: boolean } {
  return (
    isQueryPage(page) &&
    exactObject(value, ["data", "page", "has_more"]) &&
    value.page === page &&
    typeof value.has_more === "boolean" &&
    Array.isArray(value.data) &&
    value.data.length <= 25
  );
}
export function supportDirectoryResponse(
  value: unknown,
  actor: Membership,
  page: number,
): SupportDirectory | null {
  if (!hasAdministrationQueryAccess(actor, "identity.members.manage") || !pageEnvelope(value, page))
    return null;
  if (
    !value.data.every((row) => {
      if (!exactObject(row, [...snapshotKeys, "user"])) return false;
      const { user, ...snapshot } = row;
      return (
        isSupportSnapshot(snapshot, actor) &&
        exactObject(user, ["name", "email", "active"]) &&
        typeof user.name === "string" &&
        typeof user.email === "string" &&
        user.email.length <= 254 &&
        /^[^\s@]+@[^\s@]+$/.test(user.email) &&
        typeof user.active === "boolean"
      );
    })
  )
    return null;
  const data = value.data as SupportDirectory["data"];
  return data.every((row, index) => index === 0 || data[index - 1].id < row.id)
    ? (value as SupportDirectory)
    : null;
}
export function supportHistoryResponse(
  value: unknown,
  actor: Membership,
  id: string,
  page: number,
): SupportHistory | null {
  if (
    !hasAdministrationQueryAccess(actor, "audit.view") ||
    !isMembershipId(id) ||
    !pageEnvelope(value, page)
  )
    return null;
  if (
    !value.data.every(
      (event) =>
        exactObject(event, [
          "operation_id",
          "actor_user_id",
          "actor_membership_id",
          "reason",
          "before",
          "after",
          "occurred_at",
        ]) &&
        isMembershipId(event.operation_id) &&
        isPositiveInteger(event.actor_user_id) &&
        isMembershipId(event.actor_membership_id) &&
        typeof event.reason === "string" &&
        isMembershipInstant(event.occurred_at) &&
        event.occurred_at.endsWith("+00:00") &&
        isSupportSnapshot(event.after, actor, id) &&
        (event.before === null
          ? event.after.revision === 1
          : isSupportSnapshot(event.before, actor, id) &&
            event.before.user_id === event.after.user_id &&
            event.before.revision + 1 === event.after.revision),
    )
  )
    return null;
  const data = value.data as SupportHistory["data"];
  const coherent = data.every((event, index) => {
    if (event.after.user_id !== data[0].after.user_id) return false;
    if (index === 0) return true;
    const newer = data[index - 1];
    if (newer.after.revision <= event.after.revision) return false;
    if (newer.after.revision !== event.after.revision + 1) return true;
    return snapshotKeys.every((key) => {
      const before = newer.before?.[key];
      const after = event.after[key];
      return (key === "starts_at" || key === "ends_at") &&
        typeof before === "string" &&
        typeof after === "string"
        ? Date.parse(before) === Date.parse(after)
        : before === after;
    });
  });
  return coherent && new Set(data.map((event) => event.operation_id)).size === data.length
    ? (value as SupportHistory)
    : null;
}

function text(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    [...value].length <= max &&
    !value.includes("\0")
  );
}
export function isSupportInput(
  input: SupportChange | SupportInvitation,
  actor: Membership,
  id?: string,
): boolean {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const change = "expected_revision" in input;
  const required = [
    "operation_id",
    "profile",
    "reason",
    "ends_at",
    "support_ticket",
    ...(change
      ? ["user_id", "package_version", "active", "starts_at", "expected_revision"]
      : ["name", "email"]),
  ];
  if (
    !input ||
    !required.every((key) => Object.hasOwn(input, key)) ||
    Object.keys(input).some(
      (key) => ![...required, "branch_id", "additional_package"].includes(key),
    )
  )
    return false;
  const common =
    hasAdministrationQueryAccess(actor, "identity.members.manage") &&
    isMembershipId(input.operation_id) &&
    input.profile === "technical-support" &&
    text(input.reason, 500) &&
    isSupportTicket(input.support_ticket) &&
    isMembershipInstant(input.ends_at) &&
    input.additional_package == null &&
    (input.branch_id == null || isScopeId(input.branch_id)) &&
    (actor.scope.branch_id === null || input.branch_id === actor.scope.branch_id);
  return (
    common &&
    (change
      ? isPositiveInteger(input.user_id) &&
        input.package_version === 1 &&
        typeof input.active === "boolean" &&
        isMembershipInstant(input.starts_at) &&
        Date.parse(input.ends_at) > Date.parse(input.starts_at) &&
        Number.isSafeInteger(input.expected_revision) &&
        (id === undefined
          ? input.expected_revision === 0
          : isMembershipId(id) &&
            input.expected_revision >= 1 &&
            input.expected_revision <= 2147483646)
      : text(input.name, 255) &&
        new TextEncoder().encode(input.name).length <= 255 &&
        typeof input.email === "string" &&
        input.email.length <= 254 &&
        input.email === input.email.trim().toLowerCase() &&
        /^[^\s@]+@[^\s@]+$/.test(input.email))
  );
}
export function supportWriteResponse(
  value: unknown,
  actor: Membership,
  input: SupportChange | SupportInvitation,
  id = input.operation_id,
): SupportSnapshot | null {
  if (
    !isSupportInput(
      input,
      actor,
      "expected_revision" in input && input.expected_revision !== 0 ? id : undefined,
    ) ||
    !exactObject(value, ["data"]) ||
    !isSupportSnapshot(value.data, actor, id)
  )
    return null;
  const result = value.data;
  const change = "expected_revision" in input;
  return result.support_ticket === input.support_ticket &&
    result.branch_id === (input.branch_id ?? null) &&
    Date.parse(result.ends_at) === Date.parse(input.ends_at) &&
    result.revision === (change ? input.expected_revision + 1 : 1) &&
    result.active === (change ? input.active : true) &&
    (!change ||
      (result.user_id === input.user_id &&
        Date.parse(result.starts_at) === Date.parse(input.starts_at)))
    ? result
    : null;
}
