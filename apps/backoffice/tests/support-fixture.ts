import type {
  SupportChange,
  SupportIdentity,
  SupportInvitation,
  SupportSnapshot,
} from "../src/api/support-response";
import { operationId } from "./administration-editor-fixture";

export const supportSnapshot: SupportSnapshot = {
  id: operationId,
  user_id: 2,
  operator_id: "operator-a",
  profile: "technical-support",
  package_version: 1,
  additional_package: null,
  branch_id: null,
  active: true,
  starts_at: "2026-10-27T12:00:00+00:00",
  ends_at: "2099-10-27T13:00:00+00:00",
  revision: 1,
  support_ticket: "SUPPORT-42",
};
export const supportIdentity: SupportIdentity = {
  user_id: 2,
  operator_id: "operator-a",
  memberships: [
    {
      id: supportSnapshot.id,
      profile: "technical-support",
      label: "Soporte técnico temporal",
      package_version: 1,
      additional_package: null,
      revision: 1,
      capabilities: ["technical.diagnostics.view"],
      support_ticket: supportSnapshot.support_ticket,
      ends_at: supportSnapshot.ends_at,
      scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
    },
  ],
};
export const supportChange: SupportChange = {
  operation_id: operationId,
  user_id: 2,
  profile: "technical-support",
  package_version: 1,
  active: true,
  starts_at: supportSnapshot.starts_at,
  ends_at: supportSnapshot.ends_at,
  expected_revision: 0,
  support_ticket: "SUPPORT-42",
  reason: "Verificación personal confirmada",
};
export const supportInvitation: SupportInvitation = {
  operation_id: operationId,
  name: "Cuenta técnica sintética",
  email: "support@example.invalid",
  profile: "technical-support",
  reason: "Verificación personal confirmada",
  support_ticket: "SUPPORT-42",
  ends_at: supportSnapshot.ends_at,
};
export const supportRow = {
  ...supportSnapshot,
  user: { name: "Cuenta técnica sintética", email: supportInvitation.email, active: true },
};
export const emptySupportPage = { data: [], page: 1, has_more: false };
