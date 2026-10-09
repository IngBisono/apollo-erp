import { expect, it, vi } from "vitest";
import { createAdministrationQueriesApi } from "../src/api/administration-api";
import {
  directoryResponse,
  historyResponse,
  securityResponse,
} from "../src/api/administration-response";
import type { Membership } from "../src/api/identity-response";

const actor: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["identity.members.manage", "audit.view"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
const target = "22345678-1234-1234-1234-123456789abc";
const snapshot = {
  id: target,
  user_id: 2,
  operator_id: "operator-a",
  profile: "reservations",
  package_version: 1,
  additional_package: null,
  branch_id: "branch-a",
  active: false,
  starts_at: "2026-10-09T09:00:00-04:00",
  ends_at: null,
  revision: 2,
};
const row = {
  ...snapshot,
  user: { name: "Usuario sintético", email: "fixture@example.invalid", active: false },
};
const event = {
  operation_id: "32345678-1234-1234-1234-123456789abc",
  actor_user_id: 1,
  actor_membership_id: actor.id,
  reason: "Cambio sintético",
  before: { ...snapshot, revision: 1 },
  after: snapshot,
  occurred_at: "2026-10-09T13:00:00+00:00",
};
const security = {
  id: target,
  user_id: 2,
  event: "password_reset",
  occurred_at: "2026-10-09T13:00:00+00:00",
};
const envelope = (data: unknown[], page = 1) => ({ data, page, has_more: false });
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const origin = "http://127.0.0.1:4173";

it("reads three generated GET contracts with only canonical page and selected actor header", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json(envelope([row], 2)))
    .mockResolvedValueOnce(json(envelope([event])))
    .mockResolvedValueOnce(json(envelope([security])));
  const api = createAdministrationQueriesApi(origin, transport);
  expect((await api.directory(actor, 2)).data[0]).toEqual(row);
  expect((await api.history(actor, target)).data[0]).toEqual(event);
  expect((await api.security(actor)).data[0]).toEqual(security);
  const paths = [
    "memberships?page=2",
    `memberships/${target}/history?page=1`,
    "security-events?page=1",
  ];
  transport.mock.calls.forEach(([input], index) => {
    const request = input as Request;
    expect(request.url).toBe(`${origin}/api/apollo/v1/identity/${paths[index]}`);
    expect(request.method).toBe("GET");
    expect(request.headers.get("X-Apollo-Membership")).toBe(actor.id);
    expect(request.credentials).toBe("same-origin");
    expect(request.redirect).toBe("error");
    expect(request.cache).toBe("no-store");
    expect(request.body).toBeNull();
    expect(request.signal).toBeInstanceOf(AbortSignal);
  });
});

it("accepts empty pages, revoked rows, a scoped director and creation history", async () => {
  const branch = { ...actor, scope: { ...actor.scope, branch_id: "branch-a" } };
  expect(directoryResponse(envelope([row]), branch, 1)).not.toBeNull();
  expect(
    historyResponse(
      envelope([{ ...event, before: null, after: { ...snapshot, revision: 1 } }]),
      branch,
      target,
      1,
    ),
  ).not.toBeNull();
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => json(envelope([])));
  const api = createAdministrationQueriesApi(origin, transport);
  await expect(api.directory(actor)).resolves.toEqual(envelope([]));
  await expect(api.history(actor, target)).resolves.toEqual(envelope([]));
  await expect(api.security(actor)).resolves.toEqual(envelope([]));
});

it.each([0, -1, 1.5, 1001, NaN, Infinity, "1", null])(
  "rejects an invalid input page %s before transport",
  (page) => {
    const transport = vi.fn<typeof fetch>();
    const api = createAdministrationQueriesApi(origin, transport);
    for (const read of [
      () => api.directory(actor, page as number),
      () => api.history(actor, target, page as number),
      () => api.security(actor, page as number),
    ])
      expect(read).toThrow(expect.objectContaining({ kind: "input" }));
    expect(transport).not.toHaveBeenCalled();
  },
);

it.each([
  { ...actor, capabilities: [] },
  { ...actor, profile: "reservations" as const },
  { ...actor, id: `${actor.id}\n` },
  { ...actor, scope: { ...actor.scope, assigned_user_id: 1 } },
])(
  "rejects invalid or unsupported actor at both request and response boundaries: %#",
  (invalid) => {
    const transport = vi.fn<typeof fetch>();
    const api = createAdministrationQueriesApi(origin, transport);
    expect(() => api.directory(invalid)).toThrow();
    expect(() => api.history(invalid, target)).toThrow();
    expect(() => api.security(invalid)).toThrow();
    expect(directoryResponse(envelope([row]), invalid, 1)).toBeNull();
    expect(historyResponse(envelope([event]), invalid, target, 1)).toBeNull();
    expect(securityResponse(envelope([security]), invalid, 1)).toBeNull();
    expect(transport).not.toHaveBeenCalled();
  },
);

it("requires operator-wide audit for account events and canonical history target", () => {
  const transport = vi.fn<typeof fetch>();
  const api = createAdministrationQueriesApi(origin, transport);
  const branch = { ...actor, scope: { ...actor.scope, branch_id: "branch-a" } };
  expect(() => api.security(branch)).toThrow();
  expect(securityResponse(envelope([security]), branch, 1)).toBeNull();
  for (const invalid of ["../target", `${target}\n`, "foreign"])
    expect(() => api.history(actor, invalid)).toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  { ...row, operator_id: "operator-b" },
  { ...row, user_id: 0 },
  { ...row, profile: "unknown" },
  { ...row, package_version: 2 },
  { ...row, profile: "finance", additional_package: "reservation-payments:v1" },
  { ...row, revision: 0 },
  { ...row, password: "synthetic-private" },
  { ...row, user: { ...row.user, token: "synthetic-private" } },
  { ...row, user: { ...row.user, email: "invalid" } },
  { ...row, starts_at: "2026-02-30T09:00:00-04:00" },
  { ...row, starts_at: "2026-10-09 09:00:00" },
  { ...row, ends_at: row.starts_at },
])("rejects invalid, secret-bearing or crossed directory snapshots: %#", (invalid) => {
  expect(directoryResponse(envelope([invalid]), actor, 1)).toBeNull();
});

it("rejects wrong pagination, excessive or duplicate rows and both historical scopes", () => {
  for (const data of [
    envelope([row], 2),
    { ...envelope([row]), total: 1 },
    envelope(Array(26).fill(row)),
    envelope([row, row]),
  ])
    expect(directoryResponse(data, actor, 1)).toBeNull();
  const branch = { ...actor, scope: { ...actor.scope, branch_id: "branch-a" } };
  expect(directoryResponse(envelope([{ ...row, branch_id: "branch-b" }]), branch, 1)).toBeNull();
  for (const invalid of [
    { ...event, before: { ...event.before, branch_id: "branch-b" } },
    { ...event, after: { ...event.after, branch_id: "branch-b" } },
    { ...event, before: { ...event.before, operator_id: "operator-b" } },
    { ...event, after: { ...event.after, id: actor.id } },
    { ...event, before: { ...event.before, user_id: 3 } },
    { ...event, before: { ...event.before, revision: 2 } },
    { ...event, before: null },
    { ...event, occurred_at: "2026-10-09T09:00:00-04:00" },
    { ...event, fingerprint: "synthetic-private" },
  ])
    expect(historyResponse(envelope([invalid]), branch, target, 1)).toBeNull();
});

it("rejects security projections with unknown fields, invalid times, oversized event or duplicate IDs", () => {
  for (const invalid of [
    { ...security, user_id: 0 },
    { ...security, event: "x".repeat(33) },
    { ...security, occurred_at: "2026-02-30T09:00:00+00:00" },
    { ...security, occurred_at: "2026-10-09T09:00:00" },
    { ...security, recovery_codes: ["synthetic-private"] },
  ])
    expect(securityResponse(envelope([invalid]), actor, 1)).toBeNull();
  expect(securityResponse(envelope([security, security]), actor, 1)).toBeNull();
  expect(historyResponse(envelope([event, event]), actor, target, 1)).toBeNull();
});

function historyEvent(revision: number, operation: string, user = 2) {
  return {
    ...event,
    operation_id: operation,
    before: { ...snapshot, revision: revision - 1, user_id: user },
    after: { ...snapshot, revision, user_id: user },
  };
}
const operation2 = "42345678-1234-1234-1234-123456789abc";
it.each([
  { events: [historyEvent(4, event.operation_id), historyEvent(2, operation2, 3)] },
  { events: [historyEvent(2, event.operation_id), historyEvent(2, operation2)] },
  { events: [historyEvent(2, event.operation_id), historyEvent(4, operation2)] },
])("rejects cross-event user and revision inconsistencies: %#", ({ events }) => {
  expect(historyResponse(envelope(events), actor, target, 1)).toBeNull();
});
it("accepts descending history with revision gaps caused by scoped filtering", () => {
  const events = [historyEvent(4, event.operation_id), historyEvent(2, operation2)];
  expect(historyResponse(envelope(events), actor, target, 1)).toEqual(envelope(events));
});

it.each([
  { active: true },
  { profile: "sales" },
  { branch_id: "branch-b" },
  { additional_package: "reservation-payments:v1" },
  { starts_at: "2026-10-08T09:00:00-04:00" },
])("rejects inconsistent snapshots between consecutive history revisions: %#", (change) => {
  const newer = historyEvent(3, event.operation_id);
  const older = historyEvent(2, operation2);
  expect(historyResponse(envelope([newer, older]), actor, target, 1)).not.toBeNull();
  const changed = { ...newer, before: { ...newer.before, ...change } };
  expect(historyResponse(envelope([changed, older]), actor, target, 1)).toBeNull();
});
it("compares consecutive history dates as instants instead of rejecting equivalent offsets", () => {
  const newer = historyEvent(3, event.operation_id);
  const equivalent = {
    ...newer,
    before: { ...newer.before, starts_at: "2026-10-09T13:00:00+00:00" },
  };
  const events = [equivalent, historyEvent(2, operation2)];
  expect(historyResponse(envelope(events), actor, target, 1)).toEqual(envelope(events));
});

it.each([
  { events: [security, { ...security, id: operation2, occurred_at: "2026-10-09T14:00:00+00:00" }] },
  { events: [security, { ...security, id: operation2 }] },
])("rejects security pages with ascending timestamps or tie-breaker IDs: %#", ({ events }) => {
  expect(securityResponse(envelope(events), actor, 1)).toBeNull();
});
it("accepts descending security instants and UUID ties", () => {
  const events = [
    { ...security, id: operation2, occurred_at: "2026-10-09T14:00:00+00:00" },
    { ...security, id: event.operation_id },
    security,
  ];
  expect(securityResponse(envelope(events), actor, 1)).toEqual(envelope(events));
});
it("rejects inverted directory UUID order while accepting its ascending positive control", () => {
  const next = { ...row, id: operation2 };
  expect(directoryResponse(envelope([next, row]), actor, 1)).toBeNull();
  expect(directoryResponse(envelope([row, next]), actor, 1)).toEqual(envelope([row, next]));
});

it("shares safe errors, aborts without retries and rejects malformed successful transport", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      json({ error: { code: "access_denied", message: "synthetic-private" } }, 403),
    )
    .mockResolvedValueOnce(json({ ...envelope([row]), total: 1 }))
    .mockRejectedValueOnce(new Error("synthetic-private"));
  const api = createAdministrationQueriesApi(origin, transport);
  await expect(api.directory(actor)).rejects.toMatchObject({
    kind: "api",
    status: 403,
    code: "access_denied",
  });
  await expect(api.directory(actor)).rejects.toMatchObject({ kind: "protocol" });
  await expect(api.security(actor)).rejects.not.toHaveProperty("message", "synthetic-private");
  const abort = new AbortController();
  abort.abort("synthetic-private");
  await expect(api.history(actor, target, 1, abort.signal)).rejects.toMatchObject({
    kind: "unavailable",
  });
  expect(transport).toHaveBeenCalledTimes(3);
});
