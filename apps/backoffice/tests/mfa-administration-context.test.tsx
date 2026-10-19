// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import type { AdministrationWritesApi } from "../src/api/administration-write-api";
import type { IdentityApi } from "../src/api/identity-api";
import { MembershipContextAccess } from "../src/features/identity/MembershipContextAccess";
import { administrator, concession } from "./administration-editor-fixture";

afterEach(cleanup);

it("passes the canonical account ID to prevent own-account MFA recovery in the real workspace", async () => {
  const identity: IdentityApi = {
    identity: vi.fn().mockResolvedValue({
      user_id: 1,
      operator_id: "operator-a",
      memberships: [administrator],
    }),
    context: vi.fn().mockResolvedValue(administrator),
    area: vi.fn().mockResolvedValue({
      area: "administration",
      membership_id: administrator.id,
      scope: administrator.scope,
    }),
  };
  const empty = { data: [], page: 1, has_more: false };
  const queries: AdministrationQueriesApi = {
    directory: vi.fn().mockResolvedValue({
      ...empty,
      data: [
        {
          ...concession,
          user_id: 1,
          user: { name: "Own account", email: "self@example.invalid", active: true },
        },
        {
          ...concession,
          id: "42345678-1234-1234-1234-123456789abc",
          user_id: 2,
          user: { name: "Other account", email: "other@example.invalid", active: true },
        },
      ],
    }),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
  const writes: AdministrationWritesApi = {
    invite: vi.fn(),
    create: vi.fn(),
    revise: vi.fn(),
  };
  render(
    <MembershipContextAccess
      api={identity}
      administrationApi={queries}
      administrationWrites={writes}
      csrf="csrf"
    />,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Administración" }));
  await screen.findByRole("button", { name: /^Autorizar recuperación MFA de other@/ });
  expect(screen.queryByRole("button", { name: /^Autorizar recuperación MFA de self@/ })).toBeNull();
  expect(writes.invite).not.toHaveBeenCalled();
  expect(writes.create).not.toHaveBeenCalled();
  expect(writes.revise).not.toHaveBeenCalled();
});
