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
  it("reuses operation_id for identical retry after uncertain, blocks edited content until discarded, and creates a new id when settled", () => {
    let counter = 0;
    const tracker = createIdempotentCommandTracker(() => `op-${++counter}`);

    // Without uncertain state, changed content rotates operation_id immediately.
    expect(tracker.prepare({ code: "PUJ", name: "Norte" })).toEqual({
      status: "ready",
      operationId: "op-1",
      isRetry: false,
    });
    expect(tracker.prepare({ code: "PUJ", name: "Sur" })).toEqual({
      status: "ready",
      operationId: "op-2",
      isRetry: false,
    });

    tracker.markUncertain();

    // Retry with identical payload (regardless of key order) reuses op-2.
    expect(tracker.prepare({ name: "Sur", code: "PUJ" })).toEqual({
      status: "ready",
      operationId: "op-2",
      isRetry: true,
    });
    expect(tracker.isUncertainFor({ code: "PUJ", name: "Sur" })).toBe(true);

    // Changing content while uncertain is blocked without creating a new operation_id.
    expect(tracker.prepare({ code: "PUJ", name: "Sur Editado" })).toEqual({
      status: "blocked_by_uncertain",
      originalOperationId: "op-2",
      originalPayload: { code: "PUJ", name: "Sur" },
    });

    // Explicit discard unlocks and lets the next attempt get op-3.
    tracker.discardUncertain();
    expect(tracker.prepare({ code: "PUJ", name: "Sur Editado" })).toEqual({
      status: "ready",
      operationId: "op-3",
      isRetry: false,
    });
  });
});

describe("useIdempotentCommand", () => {
  it("reuses operation_id after 5xx/network failure, blocks edited submit until retried or discarded, and rotates after definitive 4xx", async () => {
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

    // 3. Edited content while uncertain -> blocked, NO network call
    await act(async () => {
      const outcome = await result.current.submit({ code: "A2" });
      expect(outcome.status).toBe("blocked_by_uncertain");
    });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(result.current.blockedByUncertain).toBe(true);

    // 4. Retry original succeeds with exact same operation_id and clears uncertain state
    await act(async () => {
      const outcome = await result.current.retryOriginal();
      expect(outcome).toMatchObject({
        status: "succeeded",
        result: "ok",
        operationId: sent[0].operationId,
      });
    });
    expect(result.current.uncertain).toBe(false);

    // 5. Definitive 422 -> settles so next attempt gets a fresh operation_id
    await act(async () => {
      await expect(result.current.submit({ code: "A2" })).rejects.toThrow("Inválido");
    });
    expect(result.current.uncertain).toBe(false);

    await act(async () => {
      await result.current.submit({ code: "A2" });
    });
    expect(sent[4].operationId).not.toBe(sent[3].operationId);
  });

  it("ignores concurrent duplicate submit without throwing or setting uncertain, and treats local programming errors as certain", async () => {
    let resolvePending!: (val: string) => void;
    const pendingExecute = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvePending = resolve;
        }),
    );

    const first = renderHook(() => useIdempotentCommand(pendingExecute));
    let firstPromise!: Promise<unknown>;
    act(() => {
      firstPromise = first.result.current.submit({ code: "A1" });
    });
    expect(first.result.current.pending).toBe(true);

    // Simultaneous double submit returns in_flight cleanly instead of throwing or marking uncertain
    await act(async () => {
      const outcome = await first.result.current.submit({ code: "A1" });
      expect(outcome).toEqual({ status: "in_flight" });
    });
    expect(first.result.current.uncertain).toBe(false);
    expect(pendingExecute).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePending("done");
      await firstPromise;
    });

    // Local programming error (e.g. null dereference TypeError / generic Error) does NOT trigger uncertain
    const bugHook = renderHook(() =>
      useIdempotentCommand(async () => {
        throw new TypeError("Cannot read properties of undefined (reading 'id')");
      }),
    );
    await act(async () => {
      await expect(bugHook.result.current.submit({ code: "BUG" })).rejects.toThrow("Cannot read");
    });
    expect(bugHook.result.current.uncertain).toBe(false);
  });
});
