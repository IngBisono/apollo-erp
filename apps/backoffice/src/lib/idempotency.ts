import { useCallback, useRef, useState } from "react";

export function canonicalSerialize(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (value instanceof Date) {
    return JSON.stringify(value.toISOString());
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalSerialize(item))).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    const entries = keys.map((key) => `${JSON.stringify(key)}:${canonicalSerialize(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return "null";
}

function createOperationId(): string {
  return crypto.randomUUID();
}

export type PreparedOperation = {
  operationId: string;
  isRetry: boolean;
};

type ActiveOperation = {
  fingerprint: string;
  operationId: string;
  uncertain: boolean;
};

/**
 * Generates one `operation_id` per save attempt, reuses it on retry after an
 * uncertain outcome (network drop, timeout, 5xx), and generates a fresh UUID
 * whenever the payload content changes or after a definitive settlement.
 */
export function createIdempotentCommandTracker(generateId: () => string = createOperationId) {
  let active: ActiveOperation | null = null;

  return {
    prepare(payload: unknown): PreparedOperation {
      const fingerprint = canonicalSerialize(payload);
      if (active && active.fingerprint === fingerprint) {
        return {
          operationId: active.operationId,
          isRetry: active.uncertain,
        };
      }
      const operationId = generateId();
      active = { fingerprint, operationId, uncertain: false };
      return { operationId, isRetry: false };
    },
    markUncertain(): void {
      if (active) {
        active = { ...active, uncertain: true };
      }
    },
    markSettled(): void {
      active = null;
    },
    isUncertainFor(payload: unknown): boolean {
      if (!active?.uncertain) return false;
      return active.fingerprint === canonicalSerialize(payload);
    },
    currentOperationId(): string | null {
      return active?.operationId ?? null;
    },
  };
}

export function isUncertainWriteOutcome(error: unknown): boolean {
  if (typeof error === "object" && error !== null) {
    if ("uncertain" in error && typeof error.uncertain === "boolean") {
      return error.uncertain;
    }
    if ("status" in error && typeof error.status === "number") {
      return error.status >= 500;
    }
  }
  return true;
}

export function useIdempotentCommand<TPayload, TResult>(
  execute: (payload: TPayload, operationId: string) => Promise<TResult>,
) {
  const trackerRef = useRef<ReturnType<typeof createIdempotentCommandTracker> | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = createIdempotentCommandTracker();
  }
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const inFlightRef = useRef(false);

  const submit = useCallback(
    async (
      payload: TPayload,
    ): Promise<{ result: TResult; operationId: string; isRetry: boolean }> => {
      if (inFlightRef.current) {
        throw new Error("Ya hay una operación en curso.");
      }
      const tracker = trackerRef.current ?? createIdempotentCommandTracker();
      trackerRef.current = tracker;
      const { operationId, isRetry } = tracker.prepare(payload);
      inFlightRef.current = true;
      setPending(true);
      try {
        const result = await execute(payload, operationId);
        tracker.markSettled();
        setUncertain(false);
        return { result, operationId, isRetry };
      } catch (error) {
        if (isUncertainWriteOutcome(error)) {
          tracker.markUncertain();
          setUncertain(true);
        } else {
          tracker.markSettled();
          setUncertain(false);
        }
        throw error;
      } finally {
        inFlightRef.current = false;
        setPending(false);
      }
    },
    [execute],
  );

  const reset = useCallback(() => {
    trackerRef.current?.markSettled();
    setUncertain(false);
  }, []);

  const isUncertainFor = useCallback(
    (payload: TPayload) =>
      uncertain ? (trackerRef.current?.isUncertainFor(payload) ?? false) : false,
    [uncertain],
  );

  return { submit, pending, uncertain, isUncertainFor, reset };
}
