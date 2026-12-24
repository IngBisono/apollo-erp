import { describe, expect, it } from "vitest";
import {
  buildAccessEntryUrl,
  cleanEntryAddress,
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

describe("names of people in reservation addresses", () => {
  it.each([
    ["?holder=Elena%20Navarro&mode=private", "?mode=private&view=list"],
    ["?search_by=holder&search=Elena+Navarro", "?view=list"],
    ["?search_by=sales_contact&search=Elena+Navarro", "?view=list"],
    ["?search_by=%22holder%22&search=%22Elena%20Navarro%22", "?view=list"],
    ["?search_by=code&search_by=holder&search=Elena", "?view=list"],
    ["?search=Elena&page=2", "?page=2&view=list"],
  ])("removes them from %s in the address and in next", (old, clean) => {
    const path = `/app/reservaciones${clean}`;
    expect(sanitizeInternalRedirect(`/app/reservaciones${old}`)).toBe(path);
    expect(cleanEntryAddress("/app/reservaciones", old)).toBe(path);
    const access = buildAccessEntryUrl(`/app/reservaciones${old}`);
    expect(access).toBe(`/access?next=${encodeURIComponent(path)}`);
    expect(
      cleanEntryAddress("/access", `?next=${encodeURIComponent(`/app/reservaciones${old}`)}`),
    ).toBe(access);
  });

  it.each([
    ["/app/reservaciones", "?search_by=code&search=R-0001"],
    ["/app/reservaciones", "?search_by=origin_destination&search=PUJ&search_destination=a%20b"],
    ["/app/reservaciones", "?code=R-0001"],
    ["/app/catalogo", "?search=Van"],
    ["/access", "?next=%2Fapp%2Foperaciones"],
    ["/access", ""],
    ["/soporte", "?holder=x"],
  ])("leaves %s%s as it is", (pathname, search) => {
    expect(cleanEntryAddress(pathname, search)).toBe(`${pathname}${search}`);
  });
});
