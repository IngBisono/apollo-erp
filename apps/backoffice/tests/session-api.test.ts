import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createSessionApi, SessionApiError } from "../src/api/session-api";

const origin = "http://127.0.0.1:4173";
const credentials = { email: "synthetic@example.invalid", password: "synthetic-only" };
const csrf = "synthetic-csrf";
const session = (authenticated: boolean, token = csrf) => ({
  data: { authenticated, csrf_token: token },
});
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });

describe("validated session boundary", () => {
  it("reads and rotates session state through login and bodyless logout", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(session(false)))
      .mockResolvedValueOnce(json(session(true, "rotated-login")))
      .mockResolvedValueOnce(json(session(false, "rotated-logout")));
    const api = createSessionApi(origin, transport);
    expect(await api.read()).toEqual(session(false).data);
    expect(await api.login(csrf, { ...credentials, code: "123456" })).toEqual(
      session(true, "rotated-login").data,
    );
    expect(await api.logout("rotated-login")).toEqual(session(false, "rotated-logout").data);
    const requests = transport.mock.calls.map(([input]) => input as Request);
    expect(await requests[1].clone().json()).toEqual({ ...credentials, code: "123456" });
    expect(requests[1].headers.get("X-CSRF-TOKEN")).toBe(csrf);
    expect(requests[2].headers.get("X-CSRF-TOKEN")).toBe("rotated-login");
    expect(await requests[2].clone().text()).toBe("");
    for (const request of requests) {
      expect(request.credentials).toBe("same-origin");
      expect(request.redirect).toBe("error");
      expect(request.cache).toBe("no-store");
      expect(request.url).not.toContain(credentials.password);
      expect(request.signal).toBeInstanceOf(AbortSignal);
    }
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it.each([
    null,
    [],
    {},
    { data: null },
    { data: [] },
    { data: { authenticated: "true", csrf_token: csrf } },
    { data: { authenticated: true, csrf_token: "" } },
    { data: { authenticated: true, csrf_token: 1 } },
    { data: { authenticated: true, csrf_token: csrf, password: "synthetic-private" } },
    { ...session(true), private: "synthetic-private" },
  ])("rejects malformed session payload without reflecting its contents: %#", async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    const failure = await createSessionApi(origin, transport)
      .read()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SessionApiError);
    expect(failure).toMatchObject({ kind: "protocol", uncertain: false, status: 200 });
    expect(String(failure)).not.toContain("synthetic-private");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects operation-contradictory success and undeclared success status", async () => {
    for (const [action, body, status] of [
      ["login", session(false), 200],
      ["logout", session(true), 200],
      ["login", session(true), 201],
    ] as const) {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body, status));
      const api = createSessionApi(origin, transport);
      const pending = action === "login" ? api.login(csrf, credentials) : api.logout(csrf);
      await expect(pending).rejects.toMatchObject({ kind: "protocol", uncertain: true, status });
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });

  it("does not interpret a redirect as a known API rejection", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ error: { code: "access_denied", message: "safe" } }, 302));
    await expect(
      createSessionApi(origin, transport).login(csrf, credentials),
    ).rejects.toMatchObject({
      kind: "protocol",
      uncertain: true,
      status: 302,
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("supports one recovery code without adding an MFA code or persisting credentials", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(session(true)));
    const input = { ...credentials, recovery_code: "synthetic-recovery-code" };
    await createSessionApi(origin, transport).login(csrf, input);
    expect(await (transport.mock.calls[0][0] as Request).clone().json()).toEqual(input);
    expect(input).toEqual({ ...credentials, recovery_code: "synthetic-recovery-code" });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("recognizes every current contract error code without exposing server messages", async () => {
    const contract = JSON.parse(
      readFileSync(
        new URL("../../../docs/contracts/platform-v1.openapi.json", import.meta.url),
        "utf8",
      ),
    );
    const codes: string[] =
      contract.components.schemas.ApiError.properties.error.properties.code.enum;
    for (const code of codes) {
      const transport = vi
        .fn<typeof fetch>()
        .mockResolvedValue(json({ error: { code, message: "synthetic-private-message" } }, 422));
      const failure = await createSessionApi(origin, transport)
        .login(csrf, credentials)
        .catch((error: unknown) => error);
      expect(failure).toMatchObject({ kind: "api", code, status: 422, uncertain: false });
      expect(String(failure)).not.toContain("synthetic-private-message");
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    { error: { code: "unexpected", message: "synthetic-private" } },
    { error: { code: "toString", message: "synthetic-private" } },
    { error: { code: "access_denied" } },
    { error: { code: "access_denied", message: "" } },
    { error: { code: "access_denied", message: "x".repeat(257) } },
    { error: { code: "access_denied", message: "safe", private: "synthetic-private" } },
    { ...session(true), error: { code: "access_denied", message: "safe" } },
  ])("fails closed on invalid error envelopes: %#", async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body, 403));
    await expect(
      createSessionApi(origin, transport).login(csrf, credentials),
    ).rejects.toMatchObject({ kind: "protocol", uncertain: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("treats server failure, invalid JSON and transport failure as uncertain writes, never retries", async () => {
    for (const response of [
      json({ error: { code: "server_error", message: "safe" } }, 500),
      new Response("synthetic-private", { headers: { "Content-Type": "application/json" } }),
      new Response("<html>synthetic-private</html>", { headers: { "Content-Type": "text/html" } }),
    ]) {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(response);
      await expect(
        createSessionApi(origin, transport).login(csrf, credentials),
      ).rejects.toMatchObject({ uncertain: true });
      expect(transport).toHaveBeenCalledTimes(1);
    }
    const transport = vi
      .fn<typeof fetch>()
      .mockRejectedValue(new Error("synthetic-private-network"));
    const failure = await createSessionApi(origin, transport)
      .login(csrf, credentials)
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ kind: "unavailable", uncertain: true });
    expect(String(failure)).not.toContain("synthetic-private-network");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("does not dispatch invalid CSRF or an already cancelled operation", async () => {
    const transport = vi.fn<typeof fetch>();
    const api = createSessionApi(origin, transport);
    for (const token of ["", "bad\r\nheader", "bad\0header"]) {
      expect(() => api.login(token, credentials)).toThrow(SessionApiError);
      expect(() => api.logout(token)).toThrow(SessionApiError);
    }
    const controller = new AbortController();
    controller.abort("synthetic-private-abort");
    await expect(api.login(csrf, credentials, controller.signal)).rejects.toMatchObject({
      uncertain: false,
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it("propagates cancellation and bounds a hanging request without a retry", async () => {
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
      const api = createSessionApi(origin, transport);
      const pending = expect(api.logout(csrf)).rejects.toMatchObject({
        kind: "unavailable",
        uncertain: true,
      });
      await vi.advanceTimersByTimeAsync(15000);
      await pending;
      expect(timeout).toHaveBeenCalledWith(15000);
      const controller = new AbortController();
      const cancelled = expect(api.read(controller.signal)).rejects.toMatchObject({
        kind: "unavailable",
        uncertain: false,
      });
      controller.abort("synthetic-private");
      await cancelled;
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      timeout.mockRestore();
      vi.useRealTimers();
    }
  });
});
