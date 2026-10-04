import { isObject, isZone, isZonePage, type ZonesApi, zonesPath } from "./zones-v1";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createZonesApi(transport: typeof fetch = fetch): ZonesApi {
  async function request<T>(path: string, valid: (data: unknown) => data is T, init?: RequestInit) {
    const response = await transport(path, {
      credentials: "same-origin",
      ...init,
      signal: init?.signal
        ? AbortSignal.any([init.signal, AbortSignal.timeout(15000)])
        : AbortSignal.timeout(15000),
      headers: { "Content-Type": "application/json", "X-Apollo-Lab": "1" },
    });
    const body: unknown = await response.json();
    if (!response.ok) {
      const message =
        isObject(body) && isObject(body.error) && typeof body.error.message === "string"
          ? body.error.message
          : "No se pudo completar la solicitud.";
      throw new ApiError(response.status, message);
    }
    if (!valid(body)) throw new Error("La respuesta no coincide con el contrato de Apollo.");
    return body;
  }
  return {
    list: (page, signal) => request(`${zonesPath}?page=${page}`, isZonePage, { signal }),
    create: (input) => request(zonesPath, isZone, { method: "POST", body: JSON.stringify(input) }),
    update: (zone, input) =>
      request(`${zonesPath}/${encodeURIComponent(zone.id)}`, isZone, {
        method: "PUT",
        body: JSON.stringify({ ...input, version: zone.version }),
      }),
  };
}
