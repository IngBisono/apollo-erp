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

/**
 * Validates that a redirect target stays strictly within internal `/app` routes.
 * Rejects external origins, protocol-relative URLs, backslashes, and encoded traversal.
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
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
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
