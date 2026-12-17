import { afterEach, describe, expect, it, vi } from "vitest";
import type { components } from "../src/api/platform-v1.generated";
import { createSessionApi, SessionApiError } from "../src/api/session-api";

type RecoveryInput = components["schemas"]["MfaRecoveryEnrolmentInput"];
type Action = "start" | "confirm";
const origin = "http://127.0.0.1:4567";
const input: RecoveryInput = {
  email: "recovery@example.invalid",
  password: "synthetic-password-only",
  authorization_token: "b".repeat(64),
};
const secret = "ABCDEFGHIJKLMNOP";
const codes = Array.from({ length: 8 }, (_, index) => `synthetic-private-code-${index}`);
const pending = { authenticated: false, csrf_token: "pending-csrf", secret, expires_in: 300 };
const confirmed = { authenticated: true, csrf_token: "confirmed-csrf", recovery_codes: codes };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

function invoke(action: Action, transport: typeof fetch, signal?: AbortSignal) {
  const api = createSessionApi(origin, transport);
  return action === "start"
    ? api.startRecoveryEnrollment("csrf", input, signal)
    : api.confirmRecoveryEnrollment("csrf", "123456", signal);
}

function privateError(error: unknown) {
  expect(error).toBeInstanceOf(SessionApiError);
  for (const value of [
    input.password,
    input.authorization_token,
    secret,
    ...codes,
    "private-transport",
  ])
    expect(`${String(error)} ${JSON.stringify(error)}`).not.toContain(value);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("personally authorized MFA recovery client", () => {
  it("uses the two generated routes and private exact bodies without storage, logging or retries", async () => {
    const storage = { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() };
    vi.stubGlobal("localStorage", storage);
    vi.stubGlobal("sessionStorage", storage);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ data: pending }))
      .mockResolvedValueOnce(json({ data: confirmed }));
    const api = createSessionApi(origin, transport);
    const enrollment = await api.startRecoveryEnrollment("initial-csrf", input);
    expect(enrollment).toEqual(pending);
    expect(await api.confirmRecoveryEnrollment(enrollment.csrf_token, "123456")).toEqual(confirmed);
    const requests = transport.mock.calls.map(([request]) => request as Request);
    expect(requests.map((request) => new URL(request.url).pathname)).toEqual([
      "/api/apollo/v1/session/mfa/recovery/start",
      "/api/apollo/v1/session/mfa/recovery/confirm",
    ]);
    expect(await requests[0].clone().json()).toEqual(input);
    expect(await requests[1].clone().json()).toEqual({ code: "123456" });
    expect(requests[0].headers.get("X-CSRF-TOKEN")).toBe("initial-csrf");
    expect(requests[1].headers.get("X-CSRF-TOKEN")).toBe("pending-csrf");
    for (const request of requests) {
      expect(request.method).toBe("POST");
      expect(request.credentials).toBe("same-origin");
      expect(request.cache).toBe("no-store");
      expect(request.redirect).toBe("error");
      expect(request.signal).toBeInstanceOf(AbortSignal);
      expect(new URL(request.url).search).toBe("");
      expect(request.headers.get("Accept")).toBe("application/json");
      for (const value of [input.password, input.authorization_token, secret, ...codes]) {
        expect(request.url).not.toContain(value);
        expect(JSON.stringify([...request.headers])).not.toContain(value);
      }
    }
    expect(transport).toHaveBeenCalledTimes(2);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.getItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("snapshots validated input before an asynchronous transport can mutate the caller's object", async () => {
    const mutable = { ...input };
    const transport = vi.fn<typeof fetch>().mockImplementation(async (request) => {
      mutable.email = "changed@example.invalid";
      mutable.authorization_token = "c".repeat(64);
      expect(await (request as Request).clone().json()).toEqual(input);
      return json({ data: pending });
    });
    await expect(
      createSessionApi(origin, transport).startRecoveryEnrollment("csrf", mutable),
    ).resolves.toEqual(pending);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    null,
    [],
    {},
    { ...input, email: "" },
    { ...input, email: 1 },
    { ...input, email: "x".repeat(255) },
    { ...input, password: "" },
    { ...input, password: [] },
    { ...input, password: "x".repeat(1025) },
    { ...input, authorization_token: null },
    { ...input, authorization_token: "B".repeat(64) },
    { ...input, authorization_token: "b".repeat(63) },
    { ...input, authorization_token: "b".repeat(65) },
    { ...input, authorization_token: `${"b".repeat(64)}\n` },
    { ...input, user_id: 1 },
    { ...input, operator_id: "operator-b" },
    { ...input, challenge_id: "private-transport" },
    { ...input, code: "123456" },
  ])("rejects invalid or authority-bearing input without dispatch %#", (invalid) => {
    const transport = vi.fn<typeof fetch>();
    try {
      createSessionApi(origin, transport).startRecoveryEnrollment("csrf", invalid as RecoveryInput);
      expect.fail("Invalid input must fail before transport");
    } catch (error) {
      privateError(error);
      expect(error).toMatchObject({ kind: "input", uncertain: false });
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("rejects invalid codes and CSRF without sending a request", () => {
    const transport = vi.fn<typeof fetch>();
    const api = createSessionApi(origin, transport);
    for (const code of ["", "12345", "1234567", "abcdef", "123456\n", null, 123456])
      expect(() => api.confirmRecoveryEnrollment("csrf", code as string)).toThrow(SessionApiError);
    for (const csrf of ["", "bad\r\nheader", "bad\0header", null, 1]) {
      expect(() => api.startRecoveryEnrollment(csrf as string, input)).toThrow(SessionApiError);
      expect(() => api.confirmRecoveryEnrollment(csrf as string, "123456")).toThrow(
        SessionApiError,
      );
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["user@intranet", '"quoted local"@example.invalid'])(
    "preserves authoritative backend RFC email validation for %s",
    async (email) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: pending }));
      await createSessionApi(origin, transport).startRecoveryEnrollment("csrf", {
        ...input,
        email,
      });
      expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual({
        ...input,
        email,
      });
    },
  );

  it.each([
    null,
    {},
    { data: null },
    { data: { ...pending, authenticated: true } },
    { data: { ...pending, expires_in: 299 } },
    { data: { ...pending, expires_in: 301 } },
    { data: { ...pending, csrf_token: "" } },
    { data: { ...pending, secret: "short" } },
    { data: { ...pending, secret: secret.toLowerCase() } },
    { data: { ...pending, authorization_token: input.authorization_token } },
    { data: pending, private: "private-transport" },
  ])(
    "treats invalid private challenge responses as uncertain without echo or replay %#",
    async (body) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
      const error = await invoke("start", transport).catch((error: unknown) => error);
      privateError(error);
      expect(error).toMatchObject({ kind: "protocol", uncertain: true });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { data: { ...confirmed, authenticated: false } },
    { data: { ...confirmed, csrf_token: "" } },
    { data: { ...confirmed, recovery_codes: codes.slice(1) } },
    { data: { ...confirmed, recovery_codes: [...codes, "extra"] } },
    { data: { ...confirmed, recovery_codes: Array(8).fill(codes[0]) } },
    { data: { ...confirmed, recovery_codes: [...codes.slice(1), ""] } },
    { data: { ...confirmed, recovery_codes: [...codes.slice(1), 1] } },
    { data: { ...confirmed, secret } },
    { data: confirmed, extra: true },
  ])("rejects invalid one-time code responses without disclosure or replay %#", async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    const error = await invoke("confirm", transport).catch((error: unknown) => error);
    privateError(error);
    expect(error).toMatchObject({ kind: "protocol", uncertain: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(["start", "confirm"] as const)(
    "distinguishes known 4xx from unknown outcomes for %s",
    async (action) => {
      for (const [status, code, uncertain] of [
        [409, "enrollment_invalid", false],
        [419, "csrf_mismatch", false],
        [422, "invalid_credentials", false],
        [422, "invalid_code", false],
        [429, "too_many_attempts", false],
        [500, "server_error", true],
        [503, "service_unavailable", true],
      ] as const) {
        const transport = vi
          .fn<typeof fetch>()
          .mockResolvedValue(json({ error: { code, message: "private-transport" } }, status));
        const error = await invoke(action, transport).catch((error: unknown) => error);
        privateError(error);
        expect(error).toMatchObject({ kind: "api", status, code, uncertain });
        expect(transport).toHaveBeenCalledTimes(1);
      }
    },
  );

  it.each(["start", "confirm"] as const)(
    "never repeats malformed or disconnected %s outcomes",
    async (action) => {
      for (const response of [
        json({ data: action === "start" ? pending : confirmed }, 201),
        json({ error: { code: "unknown", message: input.authorization_token } }, 422),
        json({ error: { code: "invalid_code", message: secret, private: codes } }, 422),
        json({ error: { code: "access_denied", message: "safe" } }, 302),
        new Response("private-transport", { headers: { "Content-Type": "application/json" } }),
        new Response(secret, { headers: { "Content-Type": "text/html" } }),
      ]) {
        const transport = vi.fn<typeof fetch>().mockResolvedValue(response);
        const error = await invoke(action, transport).catch((error: unknown) => error);
        privateError(error);
        expect(error).toMatchObject({ uncertain: true });
        expect(transport).toHaveBeenCalledTimes(1);
      }
      const transport = vi
        .fn<typeof fetch>()
        .mockRejectedValue(new Error(`private-transport ${secret} ${input.authorization_token}`));
      const error = await invoke(action, transport).catch((error: unknown) => error);
      privateError(error);
      expect(error).toMatchObject({ kind: "unavailable", uncertain: true });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["start", "confirm"] as const)(
    "does not dispatch already-aborted %s operations",
    async (action) => {
      const controller = new AbortController();
      controller.abort(input.authorization_token);
      const transport = vi.fn<typeof fetch>();
      const error = await invoke(action, transport, controller.signal).catch(
        (error: unknown) => error,
      );
      privateError(error);
      expect(error).toMatchObject({ kind: "unavailable", uncertain: false });
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it.each(["start", "confirm"] as const)(
    "keeps dispatched cancellation and timeout uncertain for %s",
    async (action) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((milliseconds) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort("private-transport"), milliseconds);
        return controller.signal;
      });
      try {
        let onDispatched: (() => void) | undefined;
        const transport = vi.fn<typeof fetch>().mockImplementation((request) => {
          onDispatched?.();
          onDispatched = undefined;
          const signal = (request as Request).signal;
          if (signal.aborted) {
            return Promise.reject(new Error(secret));
          }
          return new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(new Error(secret)), {
              once: true,
            });
          });
        });
        const waitForDispatch = () =>
          new Promise<void>((resolve) => {
            onDispatched = resolve;
          });
        const controller = new AbortController();
        const firstDispatch = waitForDispatch();
        const cancelled = invoke(action, transport, controller.signal).catch(
          (error: unknown) => error,
        );
        await firstDispatch;
        controller.abort(input.authorization_token);
        const cancellation = await cancelled;
        privateError(cancellation);
        expect(cancellation).toMatchObject({ kind: "unavailable", uncertain: true });
        const secondDispatch = waitForDispatch();
        const timed = invoke(action, transport).catch((error: unknown) => error);
        await secondDispatch;
        await vi.advanceTimersByTimeAsync(15000);
        const timedOut = await timed;
        privateError(timedOut);
        expect(timedOut).toMatchObject({ kind: "unavailable", uncertain: true });
        expect(timeout).toHaveBeenCalledWith(15000);
        expect(transport).toHaveBeenCalledTimes(2);
      } finally {
        timeout.mockRestore();
        vi.useRealTimers();
      }
    },
  );
});
