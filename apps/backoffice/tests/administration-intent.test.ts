import { expect, it } from "vitest";
import {
  businessDateInput,
  prepareAdministrationIntent,
} from "../src/features/identity/administration-intent";
import { administrator, concession, operationId } from "./administration-editor-fixture";

function fields(overrides: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    name: " Cuenta sintética ",
    email: "FIXTURE@example.invalid",
    profile: "sales",
    reason: " Alta autorizada personalmente ",
    starts_at: "2026-10-09T09:00:03",
    active: "on",
    ...overrides,
  }))
    data.set(key, value);
  return data;
}

it("prepares an immutable invitation using canonical contact and server-owned start", () => {
  const result = prepareAdministrationIntent(fields(), administrator, operationId, null);
  expect(result).toEqual({
    kind: "invite",
    input: {
      operation_id: operationId,
      name: "Cuenta sintética",
      email: "fixture@example.invalid",
      profile: "sales",
      reason: "Alta autorizada personalmente",
      branch_id: null,
      ends_at: null,
      additional_package: null,
    },
  });
  expect(Object.isFrozen(result) && Object.isFrozen(result.input)).toBe(true);
});
it("converts Dominican clock inputs to contract-valid UTC and does not inherit another grant", () => {
  const result = prepareAdministrationIntent(
    fields({ ends_at: "2026-10-10T09:00:03" }),
    administrator,
    operationId,
    { kind: "create", snapshot: concession },
  );
  expect(result.kind).toBe("create");
  expect(result.input).toMatchObject({
    user_id: 2,
    expected_revision: 0,
    starts_at: "2026-10-09T13:00:03+00:00",
    ends_at: "2026-10-10T13:00:03+00:00",
  });
  expect(businessDateInput("2026-10-09T03:00:03+00:00")).toBe("2026-10-08T23:00:03");
});
it("preserves revision, selected user and original instant when revoking a concession", () => {
  const result = prepareAdministrationIntent(
    fields({ active: "", profile: "operations" }),
    administrator,
    operationId,
    { kind: "revise", snapshot: concession },
  );
  expect(result).toMatchObject({
    kind: "revise",
    target: concession.id,
    input: {
      user_id: concession.user_id,
      expected_revision: 2,
      active: false,
      starts_at: concession.starts_at,
    },
  });
});
it.each(["2026-02-30T09:00", "2026-10-09T25:00", "2026-10-09", "bad"])(
  "rejects invalid calendar input %s before dispatch",
  (starts_at) => {
    expect(() =>
      prepareAdministrationIntent(fields({ starts_at }), administrator, operationId, {
        kind: "create",
        snapshot: concession,
      }),
    ).toThrow();
  },
);
it("rejects wrong operator, hidden directory fields and missing authority", () => {
  for (const snapshot of [
    { ...concession, operator_id: "operator-b" },
    { ...concession, user: { name: "Extra private data" } },
  ])
    expect(() =>
      prepareAdministrationIntent(fields(), administrator, operationId, {
        kind: "revise",
        snapshot,
      }),
    ).toThrow();
  expect(() =>
    prepareAdministrationIntent(
      fields(),
      { ...administrator, capabilities: [] },
      operationId,
      null,
    ),
  ).toThrow();
});
it("forces the actor branch and allows payment package only for reservations", () => {
  const branchActor = {
    ...administrator,
    scope: { ...administrator.scope, branch_id: "branch-a" },
  };
  const result = prepareAdministrationIntent(
    fields({ branch_id: "branch-b", payments: "on" }),
    branchActor,
    operationId,
    null,
  );
  expect(result.input).toMatchObject({ branch_id: "branch-a", additional_package: null });
  const reservation = prepareAdministrationIntent(
    fields({ profile: "reservations", payments: "on" }),
    administrator,
    operationId,
    null,
  );
  expect(reservation.input.additional_package).toBe("reservation-payments:v1");
});
