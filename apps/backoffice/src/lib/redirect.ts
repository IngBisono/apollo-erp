import { isPrivateReservationSearch, RESERVATION_SEARCH_CRITERIA } from "./url-filters";

const sentinelOrigin = "https://apollo.invalid";

function hasControlOrBackslash(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f || value[index] === "\\") {
      return true;
    }
  }
  return false;
}

/** Drops from a reservations address any search text that may name a person. */
function withoutPrivateSearch(url: URL): string {
  const params = url.searchParams;
  const criteria = params.getAll("search_by").map((value) => value.replaceAll('"', ""));
  const shareable =
    criteria.length === 1 &&
    RESERVATION_SEARCH_CRITERIA.some(
      (criterion) => criterion === criteria[0] && !isPrivateReservationSearch(criterion),
    );
  const dropped = [
    "holder",
    ...(shareable ? [] : ["search_by", "search", "search_destination"]),
  ].filter((key) => params.has(key));
  if (!/^\/app\/reservaciones\/?$/i.test(url.pathname) || dropped.length === 0) return url.search;
  for (const key of dropped) params.delete(key);
  params.set("view", "list");
  return `?${params}`;
}

/**
 * Validates that a redirect target stays strictly within internal `/app` routes.
 * Rejects external origins, protocol-relative URLs, backslashes, and encoded traversal,
 * and removes the names of people from reservation searches.
 */
export function sanitizeInternalRedirect(
  raw: string | null | undefined,
  fallback = "/app",
): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || hasControlOrBackslash(trimmed)) {
    return fallback;
  }
  if (/^\/%[0-9a-f]{2}/i.test(trimmed)) {
    return fallback;
  }
  try {
    const parsed = new URL(trimmed, sentinelOrigin);
    if (parsed.origin !== sentinelOrigin || parsed.username || parsed.password) {
      return fallback;
    }
    if (parsed.pathname.startsWith("//")) {
      return fallback;
    }
    if (parsed.pathname !== "/app" && !parsed.pathname.startsWith("/app/")) {
      return fallback;
    }
    return `${parsed.pathname}${withoutPrivateSearch(parsed)}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function buildAccessEntryUrl(returnTo: string): string {
  const safeTarget = sanitizeInternalRedirect(returnTo);
  return `/access?next=${encodeURIComponent(safeTarget)}`;
}

export function readSafeNextFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get("next");
  if (raw === null || raw.trim() === "") return null;
  return sanitizeInternalRedirect(raw);
}

/** Same entry address without the names an old bookmark may carry, directly or inside `next`. */
export function cleanEntryAddress(pathname: string, search: string): string {
  if (pathname === "/app" || pathname.startsWith("/app/")) {
    return sanitizeInternalRedirect(`${pathname}${search}`, `${pathname}${search}`);
  }
  const next = pathname === "/access" ? readSafeNextFromSearch(search) : null;
  const params = new URLSearchParams(search);
  if (next === null || next === params.get("next")) return `${pathname}${search}`;
  params.set("next", next);
  return `${pathname}?${params}`;
}
