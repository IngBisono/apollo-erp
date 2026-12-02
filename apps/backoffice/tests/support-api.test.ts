import { expect, it, vi } from "vitest";
import { AdministrationWriteError } from "../src/api/administration-write-api";
import { createSupportApi } from "../src/api/support-api";
import { supportHistoryResponse, supportIdentityResponse } from "../src/api/support-response";
import { administrator, operationId } from "./administration-editor-fixture";
import {
  emptySupportPage,
  supportChange,
  supportIdentity,
  supportInvitation,
  supportRow,
  supportSnapshot,
} from "./support-fixture";

const origin = "http://127.0.0.1:4173";
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

it("uses all six generated support operations with same-origin credentials and CSRF on writes", async () => {
  const revised = {
    ...supportChange,
    operation_id: "52345678-1234-1234-1234-123456789abc",
    expected_revision: 1,
    active: false,
  };
  const transport = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(json({ data: supportIdentity }))
    .mockResolvedValueOnce(json({ ...emptySupportPage, data: [supportRow] }))
    .mockResolvedValueOnce(json(emptySupportPage))
    .mockResolvedValueOnce(json({ data: supportSnapshot }))
    .mockResolvedValueOnce(json({ data: { ...supportSnapshot, active: false, revision: 2 } }))
    .mockResolvedValueOnce(json({ data: supportSnapshot }));
  const api = createSupportApi(origin, transport);
  expect(await api.identity()).toEqual(supportIdentity);
  expect((await api.directory(administrator, 1)).data).toHaveLength(1);
  expect(await api.history(administrator, operationId, 1)).toEqual(emptySupportPage);
  expect(
    await api.create(administrator, "synthetic-csrf", {
      ...supportChange,
      additional_package: null,
    }),
  ).toEqual(supportSnapshot);
  expect((await api.revise(administrator, "synthetic-csrf", operationId, revised)).revision).toBe(
    2,
  );
  expect(await api.invite(administrator, "synthetic-csrf", supportInvitation)).toEqual(
    supportSnapshot,
  );
  const requests = transport.mock.calls.map(([request]) => request as Request);
  expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
    "GET /api/apollo/v1/identity/support",
    "GET /api/apollo/v1/identity/support/memberships",
    `GET /api/apollo/v1/identity/support/memberships/${operationId}/history`,
    "POST /api/apollo/v1/identity/support/memberships",
    `PATCH /api/apollo/v1/identity/support/memberships/${operationId}`,
    "POST /api/apollo/v1/identity/support/users/invite",
  ]);
  for (const request of requests) {
    expect(request.credentials).toBe("same-origin");
    expect(request.redirect).toBe("error");
    expect(request.cache).toBe("no-store");
  }
  for (const request of requests.slice(3))
    expect(request.headers.get("X-CSRF-TOKEN")).toBe("synthetic-csrf");
  expect(await requests[3].json()).toEqual(supportChange);
});

it.each([
  { capabilities: ["finance.view"] },
  { capabilities: ["technical.diagnostics.view", "audit.view"] },
  { capabilities: [] },
  { capabilities: ["technical.diagnostics.view", "technical.diagnostics.view"] },
  { support_ticket: "SYNTHETIC\n" },
  { ends_at: null },
  { ends_at: "2026-02-30T00:00:00+00:00" },
  { profile: "administrator" },
  { additional_package: "reservation-payments:v1" },
  { scope: { operator_id: "operator-b", branch_id: null, assigned_user_id: null } },
  { scope: { operator_id: "operator-a", branch_id: null, assigned_user_id: 2 } },
  { secret: "never-display" },
])("rejects a malformed or overprivileged technical context %#", async (override) => {
  const valid = { data: supportIdentity };
  expect(supportIdentityResponse(valid)).toEqual(supportIdentity);
  const invalid = {
    data: { ...supportIdentity, memberships: [{ ...supportIdentity.memberships[0], ...override }] },
  };
  const transport = vi.fn<typeof fetch>().mockResolvedValue(json(invalid));
  await expect(createSupportApi(origin, transport).identity()).rejects.toMatchObject({
    kind: "protocol",
  });
});

it.each([
  { support_ticket: "" },
  { ends_at: null },
  { reason: "" },
  { user_id: 0 },
  { expected_revision: 1 },
  { additional_package: "reservation-payments:v1" },
  { operator_id: "operator-b" },
  { profile: "finance" },
])("refuses an invalid grant before transport %#", (override) => {
  const transport = vi.fn<typeof fetch>();
  const api = createSupportApi(origin, transport);
  expect(() =>
    api.create(administrator, "synthetic", {
      ...supportChange,
      ...override,
    } as typeof supportChange),
  ).toThrow(AdministrationWriteError);
  expect(transport).not.toHaveBeenCalled();
});

it("rejects cross-branch or cross-operator directories and incoherent histories", async () => {
  const event = {
    operation_id: operationId,
    actor_user_id: 1,
    actor_membership_id: administrator.id,
    reason: "Synthetic approval",
    before: null,
    after: supportSnapshot,
    occurred_at: "2026-10-27T12:00:00+00:00",
  };
  const history = { ...emptySupportPage, data: [event] };
  expect(supportHistoryResponse(history, administrator, operationId, 1)).toEqual(history);
  expect(
    supportHistoryResponse(
      { ...history, data: [{ ...event, after: { ...supportSnapshot, revision: 2 } }] },
      administrator,
      operationId,
      1,
    ),
  ).toBeNull();
  expect(
    supportHistoryResponse({ ...history, data: [event, event] }, administrator, operationId, 1),
  ).toBeNull();
  for (const actor of [
    administrator,
    { ...administrator, scope: { ...administrator.scope, branch_id: "branch-a" } },
  ]) {
    const row = actor.scope.branch_id ? supportRow : { ...supportRow, operator_id: "operator-b" };
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ ...emptySupportPage, data: [row] }));
    await expect(createSupportApi(origin, transport).directory(actor, 1)).rejects.toMatchObject({
      kind: "protocol",
    });
  }
});

it.each(["support_ticket", "user_id", "ends_at", "active", "revision"] as const)(
  "treats a mismatched committed %s as uncertain",
  async (key) => {
    const invalid = {
      ...supportSnapshot,
      [key]:
        key === "active"
          ? false
          : key === "user_id" || key === "revision"
            ? 100
            : key === "ends_at"
              ? "2099-11-27T13:00:00+00:00"
              : "ALTERED",
    };
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: invalid }));
    await expect(
      createSupportApi(origin, transport).create(administrator, "synthetic", supportChange),
    ).rejects.toMatchObject({ kind: "protocol", uncertain: true });
    expect(transport).toHaveBeenCalledTimes(1);
  },
);

it("does not retry writes after transport failure, preserves cancellation and hides server detail", async () => {
  const transport = vi
    .fn<typeof fetch>()
    .mockRejectedValue(new Error("sensitive transport detail"));
  const api = createSupportApi(origin, transport);
  await expect(api.invite(administrator, "synthetic", supportInvitation)).rejects.toMatchObject({
    kind: "unavailable",
    uncertain: true,
  });
  expect(transport).toHaveBeenCalledTimes(1);
  const control = new AbortController();
  control.abort();
  await expect(
    api.create(administrator, "synthetic", supportChange, control.signal),
  ).rejects.toMatchObject({ uncertain: false });
  expect(transport).toHaveBeenCalledTimes(1);
});
