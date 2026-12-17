import { describe, expect, it } from "vitest";
import {
  buildAccessEntryUrl,
  readSafeNextFromSearch,
  sanitizeInternalRedirect,
} from "../src/lib/redirect";

describe("sanitizeInternalRedirect", () => {
  it("allows internal /app routes with query and hash", () => {
    expect(sanitizeInternalRedirect("/app")).toBe("/app");
    expect(sanitizeInternalRedirect("/app/catalogo")).toBe("/app/catalogo");
    expect(sanitizeInternalRedirect("/app/reservaciones?page=2&q=PUJ")).toBe(
      "/app/reservaciones?page=2&q=PUJ",
    );
    expect(sanitizeInternalRedirect("/app/operaciones#detalle")).toBe("/app/operaciones#detalle");
  });

  it.each([
    null,
    undefined,
    "",
    "   ",
    "https://evil.invalid/app",
    "http://127.0.0.1:4173/app",
    "//evil.invalid/app",
    "/\\evil.invalid/app",
    "/%2f/evil.invalid",
    "/%5cevil.invalid",
    "javascript:alert(1)",
    "data:text/html,hi",
    "/app\r\nSet-Cookie: a=b",
    "/app\0/evil",
    "/access",
    "/soporte",
    "/recuperar-acceso",
    "/",
    "app/reservaciones",
  ])("rejects unsafe or non-business redirect target %j", (candidate) => {
    expect(sanitizeInternalRedirect(candidate)).toBe("/app");
  });
});

describe("access URL helpers", () => {
  it("encodes safe return paths and filters unsafe next parameters", () => {
    expect(buildAccessEntryUrl("/app/operaciones?page=3")).toBe(
      "/access?next=%2Fapp%2Foperaciones%3Fpage%3D3",
    );
    expect(buildAccessEntryUrl("https://evil.invalid/phish")).toBe("/access?next=%2Fapp");
    expect(readSafeNextFromSearch("?next=%2Fapp%2Freservaciones%3Fpage%3D2")).toBe(
      "/app/reservaciones?page=2",
    );
    expect(readSafeNextFromSearch("?next=https%3A%2F%2Fevil.invalid")).toBe("/app");
    expect(readSafeNextFromSearch("")).toBeNull();
  });
});
