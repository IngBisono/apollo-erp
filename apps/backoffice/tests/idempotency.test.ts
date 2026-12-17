// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalSerialize,
  createIdempotentCommandTracker,
  useIdempotentCommand,
} from "../src/lib/idempotency";
import { ApiRequestError } from "../src/lib/server-errors";

describe("canonicalSerialize", () => {
  it("produces identical output regardless of object key order", () => {
    expect(canonicalSerialize({ b: 2, a: { y: true, x: "hola" } })).toBe(
      canonicalSerialize({ a: { x: "hola", y: true }, b: 2 }),
    );
  });
});

describe("createIdempotentCommandTracker", () => {
  it("generates one UUID per save attempt, reuses it after uncertain failure, and creates a new one if payload changes", () => {
    let counter = 0;
    const tracker = createIdempotentCommandTracker(() => `op-${++counter}`);

    const first = tracker.prepare({ code: "PUJ", name: "Punta Cana" });
    expect(first).toEqual({ operationId: "op-1", isRetry: false });

    tracker.markUncertain();

    // Retry with identical payload (even keys in different order) reuses the same operation_id.
    const retry = tracker.prepare({ name: "Punta Cana", code: "PUJ" });
    expect(retry).toEqual({ operationId: "op-1", isRetry: true });
    expect(tracker.isUncertainFor({ code: "PUJ", name: "Punta Cana" })).toBe(true);

    // Changing content generates a brand new operation_id.
    const modified = tracker.prepare({ code: "PUJ", name: "Punta Cana Norte" });
    expect(modified).toEqual({ operationId: "op-2", isRetry: false });
    expect(tracker.isUncertainFor({ code: "PUJ", name: "Punta Cana" })).toBe(false);

    // Settling clears active operation so a subsequent save gets a fresh UUID.
    tracker.markSettled();
    const afterSettle = tracker.prepare({ code: "PUJ", name: "Punta Cana Norte" });
    expect(afterSettle).toEqual({ operationId: "op-3", isRetry: false });
  });
});

describe("useIdempotentCommand", () => {
  it("reuses operation_id after 5xx/network failure and rotates after definitive 4xx or payload edit", async () => {
    const sent: Array<{ payload: { code: string }; operationId: string }> = [];
    const execute = vi
      .fn<(payload: { code: string }, operationId: string) => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new ApiRequestError(503, "service_unavailable", "Sin servicio"))
      .mockResolvedValueOnce("ok")
      .mockRejectedValueOnce(
        new ApiRequestError(422, "validation_failed", "Inválido", { uncertain: false }),
      )
      .mockResolvedValueOnce("ok-2");

    const { result } = renderHook(() =>
      useIdempotentCommand(async (payload: { code: string }, operationId: string) => {
        sent.push({ payload, operationId });
        return execute(payload, operationId);
      }),
    );

    // 1. Network drop -> uncertain
    await act(async () => {
      await expect(result.current.submit({ code: "A1" })).rejects.toThrow("Failed to fetch");
    });
    expect(result.current.uncertain).toBe(true);
    expect(result.current.isUncertainFor({ code: "A1" })).toBe(true);

    // 2. Retry same payload -> same operation_id, still uncertain after 503
    await act(async () => {
      await expect(result.current.submit({ code: "A1" })).rejects.toThrow("Sin servicio");
    });
    expect(sent[1].operationId).toBe(sent[0].operationId);

    // 3. Edit content -> new operation_id, succeeds and clears uncertain state
    await act(async () => {
      const response = await result.current.submit({ code: "A2" });
      expect(response.result).toBe("ok");
    });
    expect(sent[2].operationId).not.toBe(sent[0].operationId);
    expect(result.current.uncertain).toBe(false);

    // 4. Definitive 422 -> settles so next attempt gets a fresh operation_id
    await act(async () => {
      await expect(result.current.submit({ code: "A2" })).rejects.toThrow("Inválido");
    });
    expect(result.current.uncertain).toBe(false);

    await act(async () => {
      await result.current.submit({ code: "A2" });
    });
    expect(sent[4].operationId).not.toBe(sent[3].operationId);
  });
});
