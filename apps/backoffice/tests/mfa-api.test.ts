import { describe, expect, it, vi } from "vitest";
import type { EnrollmentCredentials } from "../src/api/mfa-response";
import { createSessionApi, SessionApiError } from "../src/api/session-api";

const origin = "http://127.0.0.1:4567";
const credentials = { email: "mfa@example.invalid", password: "synthetic-only-password" };
const secret = "ABCDEFGHIJKLMNOP";
const recovery = Array.from({ length: 8 }, (_, index) => `synthetic-recovery-${index}`);
const pending = { authenticated: false, csrf_token: "challenge-csrf", secret, expires_in: 300 };
const confirmed = {
  authenticated: true,
  csrf_token: "authenticated-csrf",
  recovery_codes: recovery,
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

describe("MFA enrolment transport", () => {
  it("uses generated routes, rotated CSRF and exact bodies without storing or retrying secrets", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ data: pending }))
      .mockResolvedValueOnce(json({ data: confirmed }));
    const api = createSessionApi(origin, transport);
    const challenge = await api.startEnrollment("initial-csrf", credentials);
    expect(challenge).toEqual(pending);
    expect(await api.confirmEnrollment(challenge.csrf_token, "123456")).toEqual(confirmed);
    const requests = transport.mock.calls.map(([input]) => input as Request);
    expect(new URL(requests[0].url).pathname).toBe("/api/apollo/v1/session/mfa/enroll");
    expect(new URL(requests[1].url).pathname).toBe("/api/apollo/v1/session/mfa/confirm");
    expect(await requests[0].clone().json()).toEqual(credentials);
    expect(await requests[1].clone().json()).toEqual({ code: "123456" });
    expect(requests[0].headers.get("X-CSRF-TOKEN")).toBe("initial-csrf");
    expect(requests[1].headers.get("X-CSRF-TOKEN")).toBe("challenge-csrf");
    for (const request of requests) {
      expect(request.credentials).toBe("same-origin");
      expect(request.redirect).toBe("error");
      expect(request.cache).toBe("no-store");
      expect(new URL(request.url).search).toBe("");
      expect(request.signal).toBeInstanceOf(AbortSignal);
    }
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it.each([
    {},
    null,
    { data: null },
    { data: { ...pending, authenticated: true } },
    { data: { ...pending, csrf_token: "" } },
    { data: { ...pending, expires_in: 301 } },
    { data: { ...pending, secret: "short" } },
    { data: { ...pending, secret: "a".repeat(16) } },
    { data: { ...pending, private: "private-sentinel" } },
    { data: pending, extra: true },
  ])("fails closed on invalid pending response %#", async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    const failure = await createSessionApi(origin, transport)
      .startEnrollment("csrf", credentials)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SessionApiError);
    expect(failure).toMatchObject({ kind: "protocol", uncertain: true });
    expect(String(failure)).not.toContain(secret);
    expect(String(failure)).not.toContain("private-sentinel");
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each([
    { data: { ...confirmed, authenticated: false } },
    { data: { ...confirmed, csrf_token: "" } },
    { data: { ...confirmed, recovery_codes: [] } },
    { data: { ...confirmed, recovery_codes: recovery.slice(1) } },
    { data: { ...confirmed, recovery_codes: [...recovery, "extra"] } },
    { data: { ...confirmed, recovery_codes: [...recovery.slice(1), recovery[1]] } },
    { data: { ...confirmed, recovery_codes: [...recovery.slice(1), ""] } },
    { data: { ...confirmed, recovery_codes: [...recovery.slice(1), 1] } },
    { data: { ...confirmed, secret } },
    { data: confirmed, private: true },
  ])("never accepts malformed or duplicate recovery codes %#", async (body) => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(json(body));
    await expect(
      createSessionApi(origin, transport).confirmEnrollment("csrf", "123456"),
    ).rejects.toMatchObject({ kind: "protocol", uncertain: true });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it.each(["start", "confirm"])(
    "distinguishes known denials from unknown outcomes: %s",
    async (action) => {
      for (const [status, code, uncertain] of [
        [422, "invalid_code", false],
        [409, "enrollment_invalid", false],
        [419, "csrf_mismatch", false],
        [429, "too_many_attempts", false],
        [500, "server_error", true],
        [302, "access_denied", true],
      ] as const) {
        const transport = vi
          .fn<typeof fetch>()
          .mockResolvedValue(json({ error: { code, message: "private-sentinel" } }, status));
        const api = createSessionApi(origin, transport);
        const result =
          action === "start"
            ? api.startEnrollment("csrf", credentials)
            : api.confirmEnrollment("csrf", "123456");
        const failure = await result.catch((error: unknown) => error);
        expect(failure).toMatchObject({ status, uncertain });
        expect(String(failure)).not.toContain("private-sentinel");
        expect(transport).toHaveBeenCalledTimes(1);
      }
    },
  );

  it("refuses invalid inputs and cancelled requests without dispatch", async () => {
    const transport = vi.fn<typeof fetch>();
    const api = createSessionApi(origin, transport);
    for (const input of [
      { ...credentials, code: "123456" },
      { ...credentials, email: "" },
      { ...credentials, email: "x".repeat(255) },
      { ...credentials, password: "" },
      { ...credentials, password: "x".repeat(1025) },
    ])
      expect(() => api.startEnrollment("csrf", input as EnrollmentCredentials)).toThrow(
        SessionApiError,
      );
    for (const code of ["", "12345", "1234567", "abcdef", "123456\n"])
      expect(() => api.confirmEnrollment("csrf", code)).toThrow(SessionApiError);
    for (const token of ["", "bad\r\nheader", "bad\0header"])
      expect(() => api.confirmEnrollment(token, "123456")).toThrow(SessionApiError);
    const controller = new AbortController();
    controller.abort();
    await expect(api.startEnrollment("csrf", credentials, controller.signal)).rejects.toMatchObject(
      { uncertain: false },
    );
    await expect(api.confirmEnrollment("csrf", "123456", controller.signal)).rejects.toMatchObject({
      uncertain: false,
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(["user@intranet", '"quoted local"@example.invalid'])(
    "delegates RFC email validation to the authoritative backend: %s",
    async (email) => {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(json({ data: pending }));
      await expect(
        createSessionApi(origin, transport).startEnrollment("csrf", { ...credentials, email }),
      ).resolves.toEqual(pending);
      const request = transport.mock.calls[0][0] as Request;
      expect(await request.clone().json()).toEqual({ ...credentials, email });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it("preserves the backend's known validation denial for malformed email", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        json(
          { error: { code: "validation_failed", message: "Revisa los datos de la solicitud." } },
          422,
        ),
      );
    await expect(
      createSessionApi(origin, transport).startEnrollment("csrf", {
        ...credentials,
        email: "invalid",
      }),
    ).rejects.toMatchObject({
      kind: "api",
      uncertain: false,
      status: 422,
      code: "validation_failed",
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("never repeats a transport failure or a success with invalid JSON/status", async () => {
    for (const response of [
      json({ data: confirmed }, 201),
      new Response("private-sentinel", {
        headers: { "Content-Type": "application/json" },
      }),
    ]) {
      const transport = vi.fn<typeof fetch>().mockResolvedValue(response);
      await expect(
        createSessionApi(origin, transport).confirmEnrollment("csrf", "123456"),
      ).rejects.toMatchObject({ uncertain: true });
      expect(transport).toHaveBeenCalledTimes(1);
    }
    const transport = vi.fn<typeof fetch>().mockRejectedValue(new Error(secret));
    const failure = await createSessionApi(origin, transport)
      .startEnrollment("csrf", credentials)
      .catch((error: unknown) => error);
    expect(failure).toMatchObject({ kind: "unavailable", uncertain: true });
    expect(String(failure)).not.toContain(secret);
    expect(transport).toHaveBeenCalledTimes(1);
  });
});
