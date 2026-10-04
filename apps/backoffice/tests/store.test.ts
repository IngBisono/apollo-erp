import { expect, it } from "vitest";
import { createLabStore } from "../lab/zones-store";

it("creates, edits and rejects stale edits without changing existing data", () => {
  const store = createLabStore();
  const zone = store.save({ code: "DEMO-NEW", name: "Zona de prueba" });
  const edited = store.save({ code: zone.code, name: "Zona revisada", version: 1 }, zone.id);
  expect(edited.version).toBe(2);
  expect(() => store.save({ ...zone, name: "No debe guardarse" }, zone.id)).toThrow();
  expect(() => store.save({ code: zone.code, name: "Nombre viejo", version: 1 }, zone.id)).toThrow(
    "cambió",
  );
  expect(store.list(1).data[0]).toEqual(edited);
  expect(createLabStore().list(1).total).toBe(3);
});

it("rejects duplicates, malformed input, unknown fields and invalid pages", () => {
  const store = createLabStore();
  expect(() => store.save({ code: "DEMO-ESTE", name: "Duplicado" })).toThrow("código");
  for (const input of [
    null,
    { code: "../bad", name: "Demo" },
    { code: "OK", name: "Demo", tenantId: 4 },
  ]) {
    expect(() => store.save(input)).toThrow();
  }
  for (const page of [0, -1, 1.5, Number.NaN, 101]) expect(() => store.list(page)).toThrow();
  expect(() => store.save({ code: "OK", name: "Demo", version: 1 }, "missing")).toThrow(
    "disponible",
  );
});

it("bounds data and paginates without accepting a write past the laboratory limit", () => {
  const store = createLabStore();
  for (let index = 0; index < 97; index++)
    store.save({ code: `T-${index}`, name: `Demo ${index}` });
  expect(store.list(1).data).toHaveLength(10);
  expect(store.list(10).data).toHaveLength(10);
  expect(store.list(11).data).toHaveLength(0);
  expect(() => store.save({ code: "TOO-MANY", name: "Demo overflow" })).toThrow("100 zonas");
  expect(store.list(1).total).toBe(100);
});
