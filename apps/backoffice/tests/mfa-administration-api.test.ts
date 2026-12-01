import { afterEach, expect, it, vi } from "vitest";
import { IdentityApiError } from "../src/api/identity-api";
import type { Membership } from "../src/api/identity-response";
import {
  createMfaAdministrationApi,
  MfaAdministrationError,
} from "../src/api/mfa-administration-api";
import type { MfaRecoveryAuthorizationInput } from "../src/api/mfa-administration-response";

const origin = "http://127.0.0.1:4567";
const actor: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "administrator",
  label: "Administración sintética",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["identity.members.manage"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
const input: MfaRecoveryAuthorizationInput = {
  operation_id: "22345678-1234-1234-1234-123456789abc",
  user_id: 2,
  expected_revision: 3,
  reason: "Verificación personal sintética\nConstancia presencial.",
  evidence_reference: "synthetic-reference",
};
const state = { user_id: 2, revision: 3, pending: true };
const authorization = {
  user_id: 2,
  revision: 4,
  expires_at: "2026-10-16T12:34:56.123456Z",
  authorization_token: "a".repeat(64),
  replayed: false,
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => vi.restoreAllMocks());

it("uses exact generated GET/POST routes, same-origin cookies and CSRF without retry or token in URLs", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: state }))
    .mockResolvedValueOnce(json({ data: authorization }));
  const api = createMfaAdministrationApi(origin, transport);
  await expect(api.status(actor, 2)).resolves.toEqual(state);
  await expect(
    api.authorize(actor, "synthetic-csrf", Object.freeze({ ...input })),
  ).resolves.toEqual(authorization);
  expect(transport).toHaveBeenCalledTimes(2);
  for (const [index, [raw]] of transport.mock.calls.entries()) {
    expect(raw).toBeInstanceOf(Request);
    const request = raw as Request;
    expect(request.method).toBe(index === 0 ? "GET" : "POST");
    expect(request.url).toBe(
      `${origin}/api/apollo/v1/identity/${index === 0 ? "users/2/mfa-recovery" : "mfa-recovery/authorizations"}`,
    );
    expect(request.headers.get("X-Apollo-Membership")).toBe(actor.id);
    expect(request.headers.get("X-CSRF-TOKEN")).toBe(index === 0 ? null : "synthetic-csrf");
    expect(request.headers.get("Accept")).toBe("application/json");
    expect(request.credentials).toBe("same-origin");
    expect(request.redirect).toBe("error");
    expect(request.cache).toBe("no-store");
    expect(request.signal).toBeInstanceOf(AbortSignal);
    expect(request.url).not.toContain(authorization.authorization_token);
    if (index === 0) expect(request.body).toBeNull();
    else {
      expect(request.headers.get("Content-Type")).toBe("application/json");
      expect(await request.clone().json()).toEqual(input);
    }
  }
});

it.each([
  null,
  { ...actor, capabilities: [] },
  { ...actor, capabilities: ["identity.members.manage", "identity.mfa.recover"] },
  { ...actor, capabilities: ["identity.members.manage", "identity.members.manage"] },
  { ...actor, profile: "finance" },
  { ...actor, profile: "reservations" },
  { ...actor, profile: "operations" },
  { ...actor, profile: "sales" },
  { ...actor, scope: { ...actor.scope, branch_id: "branch-a" } },
  { ...actor, scope: { ...actor.scope, assigned_user_id: 9 } },
  { ...actor, id: "invalid" },
  { ...actor, operator_id: "foreign" },
  { ...actor, package_version: 2 },
])(
  "denies malformed authority, all other roles and branch administrators before dispatch: %#",
  (invalid) => {
    const transport = vi.fn<typeof fetch>();
    const api = createMfaAdministrationApi(origin, transport);
    expect(() => api.status(invalid as Membership, 2)).toThrow(IdentityApiError);
    expect(() => api.authorize(invalid as Membership, "csrf", input)).toThrow(
      MfaAdministrationError,
    );
    expect(transport).not.toHaveBeenCalled();
  },
);

it.each([0, -1, 1.5, NaN, Infinity, 2147483648, "2", true, null])(
  "refuses noncanonical user IDs for GET before transport: %#",
  (id) => {
    const transport = vi.fn<typeof fetch>();
    expect(() => createMfaAdministrationApi(origin, transport).status(actor, id as number)).toThrow(
      IdentityApiError,
    );
    expect(transport).not.toHaveBeenCalled();
  },
);

it.each([
  null,
  { ...input, operation_id: "invalid" },
  { ...input, operation_id: `${input.operation_id}\n` },
  { ...input, user_id: 0 },
  { ...input, user_id: "2" },
  { ...input, user_id: true },
  { ...input, user_id: 2147483648 },
  { ...input, expected_revision: -1 },
  { ...input, expected_revision: 1.5 },
  { ...input, expected_revision: "3" },
  { ...input, expected_revision: false },
  { ...input, expected_revision: 2147483647 },
  { ...input, reason: " \n " },
  { ...input, reason: "nul\0reason" },
  { ...input, reason: "🙂".repeat(501) },
  { ...input, evidence_reference: " " },
  { ...input, evidence_reference: "é".repeat(101) },
  { ...input, evidence_reference: "reference\nline" },
  { ...input, evidence_reference: "reference\tline" },
  { ...input, evidence_reference: "reference\x7f" },
  { ...input, operator_id: "operator-b" },
  { ...input, actor_user_id: 99 },
  { ...input, authorization_token: "secret" },
  { ...input, expires_at: authorization.expires_at },
  { ...input, profile: "administrator" },
  { ...input, evidence_reference: undefined },
])("rejects invalid/privilege-shaped exact POST intent before dispatch: %#", (invalid) => {
  const transport = vi.fn<typeof fetch>();
  expect(() =>
    createMfaAdministrationApi(origin, transport).authorize(
      actor,
      "csrf",
      invalid as MfaRecoveryAuthorizationInput,
    ),
  ).toThrow(MfaAdministrationError);
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  "",
  " ",
  "bad\r\nheader",
  "bad\0header",
  "bad\theader",
  "csrf\n",
  "csrf\r",
  "csrf\u2028",
  "x".repeat(513),
])("refuses invalid CSRF before dispatch: %#", (csrf) => {
  const transport = vi.fn<typeof fetch>();
  expect(() => createMfaAdministrationApi(origin, transport).authorize(actor, csrf, input)).toThrow(
    MfaAdministrationError,
  );
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  { ...input, reason: " Verificación personal" },
  { ...input, reason: "Verificación personal " },
  { ...input, reason: "\nVerificación personal" },
  { ...input, reason: "Verificación personal\n" },
  { ...input, evidence_reference: " SYNTHETIC-001" },
  { ...input, evidence_reference: "SYNTHETIC-001 " },
])(
  "rejects surrounding whitespace without silently changing the authorized intent: %#",
  async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: authorization }));
    const operation = Promise.resolve().then(() =>
      createMfaAdministrationApi(origin, transport).authorize(actor, "csrf", body),
    );
    await expect(operation).rejects.toMatchObject({ kind: "input", uncertain: false });
    expect(transport).not.toHaveBeenCalled();
  },
);

it.each(Object.keys(input))("requires every authorization intent field: %s", (key) => {
  const invalid: Record<string, unknown> = { ...input };
  delete invalid[key];
  const transport = vi.fn<typeof fetch>();
  expect(() =>
    createMfaAdministrationApi(origin, transport).authorize(
      actor,
      "csrf",
      invalid as MfaRecoveryAuthorizationInput,
    ),
  ).toThrow(MfaAdministrationError);
  expect(transport).not.toHaveBeenCalled();
});

it("leaves the maximal input revision to the server but rejects an out-of-contract success", async () => {
  const body = { ...input, expected_revision: 2147483646 };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      json({ error: { code: "validation_failed", message: "Datos inválidos." } }, 422),
    )
    .mockResolvedValueOnce(json({ data: { ...authorization, revision: 2147483647 } }));
  const api = createMfaAdministrationApi(origin, transport);
  await expect(api.authorize(actor, "csrf", body)).rejects.toMatchObject({
    kind: "api",
    status: 422,
    uncertain: false,
  });
  expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual(body);
  await expect(api.authorize(actor, "csrf", body)).rejects.toMatchObject({
    kind: "protocol",
    uncertain: true,
  });
  expect(transport).toHaveBeenCalledTimes(2);
});

it("accepts the last valid authorization revision while reserving the enrollment epoch", async () => {
  const body = { ...input, expected_revision: 2147483645 };
  const receipt = { ...authorization, revision: 2147483646 };
  const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: receipt }));
  await expect(
    createMfaAdministrationApi(origin, transport).authorize(actor, "csrf", body),
  ).resolves.toEqual(receipt);
  expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual(body);
  expect(transport).toHaveBeenCalledTimes(1);
});

it("preserves byte-boundary multiline intent and numeric bounds without normalization", async () => {
  const body = {
    ...input,
    user_id: 2147483647,
    expected_revision: 0,
    reason: `${"é".repeat(999)}\nx`,
    evidence_reference: "é".repeat(100),
  };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(json({ data: { ...authorization, user_id: body.user_id, revision: 1 } }));
  await createMfaAdministrationApi(origin, transport).authorize(actor, "csrf", body);
  expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual(body);
});

it.each([
  null,
  {},
  { data: null },
  { data: state, extra: true },
  { data: { ...state, authorization_token: "private" } },
  { data: { ...state, user_id: 3 } },
  { data: { ...state, revision: -1 } },
  { data: { ...state, revision: 2147483648 } },
  { data: { ...state, revision: "3" } },
  { data: { ...state, pending: 1 } },
])(
  "rejects nonminimal or wrong-target status without exposing server content: %#",
  async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    await expect(
      createMfaAdministrationApi(origin, transport).status(actor, 2),
    ).rejects.toMatchObject({ kind: "protocol" });
    expect(transport).toHaveBeenCalledTimes(1);
  },
);

it("accepts zero/maximal state revisions and expired historical replay receipts", async () => {
  const replay = {
    ...authorization,
    authorization_token: null,
    replayed: true,
    expires_at: "2000-02-29T12:34:56.000000Z",
  };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: { ...state, revision: 0, pending: false } }))
    .mockResolvedValueOnce(json({ data: { ...state, revision: 2147483647 } }))
    .mockResolvedValueOnce(json({ data: replay }));
  const api = createMfaAdministrationApi(origin, transport);
  expect((await api.status(actor, 2)).revision).toBe(0);
  expect((await api.status(actor, 2)).revision).toBe(2147483647);
  await expect(api.authorize(actor, "csrf", input)).resolves.toEqual(replay);
});

it.each([
  null,
  {},
  { data: null },
  { data: authorization, extra: true },
  { data: { ...authorization, user_id: 3 } },
  { data: { ...authorization, revision: 3 } },
  { data: { ...authorization, revision: 5 } },
  { data: { ...authorization, revision: "4" } },
  { data: { ...authorization, authorization_token: null } },
  { data: { ...authorization, replayed: true } },
  { data: { ...authorization, replayed: "false" } },
  { data: { ...authorization, authorization_token: "A".repeat(64) } },
  { data: { ...authorization, authorization_token: "a".repeat(63) } },
  { data: { ...authorization, authorization_token: `${"a".repeat(64)}\n` } },
  { data: { ...authorization, expires_at: "2026-02-30T12:34:56.000000Z" } },
  { data: { ...authorization, expires_at: "2026-10-16T24:00:00.000000Z" } },
  { data: { ...authorization, expires_at: "2026-10-16T12:34:56.000Z" } },
  { data: { ...authorization, expires_at: "2026-10-16T12:34:56.123456+00:00" } },
  { data: { ...authorization, pending: true } },
  { data: { ...authorization, provider: "private-sentinel" } },
])(
  "treats incoherent or noncontract authorization as uncertain after one request: %#",
  async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    const failure = await createMfaAdministrationApi(origin, transport)
      .authorize(actor, "csrf", input)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(MfaAdministrationError);
    expect(failure).toMatchObject({ kind: "protocol", uncertain: true });
    expect(String(failure)).not.toContain("private-sentinel");
    expect(JSON.stringify(failure)).not.toContain(authorization.authorization_token);
    expect(transport).toHaveBeenCalledTimes(1);
  },
);

it.each([
  [401, "unauthenticated", false],
  [403, "access_denied", false],
  [403, "origin_denied", true],
  [408, "service_unavailable", true],
  [409, "conflict", false],
  [409, "identity_conflict", true],
  [419, "csrf_mismatch", false],
  [422, "validation_failed", false],
  [429, "too_many_attempts", false],
  [500, "server_error", true],
  [503, "service_unavailable", true],
] as const)("maps HTTP %s with code %s and uncertainty %s", async (status, code, uncertain) => {
  const transport = vi
    .fn<typeof fetch>()
    .mockImplementation(async () =>
      json({ error: { code, message: "private-provider-sentinel" } }, status),
    );
  const api = createMfaAdministrationApi(origin, transport);
  await expect(api.status(actor, 2)).rejects.toMatchObject({
    kind: "api",
    status,
    code,
  });
  const failure = await api.authorize(actor, "csrf", input).catch((error: unknown) => error);
  expect(failure).toMatchObject({
    kind: "api",
    status,
    uncertain,
    code,
  });
  expect(String(failure)).not.toContain("private-provider-sentinel");
  expect(JSON.stringify(failure)).not.toContain("private-provider-sentinel");
  expect(transport).toHaveBeenCalledTimes(2);
});

it.each([
  () => new Response("private-sentinel", { headers: { "Content-Type": "application/json" } }),
  () => new Response("private-sentinel", { headers: { "Content-Type": "text/html" } }),
  () => json({ data: authorization }, 201),
  () => new Response(null, { status: 401 }),
  () => new Response(null, { status: 419 }),
  () => new Response(null, { status: 422 }),
  () => json({ error: { code: "access_denied", message: "private-sentinel" } }, 302),
  () => json({ error: { code: "unknown", message: "private-sentinel" } }, 409),
  () =>
    json(
      { error: { code: "access_denied", message: "private-sentinel", token: "private-sentinel" } },
      403,
    ),
])(
  "never retries or exposes malformed JSON, status, envelope or content type: %#",
  async (response) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(response());
    const failure = await createMfaAdministrationApi(origin, transport)
      .authorize(actor, "csrf", input)
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ uncertain: true });
    expect(String(failure)).not.toContain("private-sentinel");
    expect(JSON.stringify(failure)).not.toContain("private-sentinel");
    expect(transport).toHaveBeenCalledTimes(1);
  },
);

it("separates pre-abort from lost response and late abort without automatic repetition", async () => {
  const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("private-sentinel"));
  const api = createMfaAdministrationApi(origin, transport);
  const pre = AbortSignal.abort("private-sentinel");
  await expect(api.status(actor, 2, pre)).rejects.toMatchObject({ kind: "unavailable" });
  await expect(api.authorize(actor, "csrf", input, pre)).rejects.toMatchObject({
    kind: "unavailable",
    uncertain: false,
  });
  expect(transport).not.toHaveBeenCalled();
  const failure = await api.authorize(actor, "csrf", input).catch((error: unknown) => error);
  expect(failure).toMatchObject({ kind: "unavailable", uncertain: true });
  expect(String(failure)).not.toContain("private-sentinel");
  const controller = new AbortController();
  transport.mockImplementation(async (raw) => {
    const request = raw as Request;
    controller.abort("private-sentinel");
    request.signal.throwIfAborted();
    return json({ data: authorization });
  });
  await expect(api.authorize(actor, "csrf", input, controller.signal)).rejects.toMatchObject({
    uncertain: true,
  });
  expect(transport).toHaveBeenCalledTimes(2);
});

it.each([
  () => new Response(null, { status: 413 }),
  () => new Response("Payload Too Large", { status: 413 }),
  () =>
    new Response(
      new ReadableStream({
        start(stream) {
          stream.error(new Error("synthetic truncated response"));
        },
      }),
      { status: 413 },
    ),
  () =>
    new Response("invalid JSON", {
      status: 413,
      headers: { "Content-Type": "application/json" },
    }),
])("treats a 413 as a definitive rejection without a domain envelope: %#", async (response) => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(response());
  await expect(
    createMfaAdministrationApi(origin, transport).authorize(actor, "csrf", input),
  ).rejects.toMatchObject({ status: 413, uncertain: false });
  expect(transport).toHaveBeenCalledTimes(1);
});

it("uses the 15-second bounded signal and leaves dispatched timeout uncertain", async () => {
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
  const transport = vi.fn<typeof fetch>().mockImplementation(
    async (raw) =>
      new Promise<Response>((_resolve, reject) => {
        (raw as Request).signal.addEventListener(
          "abort",
          () => reject(new Error("private-sentinel")),
          { once: true },
        );
      }),
  );
  const result = createMfaAdministrationApi(origin, transport)
    .authorize(actor, "csrf", input)
    .catch((error: unknown) => error);
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  expect(timeout).toHaveBeenCalledWith(15000);
  controller.abort();
  expect(await result).toMatchObject({ kind: "unavailable", uncertain: true });
  expect(transport).toHaveBeenCalledTimes(1);
});

it("captures actor and intent before dispatch so caller mutation cannot change headers, body or validation", async () => {
  const changingActor = {
    ...actor,
    capabilities: [...actor.capabilities],
    scope: { ...actor.scope },
  };
  const changingInput = { ...input };
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
    changingActor.id = "32345678-1234-1234-1234-123456789abc";
    changingActor.scope.branch_id = "branch-a";
    changingActor.capabilities.length = 0;
    changingInput.user_id = 99;
    changingInput.expected_revision = 99;
    changingInput.reason = "changed";
    return json({ data: authorization });
  });
  await expect(
    createMfaAdministrationApi(origin, transport).authorize(changingActor, "csrf", changingInput),
  ).resolves.toEqual(authorization);
  const request = transport.mock.calls[0][0] as Request;
  expect(request.headers.get("X-Apollo-Membership")).toBe(actor.id);
  expect(await request.clone().json()).toEqual(input);
});

it("rejects a response matching mutated intent, and keeps the GET context snapshot", async () => {
  const changing = { ...input };
  const transport = vi.fn<typeof fetch>().mockImplementation(async () => {
    changing.user_id = 99;
    return json({ data: { ...authorization, user_id: 99 } });
  });
  await expect(
    createMfaAdministrationApi(origin, transport).authorize(actor, "csrf", changing),
  ).rejects.toMatchObject({ kind: "protocol", uncertain: true });
  const changingActor = {
    ...actor,
    capabilities: [...actor.capabilities],
    scope: { ...actor.scope },
  };
  transport.mockImplementation(async () => {
    changingActor.capabilities.length = 0;
    return json({ data: state });
  });
  await expect(
    createMfaAdministrationApi(origin, transport).status(changingActor, 2),
  ).resolves.toEqual(state);
});
