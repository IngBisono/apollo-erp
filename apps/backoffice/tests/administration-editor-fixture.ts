import type { MembershipSnapshot } from "../src/api/administration-write-response";
import type { Membership } from "../src/api/identity-response";

export const administrator: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["administration.view", "identity.members.manage", "audit.view"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
export const concession: MembershipSnapshot = {
  id: "32345678-1234-1234-1234-123456789abc",
  user_id: 2,
  operator_id: "operator-a",
  profile: "operations",
  package_version: 1,
  additional_package: null,
  branch_id: null,
  active: true,
  revision: 2,
  starts_at: "2026-10-09T13:00:03+00:00",
  ends_at: null,
};
export const operationId = "42345678-1234-1234-1234-123456789abc";
