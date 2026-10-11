// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { SessionApiError } from "../src/api/session-api";
import {
  type PasswordRecoveryApi,
  usePasswordRecovery,
} from "../src/features/identity/use-password-recovery";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const link = { email: "synthetic@example.invalid", token: "a".repeat(64) };
const password = { password: "synthetic-password", password_confirmation: "synthetic-password" };
function stub(): PasswordRecoveryApi {
  return {
    read: vi.fn().mockResolvedValue({ authenticated: false, csrf_token: "csrf" }),
    requestPasswordRecovery: vi.fn().mockResolvedValue({ status: "reset_link_requested" }),
    resetPassword: vi.fn().mockResolvedValue({ status: "password_reset", csrf_token: "new-csrf" }),
  };
}
it("takes a cleaned link only after the live StrictMode bootstrap and never resets automatically", async () => {
  const api = stub();
  const take = vi.fn().mockReturnValueOnce(link).mockReturnValue(null);
  const { result } = renderHook(() => usePasswordRecovery(api, take), { wrapper: StrictMode });
  await waitFor(() => expect(result.current.state.phase).toBe("form"));
  expect(take).toHaveBeenCalledTimes(1);
  expect(api.resetPassword).not.toHaveBeenCalled();
  await act(() => result.current.submit(password));
  expect(result.current.state.phase).toBe("reset");
  expect(api.resetPassword).toHaveBeenCalledExactlyOnceWith(
    "csrf",
    { ...link, ...password },
    expect.any(AbortSignal),
  );
  expect(JSON.stringify(result.current.state)).not.toContain(link.token);
});
it("keeps request responses generic and prevents duplicate dispatch", async () => {
  const api = stub();
  const { result } = renderHook(() => usePasswordRecovery(api));
  await waitFor(() => expect(result.current.state.phase).toBe("form"));
  await act(() => result.current.submit({ email: link.email }));
  expect(result.current.state.phase).toBe("requested");
  await act(() => result.current.submit({ email: link.email }));
  expect(api.requestPasswordRecovery).toHaveBeenCalledTimes(1);
});
it("retires a used token after uncertainty and cannot replay it after a session read", async () => {
  const api = stub();
  vi.mocked(api.resetPassword).mockRejectedValue(new SessionApiError("unavailable", true));
  const take = vi.fn().mockReturnValueOnce(link).mockReturnValue(null);
  const { result } = renderHook(() => usePasswordRecovery(api, take));
  await waitFor(() => expect(result.current.state.phase).toBe("form"));
  await act(() => result.current.submit(password));
  expect(result.current.state.phase).toBe("uncertain");
  await act(() => result.current.check());
  expect(result.current.state.phase).toBe("invalid");
  await act(() => result.current.submit(password));
  expect(take).toHaveBeenCalledTimes(1);
  expect(api.resetPassword).toHaveBeenCalledTimes(1);
});

it("retires the reset link when API context changes and never applies a late old response", async () => {
  const old = stub();
  const replacement = stub();
  const take = vi.fn().mockReturnValueOnce(link).mockReturnValue(null);
  let resolve!: (value: { status: "password_reset"; csrf_token: string }) => void;
  vi.mocked(old.resetPassword).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  const { result, rerender } = renderHook(({ api }) => usePasswordRecovery(api, take), {
    initialProps: { api: old },
  });
  await waitFor(() => expect(result.current.state.phase).toBe("form"));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.submit(password);
  });
  rerender({ api: replacement });
  await waitFor(() => expect(result.current.state.phase).toBe("invalid"));
  expect(vi.mocked(old.resetPassword).mock.calls[0][2]?.aborted).toBe(true);
  await act(async () => {
    resolve({ status: "password_reset", csrf_token: "old-csrf" });
    await pending;
  });
  expect(result.current.state.phase).toBe("invalid");
  expect(replacement.resetPassword).not.toHaveBeenCalled();
  expect(take).toHaveBeenCalledTimes(1);
});

it("aborts its owned write on unmount without another mutation", async () => {
  const api = stub();
  vi.mocked(api.resetPassword).mockImplementation(
    (_csrf, _input, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error(link.token)), { once: true });
      }),
  );
  const take = vi.fn().mockReturnValueOnce(link);
  const { result, unmount } = renderHook(() => usePasswordRecovery(api, take));
  await waitFor(() => expect(result.current.state.phase).toBe("form"));
  let pending!: Promise<void>;
  act(() => {
    pending = result.current.submit(password);
  });
  unmount();
  await pending;
  expect(vi.mocked(api.resetPassword).mock.calls[0][2]?.aborted).toBe(true);
  expect(api.resetPassword).toHaveBeenCalledTimes(1);
});

it("retires an idle link at the visual deadline without submitting or extending its lifetime", async () => {
  vi.useFakeTimers();
  const api = stub();
  const take = vi.fn().mockReturnValueOnce(link).mockReturnValue(null);
  const { result } = renderHook(() => usePasswordRecovery(api, take));
  await act(async () => {});
  expect(result.current.state.phase).toBe("form");
  await act(async () => vi.advanceTimersByTime(60 * 60 * 1000 - 1));
  expect(result.current.state.phase).toBe("form");
  await act(async () => vi.advanceTimersByTime(1));
  expect(result.current.state.phase).toBe("invalid");
  await act(() => result.current.check());
  expect(result.current.state.phase).toBe("invalid");
  await act(() => result.current.submit(password));
  expect(take).toHaveBeenCalledTimes(1);
  expect(api.resetPassword).not.toHaveBeenCalled();
});
