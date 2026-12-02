import type { Membership } from "../../api/identity-response";
import {
  isSupportInput,
  isSupportSnapshot,
  type SupportChange,
  type SupportInvitation,
  type SupportSnapshot,
} from "../../api/support-response";
import { businessDateInput, businessInstant } from "./administration-intent";

export type SupportIntent =
  | { kind: "invite"; input: SupportInvitation }
  | { kind: "create"; input: SupportChange }
  | { kind: "revise"; target: string; input: SupportChange };
/** Write state reported to hosts that must not drop an in-flight or unknown operation. */
export type SupportWriteState = "none" | "sending" | "uncertain";
export type SupportTarget = "invite" | "create" | SupportSnapshot;

export function prepareSupportIntent(
  fields: FormData,
  actor: Membership,
  operation: string,
  target: SupportTarget,
): SupportIntent {
  const text = (name: string) => String(fields.get(name) ?? "").trim();
  const snapshot = typeof target === "object" ? target : null;
  if (snapshot && !isSupportSnapshot(snapshot, actor)) throw new Error("Invalid support target");
  const instant = (name: "starts_at" | "ends_at") =>
    snapshot && text(name) === businessDateInput(snapshot[name])
      ? snapshot[name]
      : businessInstant(text(name));
  const common = {
    operation_id: operation,
    profile: "technical-support" as const,
    reason: text("reason"),
    support_ticket: text("support_ticket"),
    ends_at: instant("ends_at"),
    branch_id: actor.scope.branch_id ?? (text("branch_id") || null),
  };
  if (target === "invite") {
    const input: SupportInvitation = {
      ...common,
      name: text("name"),
      email: text("email").toLowerCase(),
    };
    if (!isSupportInput(input, actor)) throw new Error("Invalid support invitation");
    return Object.freeze({ kind: "invite", input: Object.freeze(input) });
  }
  const input: SupportChange = {
    ...common,
    user_id: snapshot?.user_id ?? Number(text("user_id")),
    package_version: 1,
    active: fields.get("active") === "on",
    starts_at: instant("starts_at"),
    expected_revision: snapshot?.revision ?? 0,
  };
  if (!isSupportInput(input, actor, snapshot?.id)) throw new Error("Invalid support change");
  return snapshot
    ? Object.freeze({ kind: "revise", target: snapshot.id, input: Object.freeze(input) })
    : Object.freeze({ kind: "create", input: Object.freeze(input) });
}
