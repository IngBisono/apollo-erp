import { expect, it, vi } from "vitest";
import {
  AdministrationWriteError,
  createAdministrationWritesApi,
} from "../src/api/administration-write-api";
import {
  administrationWriteResponse,
  type MembershipChangeInput,
  type UserInvitationInput,
} from "../src/api/administration-write-response";
import type { Membership } from "../src/api/identity-response";

const actor: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["identity.members.manage"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
const target = "22345678-1234-1234-1234-123456789abc";
const input: MembershipChangeInput = {
  operation_id: target,
  user_id: 2,
  profile: "reservations",
  package_version: 1,
  active: true,
  starts_at: "2026-10-09T17:00:00-04:00",
  expected_revision: 0,
  reason: "Alta sintética",
};
const invitation: UserInvitationInput = {
  operation_id: target,
  name: "Usuario sintético",
  email: "fixture@example.invalid",
  profile: "reservations",
  reason: "Invitación sintética",
};
const snapshot = {
  id: target,
  user_id: 2,
  operator_id: "operator-a",
  profile: "reservations",
  package_version: 1,
  additional_package: null,
  branch_id: null,
  active: true,
  starts_at: "2026-10-09T21:00:00+00:00",
  ends_at: null,
  revision: 1,
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const origin = "http://127.0.0.1:4173";

it("uses generated write contracts, same-origin cookies, CSRF and fixed operation/revision without retries", async () => {
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => json({ data: snapshot }));
  const api = createAdministrationWritesApi(origin, transport);
  await expect(api.create(actor, "synthetic-csrf", input)).resolves.toEqual(snapshot);
  await expect(api.invite(actor, "synthetic-csrf", invitation)).resolves.toEqual(snapshot);
  transport.mockResolvedValueOnce(json({ data: { ...snapshot, active: false, revision: 2 } }));
  const revision = {
    ...input,
    operation_id: "32345678-1234-1234-1234-123456789abc",
    expected_revision: 1,
    active: false,
  };
  await api.revise(actor, "synthetic-csrf", target, revision);
  expect(transport).toHaveBeenCalledTimes(3);
  for (const [index, [raw]] of transport.mock.calls.entries()) {
    const request = raw as Request;
    expect(request.headers.get("X-Apollo-Membership")).toBe(actor.id);
    expect(request.headers.get("X-CSRF-TOKEN")).toBe("synthetic-csrf");
    expect(request.credentials).toBe("same-origin");
    expect(request.redirect).toBe("error");
    expect(request.cache).toBe("no-store");
    expect(request.method).toBe(index === 2 ? "PATCH" : "POST");
    expect(request.url).toBe(
      `${origin}/api/apollo/v1/identity/${index === 1 ? "users/invite" : index === 2 ? `memberships/${target}` : "memberships"}`,
    );
    expect(await request.json()).toEqual(index === 0 ? input : index === 1 ? invitation : revision);
  }
});

it.each([
  { ...input, operation_id: `${target}\n` },
  { ...input, expected_revision: 1 },
  { ...input, user_id: 0 },
  { ...input, user_id: 1.5 },
  { ...input, reason: " " },
  { ...input, reason: "x".repeat(501) },
  { ...input, starts_at: "2026-02-30T00:00:00+00:00" },
  { ...input, ends_at: input.starts_at },
  { ...input, profile: "finance", additional_package: "reservation-payments:v1" },
  { ...input, operator_id: "operator-b" },
  { ...input, active: "true" },
])("rejects malformed or privilege-shaped creation input before transport: %#", (invalid) => {
  const transport = vi.fn<typeof fetch>();
  expect(() =>
    createAdministrationWritesApi(origin, transport).create(
      actor,
      "csrf",
      invalid as MembershipChangeInput,
    ),
  ).toThrow(AdministrationWriteError);
  expect(transport).not.toHaveBeenCalled();
});

it("rejects non-admin, missing capability, crossed branch, CSRF and invalid PATCH before transport", () => {
  const transport = vi.fn<typeof fetch>();
  const api = createAdministrationWritesApi(origin, transport);
  for (const invalid of [
    { ...actor, capabilities: [] },
    { ...actor, profile: "finance" as const },
    { ...actor, scope: { ...actor.scope, branch_id: "branch-a" } },
  ])
    expect(() => api.create(invalid, "csrf", input)).toThrow();
  for (const csrf of ["", "x\r\ny", "x\0y"])
    expect(() => api.invite(actor, csrf, invitation)).toThrow();
  expect(() =>
    api.revise(actor, "csrf", "../target", { ...input, expected_revision: 1 }),
  ).toThrow();
  expect(() => api.revise(actor, "csrf", target, input)).toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  { ...invitation, name: " " },
  { ...invitation, name: "🙂".repeat(64) },
  { ...invitation, email: "NOT-CANONICAL@EXAMPLE.INVALID" },
  { ...invitation, email: "invalid" },
  { ...invitation, password: "synthetic-private" },
  { ...invitation, ends_at: "invalid" },
])("rejects malformed invitation before transport: %#", (invalid) => {
  const transport = vi.fn<typeof fetch>();
  expect(() =>
    createAdministrationWritesApi(origin, transport).invite(
      actor,
      "csrf",
      invalid as UserInvitationInput,
    ),
  ).toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  { ...snapshot, id: actor.id },
  { ...snapshot, operator_id: "operator-b" },
  { ...snapshot, user_id: 3 },
  { ...snapshot, revision: 2 },
  { ...snapshot, active: false },
  { ...snapshot, profile: "administrator" },
  { ...snapshot, branch_id: "branch-b" },
  { ...snapshot, ends_at: "2026-11-01T00:00:00+00:00" },
  { ...snapshot, starts_at: "2026-10-09T22:00:00+00:00" },
  { ...snapshot, token: "synthetic-private" },
])(
  "rejects successful-looking mismatched write result as uncertain without retry: %#",
  async (invalid) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: invalid }));
    await expect(
      createAdministrationWritesApi(origin, transport).create(actor, "csrf", input),
    ).rejects.toMatchObject({ kind: "protocol", uncertain: true });
    expect(transport).toHaveBeenCalledTimes(1);
  },
);

it("validates invitation server-generated start and user but not invented account/contact projection", () => {
  expect(
    administrationWriteResponse(
      { data: { ...snapshot, user_id: 22, starts_at: "2026-10-09T23:00:00+00:00" } },
      actor,
      invitation,
    ),
  ).not.toBeNull();
  expect(
    administrationWriteResponse(
      { data: { ...snapshot, user: { email: invitation.email } } },
      actor,
      invitation,
    ),
  ).toBeNull();
  expect(
    administrationWriteResponse({ data: { ...snapshot, user_id: 0 } }, actor, invitation),
  ).toBeNull();
});

it.each([400, 401, 403, 409, 419, 422, 429, 500, 503])(
  "maps safe status %s; 5xx outcome remains uncertain",
  async (status) => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json({ error: { code: "access_denied", message: "Acceso denegado." } }, status),
      );
    await expect(
      createAdministrationWritesApi(origin, transport).invite(actor, "csrf", invitation),
    ).rejects.toMatchObject({ kind: "api", status, uncertain: status >= 500 });
    expect(transport).toHaveBeenCalledTimes(1);
  },
);

it("does not leak server/transport errors and distinguishes pre-abort from dispatched uncertainty", async () => {
  const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("synthetic-private-secret"));
  const api = createAdministrationWritesApi(origin, transport);
  const aborted = AbortSignal.abort("synthetic-private-secret");
  await expect(api.create(actor, "csrf", input, aborted)).rejects.toMatchObject({
    kind: "unavailable",
    uncertain: false,
  });
  expect(transport).not.toHaveBeenCalled();
  const error = await api.create(actor, "csrf", input).catch((failure) => failure);
  expect(error).toMatchObject({ kind: "unavailable", uncertain: true });
  expect(JSON.stringify(error)).not.toContain("synthetic-private-secret");
  expect(error.message).not.toContain("synthetic-private-secret");
  expect(transport).toHaveBeenCalledTimes(1);
});

it("captures command payload before dispatch so late caller mutation cannot validate another intent", async () => {
  const mutable = { ...input };
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
    mutable.user_id = 99;
    return json({ data: snapshot });
  });
  await expect(
    createAdministrationWritesApi(origin, transport).create(actor, "csrf", mutable),
  ).resolves.toEqual(snapshot);
});

it("captures actor scope before dispatch and rejects a later crossed-operator response", async () => {
  const mutableActor = { ...actor, scope: { ...actor.scope } };
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
    mutableActor.scope.operator_id = "operator-b";
    return json({ data: { ...snapshot, operator_id: "operator-b" } });
  });
  await expect(
    createAdministrationWritesApi(origin, transport).create(mutableActor, "csrf", input),
  ).rejects.toMatchObject({ kind: "protocol", uncertain: true });
});

it.each([
  () =>
    new Response(JSON.stringify({ private: "synthetic-private-body" }), {
      status: 200,
      headers: { "Content-Type": "text/html" },
    }),
  () => json({ error: { code: "unknown", message: "synthetic-private-body" } }, 409),
  () =>
    json(
      { error: { code: "access_denied", message: "denied", stack: "synthetic-private-body" } },
      403,
    ),
  () => json({ data: snapshot }, 201),
])(
  "treats malformed/noncontract responses as uncertain without leaking body or retry: %#",
  async (response) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(response());
    const failure = await createAdministrationWritesApi(origin, transport)
      .create(actor, "csrf", input)
      .catch((error) => error);
    expect(failure).toMatchObject({ kind: "protocol", uncertain: true });
    expect(failure.message).not.toContain("synthetic-private-body");
    expect(JSON.stringify(failure)).not.toContain("synthetic-private-body");
    expect(transport).toHaveBeenCalledTimes(1);
  },
);
