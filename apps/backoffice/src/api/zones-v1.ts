// Experimental v1 boundary, not the production tourism catalog contract.
export const zonesPath = "/api/lab/v1/zones";
export interface ZoneInput {
  code: string;
  name: string;
}
export interface Zone extends ZoneInput {
  id: string;
  version: number;
}
export interface ZonePage {
  data: Zone[];
  page: number;
  total: number;
}
export const pageSize = 10;

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function isZoneInput(value: unknown): value is ZoneInput {
  return (
    isObject(value) &&
    typeof value.code === "string" &&
    value.code.trim() === value.code &&
    /^[A-Z0-9-]{2,12}$/.test(value.code) &&
    typeof value.name === "string" &&
    value.name.trim() === value.name &&
    value.name.length >= 2 &&
    value.name.length <= 80
  );
}
export function isZone(value: unknown): value is Zone {
  return (
    isZoneInput(value) &&
    isObject(value) &&
    typeof value.id === "string" &&
    value.id.trim() === value.id &&
    /^[a-zA-Z0-9-]{1,64}$/.test(value.id) &&
    Number.isSafeInteger(value.version) &&
    Number(value.version) > 0
  );
}
export function isZonePage(value: unknown): value is ZonePage {
  return (
    isObject(value) &&
    Array.isArray(value.data) &&
    value.data.length <= pageSize &&
    value.data.every(isZone) &&
    Number.isSafeInteger(value.page) &&
    Number(value.page) >= 1 &&
    Number.isSafeInteger(value.total) &&
    Number(value.total) >= value.data.length
  );
}

export interface ZonesApi {
  list(page: number, signal?: AbortSignal): Promise<ZonePage>;
  create(input: ZoneInput): Promise<Zone>;
  update(zone: Zone, input: ZoneInput): Promise<Zone>;
}
