// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  canonicalSerialize,
  createIdempotentCommandTracker,
  isUncertainWriteOutcome,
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

  it("ignores concurrent duplicate submit without throwing or setting uncertain", async () => {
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
  });

  it("treats unknown errors, HTTP 200 parse failures, and Safari network errors as uncertain and preserves operation_id on retry", async () => {
    expect(isUncertainWriteOutcome(new Error("Fallo inesperado"))).toBe(true);
    expect(isUncertainWriteOutcome(new TypeError("The network connection was lost"))).toBe(true);
    expect(isUncertainWriteOutcome(new SyntaxError("Unexpected end of JSON input"))).toBe(true);
    expect(
      isUncertainWriteOutcome(
        new ApiRequestError(200, "invalid_response", "Respuesta inválida", { uncertain: true }),
      ),
    ).toBe(true);
    expect(isUncertainWriteOutcome({ status: Number.NaN })).toBe(true);

    expect(isUncertainWriteOutcome({ uncertain: false })).toBe(false);
    expect(isUncertainWriteOutcome({ status: 422 })).toBe(false);
    expect(
      isUncertainWriteOutcome(
        new ApiRequestError(409, "conflict", "Conflicto", { uncertain: false }),
      ),
    ).toBe(false);
    expect(isUncertainWriteOutcome({ status: 503 })).toBe(true);

    const sent: Array<{ code: string; operationId: string }> = [];
    const execute = vi
      .fn<(payload: { code: string }, operationId: string) => Promise<string>>()
      // 1. Unknown error (e.g. local programming bug) -> uncertain, keep id
      .mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'id')"))
      .mockResolvedValueOnce("recovered-unknown")
      // 2. HTTP 200 JSON parse failure after commit -> uncertain, keep id
      .mockRejectedValueOnce(new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON"))
      .mockResolvedValueOnce("recovered-parse-200")
      // 3. Safari / OS-specific network drop wording -> uncertain, keep id
      .mockRejectedValueOnce(new TypeError("The network connection was lost"))
      .mockResolvedValueOnce("recovered-safari");

    const { result } = renderHook(() =>
      useIdempotentCommand(async (payload: { code: string }, operationId: string) => {
        sent.push({ code: payload.code, operationId });
        return execute(payload, operationId);
      }),
    );

    // Case 1: unknown error
    await act(async () => {
      await expect(result.current.submit({ code: "UNK" })).rejects.toThrow("Cannot read");
    });
    expect(result.current.uncertain).toBe(true);
    await act(async () => {
      await result.current.retryOriginal();
    });
    expect(sent[1].operationId).toBe(sent[0].operationId);
    expect(result.current.uncertain).toBe(false);

    // Case 2: 200 response parse failure
    await act(async () => {
      await expect(result.current.submit({ code: "PARSE200" })).rejects.toThrow("Unexpected token");
    });
    expect(result.current.uncertain).toBe(true);
    await act(async () => {
      await result.current.retryOriginal();
    });
    expect(sent[3].operationId).toBe(sent[2].operationId);
    expect(sent[2].operationId).not.toBe(sent[0].operationId);
    expect(result.current.uncertain).toBe(false);

    // Case 3: Safari network wording
    await act(async () => {
      await expect(result.current.submit({ code: "SAFARI" })).rejects.toThrow(
        "The network connection was lost",
      );
    });
    expect(result.current.uncertain).toBe(true);
    await act(async () => {
      await result.current.retryOriginal();
    });
    expect(sent[5].operationId).toBe(sent[4].operationId);
    expect(sent[4].operationId).not.toBe(sent[2].operationId);
    expect(result.current.uncertain).toBe(false);
  });
});
