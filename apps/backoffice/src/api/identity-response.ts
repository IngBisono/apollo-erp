import { exactObject } from "./platform-response";
import type { components, operations } from "./platform-v1.generated";

export type Membership = components["schemas"]["MembershipContext"];
export type Scope = components["schemas"]["Scope"];
export type Identity =
  operations["getIdentity"]["responses"][200]["content"]["application/json"]["data"];
export type Area = operations["getAuthorizedArea"]["parameters"]["path"]["area"];
export type AuthorizedArea =
  operations["getAuthorizedArea"]["responses"][200]["content"]["application/json"]["data"];

// Published v1 projection limits, not an authorization engine. The server owns grants.
const baseCapabilities: Record<
  Exclude<Membership["profile"], "administrator">,
  readonly string[]
> = {
  reservations: [
    "reservations.view",
    "reservations.write",
    "reservations.cancel",
    "reservations.suspend",
  ],
  operations: [
    "operations.view",
    "operations.dispatch",
    "operations.transition",
    "operations.costs",
  ],
  sales: ["sales.view", "sales.write", "sales.quote", "sales.handoff"],
  finance: [
    "finance.view",
    "finance.invoice",
    "finance.receivable",
    "finance.payable",
    "finance.treasury",
    "finance.refund",
  ],
};
const profileCapabilities: Record<Membership["profile"], readonly string[]> = {
  ...baseCapabilities,
  administrator: [
    ...Object.values(baseCapabilities).flat(),
    "reservations.collect_payment",
    "reservations.voucher_settings",
    "administration.view",
    "identity.members.manage",
    "configuration.manage",
    "audit.view",
    "approvals.manager",
  ],
};
export const isProfile = (value: unknown): value is Membership["profile"] =>
  typeof value === "string" && Object.hasOwn(profileCapabilities, value);

function hasAllowedCapabilities(
  profile: Membership["profile"],
  additionalPackage: unknown,
  capabilities: unknown,
): capabilities is string[] {
  return (
    Array.isArray(capabilities) &&
    capabilities.every(
      (capability) =>
        typeof capability === "string" &&
        (profileCapabilities[profile].includes(capability) ||
          (additionalPackage === "reservation-payments:v1" &&
            capability === "reservations.collect_payment")),
    )
  );
}

export function isMembershipId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 36 &&
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)
  );
}

export const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
export const isScopeId = (value: unknown): value is string =>
  typeof value === "string" && !/[\r\n]/.test(value) && /^[a-z0-9][a-z0-9-]{2,63}$/.test(value);

export function isScope(value: unknown): value is Scope {
  return (
    exactObject(value, ["operator_id", "branch_id", "assigned_user_id"]) &&
    isScopeId(value.operator_id) &&
    (value.branch_id === null || isScopeId(value.branch_id)) &&
    (value.assigned_user_id === null || isPositiveInteger(value.assigned_user_id))
  );
}

export function isMembership(value: unknown): value is Membership {
  return (
    exactObject(value, [
      "id",
      "profile",
      "label",
      "package_version",
      "revision",
      "additional_package",
      "capabilities",
      "scope",
    ]) &&
    isMembershipId(value.id) &&
    isProfile(value.profile) &&
    typeof value.label === "string" &&
    value.package_version === 1 &&
    isPositiveInteger(value.revision) &&
    (value.additional_package === null ||
      (value.additional_package === "reservation-payments:v1" &&
        value.profile === "reservations")) &&
    hasAllowedCapabilities(value.profile, value.additional_package, value.capabilities) &&
    new Set(value.capabilities).size === value.capabilities.length &&
    // Administration receives payment capability from its base package, not this add-on.
    (value.profile === "administrator" ||
      value.capabilities.includes("reservations.collect_payment") ===
        (value.additional_package === "reservation-payments:v1")) &&
    isScope(value.scope) &&
    (value.profile === "sales"
      ? isPositiveInteger(value.scope.assigned_user_id)
      : value.scope.assigned_user_id === null)
  );
}

export function identityResponse(value: unknown): Identity | null {
  if (
    !exactObject(value, ["data"]) ||
    !exactObject(value.data, ["user_id", "operator_id", "memberships"])
  )
    return null;
  const data = value.data;
  if (
    !isPositiveInteger(data.user_id) ||
    !isScopeId(data.operator_id) ||
    !Array.isArray(data.memberships)
  )
    return null;
  if (
    !data.memberships.every(
      (membership) =>
        isMembership(membership) &&
        membership.scope.operator_id === data.operator_id &&
        (membership.scope.assigned_user_id === null ||
          membership.scope.assigned_user_id === data.user_id),
    ) ||
    new Set(data.memberships.map((membership) => membership.id)).size !== data.memberships.length
  )
    return null;
  return data as Identity;
}

export function contextResponse(value: unknown, identity: Identity, id: string): Membership | null {
  if (!exactObject(value, ["data"]) || !isMembership(value.data)) return null;
  const context = value.data;
  // A fresh context may legitimately have a different revision or branch than the list.
  return context.id === id &&
    context.scope.operator_id === identity.operator_id &&
    (context.scope.assigned_user_id === null || context.scope.assigned_user_id === identity.user_id)
    ? context
    : null;
}

export function areaResponse(
  value: unknown,
  membership: Membership,
  area: Area,
): AuthorizedArea | null {
  if (
    !isMembership(membership) ||
    !exactObject(value, ["data"]) ||
    !exactObject(value.data, ["area", "membership_id", "scope"]) ||
    !isScope(value.data.scope)
  )
    return null;
  const data = value.data;
  const scope = value.data.scope;
  return membership.capabilities.includes(`${area}.view`) &&
    data.area === area &&
    data.membership_id === membership.id &&
    scope.operator_id === membership.scope.operator_id &&
    scope.branch_id === membership.scope.branch_id &&
    scope.assigned_user_id === membership.scope.assigned_user_id
    ? (data as AuthorizedArea)
    : null;
}
