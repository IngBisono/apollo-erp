import {
  isMembership,
  isMembershipId,
  isPositiveInteger,
  isProfile,
  isScopeId,
  type Membership,
} from "./identity-response";
import { exactObject } from "./platform-response";
import type { components } from "./platform-v1.generated";

export type DirectoryPage = components["schemas"]["MembershipPage"];
export type HistoryPage = components["schemas"]["MembershipHistoryPage"];
export type SecurityPage = components["schemas"]["SecurityEventPage"];
type Snapshot = components["schemas"]["MembershipSnapshot"];
const snapshotKeys: (keyof Snapshot)[] = [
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
];

export function isQueryPage(value: unknown): value is number {
  return isPositiveInteger(value) && value <= 1000;
}

export function hasAdministrationQueryAccess(
  actor: Membership,
  capability: "identity.members.manage" | "audit.view",
  operatorWide = false,
) {
  return (
    isMembership(actor) &&
    actor.profile === "administrator" &&
    actor.capabilities.includes(capability) &&
    (!operatorWide || actor.scope.branch_id === null)
  );
}

export function isMembershipInstant(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/.test(value)
  )
    return false;
  const local = new Date(`${value.slice(0, 19)}Z`);
  return (
    Number.isFinite(Date.parse(value)) &&
    Number.isFinite(local.getTime()) &&
    local.toISOString().slice(0, 19) === value.slice(0, 19)
  );
}

export function isMembershipSnapshot(
  value: unknown,
  actor: Membership,
  id?: string,
): value is Snapshot {
  return (
    exactObject(value, snapshotKeys) &&
    isMembershipId(value.id) &&
    (id === undefined || value.id === id) &&
    isPositiveInteger(value.user_id) &&
    value.operator_id === actor.scope.operator_id &&
    (value.branch_id === null || isScopeId(value.branch_id)) &&
    (actor.scope.branch_id === null || value.branch_id === actor.scope.branch_id) &&
    isProfile(value.profile) &&
    value.package_version === 1 &&
    (value.additional_package === null ||
      (value.profile === "reservations" &&
        value.additional_package === "reservation-payments:v1")) &&
    typeof value.active === "boolean" &&
    isPositiveInteger(value.revision) &&
    isMembershipInstant(value.starts_at) &&
    (value.ends_at === null ||
      (isMembershipInstant(value.ends_at) &&
        Date.parse(value.ends_at) > Date.parse(value.starts_at)))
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

export function directoryResponse(
  value: unknown,
  actor: Membership,
  page: number,
): DirectoryPage | null {
  if (!hasAdministrationQueryAccess(actor, "identity.members.manage") || !pageEnvelope(value, page))
    return null;
  const rows = value.data;
  if (
    !rows.every((row) => {
      if (!exactObject(row, [...snapshotKeys, "user"])) return false;
      const { user, ...membership } = row;
      return (
        isMembershipSnapshot(membership, actor) &&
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
  const data = rows as DirectoryPage["data"];
  return data.every((row, index) => index === 0 || data[index - 1].id < row.id)
    ? (value as DirectoryPage)
    : null;
}

export function historyResponse(
  value: unknown,
  actor: Membership,
  id: string,
  page: number,
): HistoryPage | null {
  if (
    !isMembershipId(id) ||
    !hasAdministrationQueryAccess(actor, "audit.view") ||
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
        isMembershipSnapshot(event.after, actor, id) &&
        (event.before === null
          ? event.after.revision === 1
          : isMembershipSnapshot(event.before, actor, id) &&
            event.before.user_id === event.after.user_id &&
            event.before.revision + 1 === event.after.revision),
    )
  )
    return null;
  const data = value.data as HistoryPage["data"];
  const coherent = data.every((event, index) => {
    if (event.after.user_id !== data[0].after.user_id) return false;
    if (index === 0) return true;
    const newer = data[index - 1];
    if (newer.after.revision <= event.after.revision) return false;
    if (newer.after.revision !== event.after.revision + 1) return true;
    return snapshotKeys.every((key) => {
      const before = newer.before?.[key];
      const after = event.after[key];
      if (
        (key === "starts_at" || key === "ends_at") &&
        typeof before === "string" &&
        typeof after === "string"
      )
        return Date.parse(before) === Date.parse(after);
      return before === after;
    });
  });
  return coherent && new Set(data.map((event) => event.operation_id)).size === data.length
    ? (value as HistoryPage)
    : null;
}

export function securityResponse(
  value: unknown,
  actor: Membership,
  page: number,
): SecurityPage | null {
  // Account events have no historical branch field; never infer it from current membership.
  if (!hasAdministrationQueryAccess(actor, "audit.view", true) || !pageEnvelope(value, page))
    return null;
  if (
    !value.data.every(
      (event) =>
        exactObject(event, ["id", "user_id", "event", "occurred_at"]) &&
        isMembershipId(event.id) &&
        isPositiveInteger(event.user_id) &&
        typeof event.event === "string" &&
        [...event.event].length <= 32 &&
        isMembershipInstant(event.occurred_at),
    )
  )
    return null;
  const data = value.data as SecurityPage["data"];
  const ordered = data.every((event, index) => {
    if (index === 0) return true;
    const previous = data[index - 1];
    const previousTime = Date.parse(previous.occurred_at);
    const time = Date.parse(event.occurred_at);
    return previousTime > time || (previousTime === time && previous.id > event.id);
  });
  return ordered && new Set(data.map((event) => event.id)).size === data.length
    ? (value as SecurityPage)
    : null;
}
