import { isMembershipSnapshot } from "../../api/administration-response";
import {
  isMembershipChangeInput,
  isUserInvitationInput,
  type MembershipChangeInput,
  type MembershipSnapshot,
  type UserInvitationInput,
} from "../../api/administration-write-response";
import { isProfile, type Membership } from "../../api/identity-response";

export type AdministrationIntent =
  | { kind: "invite"; input: UserInvitationInput }
  | { kind: "create"; input: MembershipChangeInput }
  | { kind: "revise"; target: string; input: MembershipChangeInput };
export type EditorTarget = { kind: "create" | "revise"; snapshot: MembershipSnapshot };

const businessClock = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Santo_Domingo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
export function businessDateInput(instant: string) {
  const values = Object.fromEntries(
    businessClock.formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}:${values.second}`;
}
export function businessInstant(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) throw new Error("Invalid instant");
  const precise = value.length === 16 ? `${value}:00` : value;
  const parsed = new Date(`${precise}-04:00`);
  if (!Number.isFinite(parsed.getTime()) || businessDateInput(parsed.toISOString()) !== precise)
    throw new Error("Invalid instant");
  return `${parsed.toISOString().slice(0, 19)}+00:00`;
}

export function prepareAdministrationIntent(
  fields: FormData,
  actor: Membership,
  operationId: string,
  target: EditorTarget | null,
): AdministrationIntent {
  const text = (name: string) => String(fields.get(name) ?? "").trim();
  if (target && !isMembershipSnapshot(target.snapshot, actor, target.snapshot.id))
    throw new Error("Invalid target");
  const chosenInstant = (name: string, previous: string | null) =>
    previous && text(name) === businessDateInput(previous) ? previous : businessInstant(text(name));
  const profile = text("profile");
  if (!isProfile(profile)) throw new Error("Invalid profile");
  const common = {
    operation_id: operationId,
    profile,
    reason: text("reason"),
    branch_id: actor.scope.branch_id ?? (text("branch_id") || null),
    ends_at: text("ends_at")
      ? chosenInstant("ends_at", target?.kind === "revise" ? target.snapshot.ends_at : null)
      : null,
    additional_package:
      profile === "reservations" && fields.get("payments") === "on"
        ? ("reservation-payments:v1" as const)
        : null,
  };
  if (!target) {
    const input = { ...common, name: text("name"), email: text("email").toLowerCase() };
    if (!isUserInvitationInput(input, actor)) throw new Error("Invalid invitation");
    return Object.freeze({ kind: "invite", input: Object.freeze(input) });
  }
  const input: MembershipChangeInput = {
    ...common,
    user_id: target.snapshot.user_id,
    package_version: 1,
    active: fields.get("active") === "on",
    starts_at: chosenInstant(
      "starts_at",
      target.kind === "revise" ? target.snapshot.starts_at : null,
    ),
    expected_revision: target.kind === "revise" ? target.snapshot.revision : 0,
  };
  if (
    !isMembershipChangeInput(
      input,
      actor,
      target.kind === "revise" ? target.snapshot.id : undefined,
    )
  )
    throw new Error("Invalid grant");
  return target.kind === "revise"
    ? Object.freeze({ kind: "revise", target: target.snapshot.id, input: Object.freeze(input) })
    : Object.freeze({ kind: "create", input: Object.freeze(input) });
}
