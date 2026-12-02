// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { AdministrationQueriesApi } from "../src/api/administration-api";
import type { DirectoryPage } from "../src/api/administration-response";
import type { Membership } from "../src/api/identity-response";
import { useAdministrationQueries } from "../src/features/identity/use-administration-queries";

afterEach(cleanup);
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
const empty = { data: [], page: 1, has_more: false };
function stub(): AdministrationQueriesApi {
  return {
    directory: vi.fn().mockResolvedValue(empty),
    history: vi.fn().mockResolvedValue(empty),
    security: vi.fn().mockResolvedValue(empty),
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
it("clears displayed data before each query and prevents stale success/failure from replacing the current result", async () => {
  const api = stub();
  const fail = vi.fn();
  const hook = renderHook(() => useAdministrationQueries(api, actor, fail));
  await waitFor(() => expect(hook.result.current.phase).toBe("ready"));
  const stale = deferred<DirectoryPage>();
  vi.mocked(api.directory).mockReturnValueOnce(stale.promise);
  act(() => {
    void hook.result.current.load({ kind: "directory", page: 2 });
  });
  expect(hook.result.current.result).toBeNull();
  const signal = vi.mocked(api.directory).mock.calls.at(-1)?.[2];
  await act(async () => {
    await hook.result.current.load({ kind: "security", page: 1 });
  });
  expect(signal?.aborted).toBe(true);
  await act(async () => stale.resolve({ ...empty, page: 2 }));
  expect(hook.result.current.result?.kind).toBe("security");
  const late = deferred<DirectoryPage>();
  vi.mocked(api.directory).mockReturnValueOnce(late.promise);
  act(() => {
    void hook.result.current.load({ kind: "directory", page: 1 });
  });
  await act(async () => {
    await hook.result.current.load({ kind: "history", target: actor.id, page: 1 });
  });
  await act(async () => late.reject(new Error("synthetic-private")));
  expect(hook.result.current.result?.kind).toBe("history");
  expect(fail).not.toHaveBeenCalled();
});
it("retires data and reports only the current request failure without retry", async () => {
  const api = stub();
  const fail = vi.fn();
  const hook = renderHook(() => useAdministrationQueries(api, actor, fail));
  await waitFor(() => expect(hook.result.current.phase).toBe("ready"));
  const error = new Error("synthetic-private");
  vi.mocked(api.history).mockRejectedValueOnce(error);
  await act(async () => {
    await hook.result.current.load({ kind: "history", target: actor.id, page: 1 });
  });
  expect(hook.result.current.phase).toBe("unavailable");
  expect(hook.result.current.result).toBeNull();
  expect(fail).toHaveBeenCalledExactlyOnceWith(error, expect.any(AbortSignal));
  expect(api.history).toHaveBeenCalledTimes(1);
});
it("cancels old context/API reads and unmounts without forwarding late failures", async () => {
  const api = stub();
  const next = stub();
  const fail = vi.fn();
  const stale = deferred<DirectoryPage>();
  vi.mocked(api.directory).mockReturnValueOnce(stale.promise);
  const hook = renderHook(({ reader, member }) => useAdministrationQueries(reader, member, fail), {
    initialProps: { reader: api, member: actor },
  });
  const oldSignal = vi.mocked(api.directory).mock.calls[0][2];
  hook.rerender({ reader: next, member: { ...actor, revision: 2 } });
  expect(oldSignal?.aborted).toBe(true);
  await waitFor(() => expect(hook.result.current.phase).toBe("ready"));
  await act(async () => stale.reject(new Error("synthetic-private")));
  expect(fail).not.toHaveBeenCalled();
  const pending = deferred<DirectoryPage>();
  vi.mocked(next.directory).mockReturnValueOnce(pending.promise);
  act(() => {
    void hook.result.current.load({ kind: "directory", page: 2 });
  });
  const signal = vi.mocked(next.directory).mock.calls.at(-1)?.[2];
  hook.unmount();
  expect(signal?.aborted).toBe(true);
  await act(async () => pending.resolve({ ...empty, page: 2 }));
});
