import { describe, expect, it, vi } from "vitest";
import type { PasswordRecoveryInput, PasswordResetInput } from "../src/api/password-response";
import { createSessionApi, SessionApiError } from "../src/api/session-api";

const origin = "http://127.0.0.1:4567";
const email = "synthetic@example.invalid";
const reset = {
  email,
  token: "a".repeat(64),
  password: "synthetic-password",
  password_confirmation: "synthetic-password",
};
const accepted = { data: { status: "reset_link_requested" } };
const completed = { data: { status: "password_reset", csrf_token: "rotated-csrf" } };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

describe("password recovery transport", () => {
  it("sends exact generated bodies with CSRF and reads 202/200 without logging in", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(accepted, 202))
      .mockResolvedValueOnce(json(completed));
    const api = createSessionApi(origin, transport);
    expect(await api.requestPasswordRecovery("initial-csrf", { email })).toEqual(accepted.data);
    expect(await api.resetPassword("initial-csrf", reset)).toEqual(completed.data);
    const requests = transport.mock.calls.map(([input]) => input as Request);
    expect(new URL(requests[0].url).pathname).toBe("/api/apollo/v1/session/password/request");
    expect(new URL(requests[1].url).pathname).toBe("/api/apollo/v1/session/password/reset");
    expect(await requests[0].clone().json()).toEqual({ email });
    expect(await requests[1].clone().json()).toEqual(reset);
    for (const request of requests) {
      expect(request.headers.get("X-CSRF-TOKEN")).toBe("initial-csrf");
      expect(request.headers.get("Accept")).toBe("application/json");
      expect(request.credentials).toBe("same-origin");
      expect(request.redirect).toBe("error");
      expect(request.cache).toBe("no-store");
      expect(new URL(request.url).search).toBe("");
      expect(new URL(request.url).hash).toBe("");
      expect(request.signal).toBeInstanceOf(AbortSignal);
    }
    expect(transport).toHaveBeenCalledTimes(2);
    expect(reset.password).toBe("synthetic-password");
  });

  it("rejects malformed inputs and CSRF before any request, without normalizing credentials", () => {
    const transport = vi.fn<typeof fetch>();
    const api = createSessionApi(origin, transport);
    for (const input of [
      null,
      {},
      { email: "" },
      { email: 5 },
      { email: "x".repeat(255) },
      { email, token: reset.token },
    ]) {
      expect(() => api.requestPasswordRecovery("csrf", input as PasswordRecoveryInput)).toThrow(
        SessionApiError,
      );
    }
    for (const input of [
      null,
      {},
      { ...reset, extra: true },
      { ...reset, email: "" },
      { ...reset, token: "a".repeat(63) },
      { ...reset, token: "A".repeat(64) },
      { ...reset, token: `${reset.token}\n` },
      { ...reset, password: 5 },
      { ...reset, password: "a".repeat(11), password_confirmation: "a".repeat(11) },
      { ...reset, password: "a".repeat(73), password_confirmation: "a".repeat(73) },
      { ...reset, password: "😀".repeat(19), password_confirmation: "😀".repeat(19) },
      { ...reset, password: "synthetic\0password", password_confirmation: "synthetic\0password" },
      { ...reset, password_confirmation: `${reset.password} ` },
    ]) {
      expect(() => api.resetPassword("csrf", input as PasswordResetInput)).toThrow(SessionApiError);
    }
    for (const csrf of ["", "bad\r\nheader", "bad\0header"]) {
      expect(() => api.requestPasswordRecovery(csrf, { email })).toThrow(SessionApiError);
      expect(() => api.resetPassword(csrf, reset)).toThrow(SessionApiError);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["a".repeat(72), "😀".repeat(18), "  synthetic password  "])(
    "preserves valid passwords at the UTF-8 boundary: %#",
    async (password) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(json(completed));
      const input = { ...reset, password, password_confirmation: password };
      await createSessionApi(origin, transport).resetPassword("csrf", input);
      expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual(input);
    },
  );

  it.each(["request", "reset"])(
    "distinguishes known denial from uncertain writes: %s",
    async (action) => {
      for (const [status, code, uncertain, kind] of [
        [422, "reset_invalid", false, "api"],
        [422, "validation_failed", false, "api"],
        [419, "csrf_mismatch", false, "api"],
        [429, "too_many_attempts", false, "api"],
        [500, "server_error", true, "api"],
        [302, "access_denied", true, "protocol"],
      ] as const) {
        const transport = vi
          .fn<typeof fetch>()
          .mockResolvedValue(json({ error: { code, message: reset.password } }, status));
        const api = createSessionApi(origin, transport);
        const failure = await (action === "request"
          ? api.requestPasswordRecovery("csrf", { email })
          : api.resetPassword("csrf", reset)
        ).catch((error: unknown) => error);
        expect(failure).toMatchObject({ kind, status, uncertain });
        expect(String(failure)).not.toContain(reset.password);
        expect(String(failure)).not.toContain(reset.token);
        expect(transport).toHaveBeenCalledTimes(1);
      }
    },
  );

  it.each(["request", "reset"])(
    "does not retry unreadable bodies or a lost response: %s",
    async (action) => {
      for (const response of [
        new Response(reset.password, { headers: { "Content-Type": "application/json" } }),
        new Response(reset.password, { headers: { "Content-Type": "text/html" } }),
        json({ error: { code: "unknown", message: reset.password } }, 422),
      ]) {
        const transport = vi.fn<typeof fetch>().mockResolvedValue(response);
        const api = createSessionApi(origin, transport);
        await expect(
          action === "request"
            ? api.requestPasswordRecovery("csrf", { email })
            : api.resetPassword("csrf", reset),
        ).rejects.toMatchObject({ uncertain: true });
        expect(transport).toHaveBeenCalledTimes(1);
      }
      const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error(reset.token));
      const api = createSessionApi(origin, transport);
      const failure = await (action === "request"
        ? api.requestPasswordRecovery("csrf", { email })
        : api.resetPassword("csrf", reset)
      ).catch((error: unknown) => error);
      expect(failure).toMatchObject({ kind: "unavailable", uncertain: true });
      expect(String(failure)).not.toContain(reset.token);
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it("cancels before dispatch and bounds both writes to 15 seconds without repeating", async () => {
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
              () => reject(new Error(reset.token)),
              { once: true },
            );
          }),
      );
      const api = createSessionApi(origin, transport);
      const cancelled = new AbortController();
      cancelled.abort(reset.token);
      await expect(
        api.requestPasswordRecovery("csrf", { email }, cancelled.signal),
      ).rejects.toMatchObject({ uncertain: false });
      await expect(api.resetPassword("csrf", reset, cancelled.signal)).rejects.toMatchObject({
        uncertain: false,
      });
      expect(transport).not.toHaveBeenCalled();
      for (const action of ["request", "reset"]) {
        const pending = expect(
          action === "request"
            ? api.requestPasswordRecovery("csrf", { email })
            : api.resetPassword("csrf", reset),
        ).rejects.toMatchObject({ kind: "unavailable", uncertain: true });
        await vi.advanceTimersByTimeAsync(15000);
        await pending;
      }
      expect(timeout.mock.calls).toEqual([[15000], [15000]]);
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      timeout.mockRestore();
      vi.useRealTimers();
    }
  });

  it.each(["user@intranet", '"quoted local"@example.invalid'])(
    "preserves RFC email syntax for the canonical server validator: %s",
    async (address) => {
      const transport = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(json(accepted, 202))
        .mockResolvedValueOnce(json(completed));
      const api = createSessionApi(origin, transport);
      await api.requestPasswordRecovery("csrf", { email: address });
      await api.resetPassword("csrf", { ...reset, email: address });
      expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual({
        email: address,
      });
      expect(await (transport.mock.calls[1][0] as Request).clone().json()).toEqual({
        ...reset,
        email: address,
      });
    },
  );

  it.each([
    ["request", accepted, 200],
    ["request", accepted, 201],
    ["request", { data: { status: "account_not_found" } }, 202],
    ["request", { data: { status: "reset_link_requested", token: reset.token } }, 202],
    ["request", { ...accepted, exists: true }, 202],
    ["request", { data: null }, 202],
    ["reset", completed, 202],
    ["reset", { data: { status: "password_reset", csrf_token: "" } }, 200],
    ["reset", { data: { status: "password_reset", csrf_token: 5 } }, 200],
    ["reset", { data: { ...completed.data, authenticated: true } }, 200],
    ["reset", { data: { ...completed.data, token: reset.token } }, 200],
    ["reset", { ...completed, private: reset.password }, 200],
  ])(
    "rejects non-contractual success without exposing its contents: %#",
    async (action, body, status) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body, status as number));
      const api = createSessionApi(origin, transport);
      const failure = await (action === "request"
        ? api.requestPasswordRecovery("csrf", { email })
        : api.resetPassword("csrf", reset)
      ).catch((error: unknown) => error);
      expect(failure).toMatchObject({ kind: "protocol", uncertain: true, status });
      expect(String(failure)).not.toContain(reset.password);
      expect(String(failure)).not.toContain(reset.token);
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );
});
