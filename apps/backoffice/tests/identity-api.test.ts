import { expect, it, vi } from "vitest";
import { createIdentityApi, IdentityApiError } from "../src/api/identity-api";
import type { Identity, Membership } from "../src/api/identity-response";

const membership: Membership = {
  id: "12345678-1234-1234-1234-123456789abc",
  profile: "reservations",
  label: "Reservaciones",
  package_version: 1,
  revision: 1,
  additional_package: null,
  capabilities: ["reservations.view"],
  scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: null },
};
const identity: Identity = {
  user_id: 1,
  operator_id: "operator-a",
  memberships: [membership],
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const origin = "http://127.0.0.1:4173";

it.each(["administrator", "reservations", "operations", "sales", "finance"] as const)(
  "rejects unknown and crossed capabilities on %s",
  async (profile) => {
    for (const capability of [
      "unpublished.view",
      profile === "finance" ? "sales.view" : "finance.view",
    ]) {
      if (profile === "administrator" && capability === "finance.view") continue;
      const invalid = {
        ...membership,
        profile,
        capabilities: [capability],
        scope: { ...membership.scope, assigned_user_id: profile === "sales" ? 1 : null },
      };
      const transport = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json({ data: { ...identity, memberships: [invalid] } }))
        .mockResolvedValueOnce(json({ data: invalid }));
      const api = createIdentityApi(origin, transport);
      await expect(api.identity()).rejects.toMatchObject({ kind: "protocol" });
      await expect(api.context(identity, membership.id)).rejects.toMatchObject({
        kind: "protocol",
      });
    }
  },
);

it.each(["administrator", "operations", "sales", "finance"] as const)(
  "rejects the reservations-only package on %s",
  async (profile) => {
    const invalid = {
      ...membership,
      profile,
      additional_package: "reservation-payments:v1",
      scope: { ...membership.scope, assigned_user_id: profile === "sales" ? 1 : null },
    };
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ data: { ...identity, memberships: [invalid] } }))
      .mockResolvedValueOnce(json({ data: invalid }));
    const api = createIdentityApi(origin, transport);
    await expect(api.identity()).rejects.toMatchObject({ kind: "protocol" });
    await expect(api.context(identity, membership.id)).rejects.toMatchObject({ kind: "protocol" });
  },
);

it.each([
  { ...membership, profile: "sales", scope: membership.scope },
  ...(["administrator", "reservations", "operations", "finance"] as const).map((profile) => ({
    ...membership,
    profile,
    scope: { ...membership.scope, assigned_user_id: 1 },
  })),
])("rejects a profile with noncanonical user assignment: %#", async (invalid) => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: { ...identity, memberships: [invalid] } }))
    .mockResolvedValueOnce(json({ data: invalid }));
  const api = createIdentityApi(origin, transport);
  await expect(api.identity()).rejects.toMatchObject({ kind: "protocol" });
  await expect(api.context(identity, membership.id)).rejects.toMatchObject({ kind: "protocol" });
});

it.each([
  {
    ...membership,
    additional_package: "reservation-payments:v1" as const,
    capabilities: [...membership.capabilities, "reservations.collect_payment"],
  },
  {
    ...membership,
    profile: "sales" as const,
    capabilities: ["sales.view"],
    scope: { ...membership.scope, assigned_user_id: 1 },
  },
  {
    ...membership,
    profile: "administrator" as const,
    capabilities: ["administration.view", "reservations.collect_payment"],
  },
])("accepts canonical package/profile and assigned-user relationships: %#", async (valid) => {
  const expected = { ...identity, memberships: [valid] };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: expected }))
    .mockResolvedValueOnce(json({ data: valid }));
  const api = createIdentityApi(origin, transport);
  expect(await api.identity()).toEqual(expected);
  expect(await api.context(expected, valid.id)).toEqual(valid);
});

it.each([
  { ...membership, additional_package: "reservation-payments:v1" },
  ...(["reservations", "operations", "sales", "finance"] as const).map((profile) => ({
    ...membership,
    profile,
    capabilities: ["reservations.collect_payment"],
    scope: { ...membership.scope, assigned_user_id: profile === "sales" ? 1 : null },
  })),
])("rejects mismatched reservation payment capabilities: %#", async (invalid) => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: { ...identity, memberships: [invalid] } }))
    .mockResolvedValueOnce(json({ data: invalid }));
  const api = createIdentityApi(origin, transport);
  await expect(api.identity()).rejects.toMatchObject({ kind: "protocol" });
  await expect(api.context(identity, membership.id)).rejects.toMatchObject({ kind: "protocol" });
});

it("rejects a matching area envelope without its selected membership view capability", async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(
    json({
      data: {
        area: "finance",
        membership_id: membership.id,
        scope: membership.scope,
      },
    }),
  );
  await expect(
    createIdentityApi(origin, transport).area(membership, "finance"),
  ).rejects.toMatchObject({ kind: "protocol" });
});

it("rejects a crossed profile capability even when passed directly to the area adapter", async () => {
  const invalid = { ...membership, capabilities: ["finance.view"] };
  const transport = vi.fn<typeof fetch>().mockResolvedValue(
    json({
      data: {
        area: "finance",
        membership_id: invalid.id,
        scope: invalid.scope,
      },
    }),
  );
  await expect(createIdentityApi(origin, transport).area(invalid, "finance")).rejects.toMatchObject(
    { kind: "protocol" },
  );
});

it("reads one scoped context and revalidates each area using a header, never storage or query credentials", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: identity }))
    .mockResolvedValueOnce(json({ data: { ...membership, revision: 2 } }))
    .mockResolvedValueOnce(
      json({
        data: { area: "reservations", membership_id: membership.id, scope: membership.scope },
      }),
    );
  const api = createIdentityApi(origin, transport);
  expect(await api.identity()).toEqual(identity);
  const selected = await api.context(identity, membership.id);
  expect(selected.revision).toBe(2);
  expect((await api.area(selected, "reservations")).area).toBe("reservations");
  for (const [index, [input]] of transport.mock.calls.entries()) {
    const request = input as Request;
    expect(request.method).toBe("GET");
    expect(request.cache).toBe("no-store");
    expect(request.credentials).toBe("same-origin");
    expect(request.redirect).toBe("error");
    expect(new URL(request.url).search).toBe("");
    expect(request.headers.get("X-Apollo-Membership")).toBe(index ? membership.id : null);
  }
});

it.each([
  { ...identity, user_id: 0 },
  { ...identity, operator_id: "OPERATOR" },
  { ...identity, operator_id: "operator-a\n" },
  { ...identity, memberships: [membership, membership] },
  { ...identity, private: "synthetic-private" },
  ...[
    { profile: "toString" },
    { id: "not-uuid" },
    { id: `${membership.id}\n` },
    { revision: 0 },
    { package_version: 2 },
    { additional_package: "arbitrary" },
    { capabilities: ["reservations.view", "reservations.view"] },
    { capabilities: [1] },
    { scope: { ...membership.scope, operator_id: "operator-b" } },
    { scope: { ...membership.scope, assigned_user_id: 2 } },
    { scope: { ...membership.scope, branch_id: "bad/branch" } },
    { scope: { ...membership.scope, private: "synthetic-private" } },
  ].map((change) => ({ ...identity, memberships: [{ ...membership, ...change }] })),
])("rejects malformed or crossed identity projections: %#", async (value) => {
  const api = createIdentityApi(
    origin,
    vi.fn<typeof fetch>().mockResolvedValue(json({ data: value })),
  );
  await expect(api.identity()).rejects.toMatchObject({ kind: "protocol" });
});

it.each([
  { id: "22345678-1234-1234-1234-123456789abc" },
  { scope: { ...membership.scope, operator_id: "operator-b" } },
  { scope: { ...membership.scope, assigned_user_id: 2 } },
  { private: "synthetic-private" },
])("rejects a context for another membership, operator or assigned user: %#", async (change) => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValue(json({ data: { ...membership, ...change } }));
  await expect(
    createIdentityApi(origin, transport).context(identity, membership.id),
  ).rejects.toMatchObject({ kind: "protocol" });
});

it.each([
  { area: "finance" },
  { membership_id: "22345678-1234-1234-1234-123456789abc" },
  { scope: { ...membership.scope, operator_id: "operator-b" } },
  { scope: { ...membership.scope, branch_id: "branch-a" } },
  { scope: { ...membership.scope, assigned_user_id: 1 } },
  { private: "synthetic-private" },
])("rejects stale or crossed area projections: %#", async (change) => {
  const transport = vi.fn<typeof fetch>().mockResolvedValue(
    json({
      data: {
        area: "reservations",
        membership_id: membership.id,
        scope: membership.scope,
        ...change,
      },
    }),
  );
  await expect(
    createIdentityApi(origin, transport).area(membership, "reservations"),
  ).rejects.toMatchObject({ kind: "protocol" });
});

it("allows an empty list and freshly changed branch without inventing permissions", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: { ...identity, memberships: [] } }))
    .mockResolvedValueOnce(
      json({
        data: {
          ...membership,
          capabilities: [],
          scope: { ...membership.scope, branch_id: "branch-a" },
        },
      }),
    );
  const api = createIdentityApi(origin, transport);
  expect((await api.identity()).memberships).toEqual([]);
  expect((await api.context(identity, membership.id)).scope.branch_id).toBe("branch-a");
});

it("fails closed for denial, protocol and unavailable reads with no private diagnostics or retry", async () => {
  for (const response of [
    json({ error: { code: "access_denied", message: "synthetic-private" } }, 403),
    json({ error: { code: "unknown", message: "synthetic-private" } }, 403),
    json({ data: identity }, 201),
    json({ data: identity }, 302),
    new Response("synthetic-private", { headers: { "Content-Type": "text/html" } }),
    new Response("synthetic-private", { headers: { "Content-Type": "application/json" } }),
  ]) {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(response);
    const error = await createIdentityApi(origin, transport)
      .identity()
      .catch((value: unknown) => value);
    expect(error).toBeInstanceOf(IdentityApiError);
    expect(String(error)).not.toContain("synthetic-private");
    expect(transport).toHaveBeenCalledTimes(1);
  }
  const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error("synthetic-private"));
  await expect(createIdentityApi(origin, transport).identity()).rejects.toMatchObject({
    kind: "unavailable",
  });
  expect(transport).toHaveBeenCalledTimes(1);
});

it("does not dispatch unlisted/invalid membership or pre-aborted requests", async () => {
  const transport = vi.fn<typeof fetch>();
  const api = createIdentityApi(origin, transport);
  for (const id of ["bad\r\nheader", `${membership.id}\n`, "22345678-1234-1234-1234-123456789abc"])
    expect(() => api.context(identity, id)).toThrow(IdentityApiError);
  const controller = new AbortController();
  controller.abort("synthetic-private");
  await expect(api.identity(controller.signal)).rejects.toMatchObject({ kind: "unavailable" });
  expect(transport).not.toHaveBeenCalled();
});

it("cancels and bounds hanging reads without reflecting abort reasons or retrying", async () => {
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), milliseconds);
    return controller.signal;
  });
  try {
    const transport = vi.fn<typeof fetch>().mockImplementation(
      (input) =>
        new Promise((_resolve, reject) => {
          (input as Request).signal.addEventListener(
            "abort",
            () => reject(new Error("synthetic-private")),
            { once: true },
          );
        }),
    );
    const api = createIdentityApi(origin, transport);
    const pending = expect(api.identity()).rejects.toMatchObject({ kind: "unavailable" });
    await vi.advanceTimersByTimeAsync(15000);
    await pending;
    expect(timeout).toHaveBeenCalledWith(15000);
    const controller = new AbortController();
    const cancelled = api
      .context(identity, membership.id, controller.signal)
      .catch((error: unknown) => error);
    controller.abort("synthetic-private");
    expect(String(await cancelled)).not.toContain("synthetic-private");
    expect(await cancelled).toBeInstanceOf(IdentityApiError);
    expect(transport).toHaveBeenCalledTimes(2);
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }
});
