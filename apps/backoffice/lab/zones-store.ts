import { randomUUID } from "node:crypto";
import { isObject, isZoneInput, pageSize, type Zone } from "../src/api/zones-v1.ts";

export class LabError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Disposable test double. Never import into application code or use for business data.
export function createLabStore() {
  const zones: Zone[] = [
    { id: "demo-east", code: "DEMO-ESTE", name: "Zona Este · ejemplo", version: 1 },
    { id: "demo-north", code: "DEMO-NORTE", name: "Zona Norte · ejemplo", version: 1 },
    { id: "demo-city", code: "DEMO-CIUDAD", name: "Zona Ciudad · ejemplo", version: 1 },
  ];
  return {
    list(page: number) {
      if (!Number.isSafeInteger(page) || page < 1 || page > 100)
        throw new LabError(422, "Página inválida.");
      return {
        data: zones.slice((page - 1) * pageSize, page * pageSize),
        page,
        total: zones.length,
      };
    },
    save(input: unknown, id?: string): Zone {
      if (
        !isZoneInput(input) ||
        !isObject(input) ||
        Object.keys(input).some(
          (key) => !["code", "name", ...(id ? ["version"] : [])].includes(key),
        )
      ) {
        throw new LabError(
          422,
          "Revisa el código (2–12 caracteres A-Z, 0-9 o -) y el nombre (2–80 caracteres).",
        );
      }
      const current = id ? zones.find((zone) => zone.id === id) : undefined;
      if (id && !current) throw new LabError(404, "La zona ya no está disponible.");
      if (current && input.version !== current.version)
        throw new LabError(409, "La zona cambió. Actualiza el listado antes de editarla.");
      if (zones.some((zone) => zone.code === input.code && zone.id !== id))
        throw new LabError(409, "Ya existe una zona con ese código.");
      if (!id && zones.length >= 100)
        throw new LabError(
          409,
          "El laboratorio admite hasta 100 zonas. Reinicia el servidor para restablecerlo.",
        );
      const saved = {
        id: id ?? randomUUID(),
        code: input.code,
        name: input.name,
        version: (current?.version ?? 0) + 1,
      };
      if (current) zones[zones.indexOf(current)] = saved;
      else zones.unshift(saved);
      return saved;
    },
  };
}
