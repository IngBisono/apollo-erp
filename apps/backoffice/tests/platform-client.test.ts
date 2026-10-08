import { describe, expect, it, vi } from "vitest";
import { createPlatformClient } from "../src/api/platform-client";

const origin = "http://127.0.0.1:4173";
const csrf = "synthetic-csrf-not-a-secret";
const membership = "00000000-0000-0000-0000-000000000001";

describe("generated internal platform client", () => {
  it("uses same-origin cookies and explicit CSRF/context with typed success", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { authenticated: false, csrf_token: csrf } })),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { authenticated: false, csrf_token: csrf } })),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: [], page: 2, has_more: false })));
    const api = createPlatformClient(origin, transport);
    const session = await api.GET("/api/apollo/v1/session");
    expect(session.data?.data.csrf_token).toBe(csrf);
    const request = transport.mock.calls[0][0] as Request;
    expect(request.url).toBe(`${origin}/api/apollo/v1/session`);
    expect(request.credentials).toBe("same-origin");
    expect(request.redirect).toBe("error");
    expect(request.cache).toBe("no-store");
    expect(request.headers.get("Accept")).toBe("application/json");
    expect(request.headers.has("Authorization")).toBe(false);
    await api.POST("/api/apollo/v1/session/logout", {
      params: { header: { "X-CSRF-TOKEN": csrf } },
    });
    expect((transport.mock.calls[1][0] as Request).headers.get("X-CSRF-TOKEN")).toBe(csrf);
    await api.GET("/api/apollo/v1/identity/security-events", {
      params: { header: { "X-Apollo-Membership": membership }, query: { page: 2 } },
    });
    expect((transport.mock.calls[2][0] as Request).url).toMatch(/security-events\?page=2$/);
    expect((transport.mock.calls[2][0] as Request).headers.get("X-Apollo-Membership")).toBe(
      membership,
    );
  });

  it("returns typed denial and never retries writes on server/network failures", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { code: "access_denied" } }), { status: 403 }),
      );
    const api = createPlatformClient(origin, transport);
    const result = await api.POST("/api/apollo/v1/session/logout", {
      params: { header: { "X-CSRF-TOKEN": csrf } },
    });
    expect(result.error).toEqual({ error: { code: "access_denied" } });
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockRejectedValue(new TypeError("Synthetic network failure"));
    await expect(
      api.POST("/api/apollo/v1/session/logout", { params: { header: { "X-CSRF-TOKEN": csrf } } }),
    ).rejects.toThrow("Synthetic network failure");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("rejects unsafe configuration and cross-origin request overrides before transport", async () => {
    const transport = vi.fn<typeof fetch>();
    for (const unsafe of [
      "http://public.invalid",
      "https://name:password@api.invalid",
      "https://api.invalid/path",
      "https://api.invalid/?key=1",
      "https://api.invalid/#hash",
      "file:///tmp/api",
    ]) {
      expect(() => createPlatformClient(unsafe, transport)).toThrow();
    }
    await expect(
      createPlatformClient(origin, transport).POST("/api/apollo/v1/session/login", {
        baseUrl: "https://attacker.invalid",
        params: { header: { "X-CSRF-TOKEN": csrf } },
        body: { email: "synthetic@example.invalid", password: "synthetic-only" },
      }),
    ).rejects.toThrow("otro origen");
    expect(transport).not.toHaveBeenCalled();
  });
});
