export type UrlListFilters = {
  q: string;
  status: string;
  page: number;
};

export const defaultUrlListFilters: UrlListFilters = {
  q: "",
  status: "all",
  page: 1,
};

export function parseUrlListFilters(
  search: URLSearchParams | Record<string, unknown> | string,
  allowedStatuses: readonly string[] = ["all", "active", "inactive"],
): UrlListFilters {
  const get = (key: string): string | null => {
    if (typeof search === "string") {
      return new URLSearchParams(search).get(key);
    }
    if (search instanceof URLSearchParams) {
      return search.get(key);
    }
    const raw = search[key];
    return typeof raw === "string" || typeof raw === "number" ? String(raw) : null;
  };

  const q = (get("q") ?? "").trim().slice(0, 100);
  const rawStatus = (get("status") ?? "").trim();
  const status = allowedStatuses.includes(rawStatus) ? rawStatus : defaultUrlListFilters.status;
  const rawPage = Number(get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage >= 1 && rawPage <= 1000 ? rawPage : 1;

  return { q, status, page };
}

export function serializeUrlListFilters(filters: UrlListFilters): Record<string, string> {
  const result: Record<string, string> = {};
  const q = filters.q.trim();
  if (q) result.q = q;
  if (filters.status && filters.status !== defaultUrlListFilters.status) {
    result.status = filters.status;
  }
  if (filters.page > 1) {
    result.page = String(filters.page);
  }
  return result;
}

export function toUrlQueryString(filters: UrlListFilters): string {
  const params = new URLSearchParams(serializeUrlListFilters(filters));
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

export function countActiveFilters(filters: UrlListFilters): number {
  let count = 0;
  if (filters.q.trim()) count += 1;
  if (filters.status !== defaultUrlListFilters.status) count += 1;
  return count;
}
