import { describe, expect, it, vi } from "vitest";
import { ApiError, createZonesApi } from "../src/api/zones-client";
import { isZoneInput, isZonePage } from "../src/api/zones-v1";

describe("experimental v1 contract", () => {
  it("rejects malformed names, codes and responses", () => {
    expect(isZoneInput({ code: "DEMO", name: "Zona demo" })).toBe(true);
    for (const body of [
      null,
      {},
      { code: "../x", name: "demo" },
      { code: "AA", name: " " },
      { code: "AA\n", name: "Demo" },
      { code: "AA", name: "😀".repeat(41) },
    ]) {
      expect(isZoneInput(body)).toBe(false);
    }
    expect(isZoneInput({ code: "AA", name: "😀" })).toBe(true);
    for (const body of [
      { data: [{}], page: 1, total: 1 },
      { data: [], page: 0, total: 0 },
    ]) {
      expect(isZonePage(body)).toBe(false);
    }
  });
  it("validates responses and rejects server errors without retrying writes", async () => {
    const transport = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: "Código duplicado." },
        }),
        { status: 409 },
      ),
    );
    await expect(
      createZonesApi(transport).create({ code: "AA", name: "Demo" }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(transport).toHaveBeenCalledTimes(1);
    transport.mockResolvedValue(new Response(JSON.stringify({ data: [{}], page: 1, total: 1 })));
    await expect(createZonesApi(transport).list(1)).rejects.toThrow("contrato");
  });
});
