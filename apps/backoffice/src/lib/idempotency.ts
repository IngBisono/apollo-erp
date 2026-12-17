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

export type PrepareOutcome<TPayload = unknown> =
  | {
      status: "ready";
      operationId: string;
      isRetry: boolean;
    }
  | {
      status: "blocked_by_uncertain";
      originalOperationId: string;
      originalPayload: TPayload;
    };

type ActiveOperation<TPayload = unknown> = {
  fingerprint: string;
  payload: TPayload;
  operationId: string;
  uncertain: boolean;
};

/**
 * Generates one `operation_id` per save attempt and reuses it on retry after an
 * uncertain outcome (network drop, timeout, 5xx). While an uncertain outcome is
 * unresolved, attempting to send modified content is blocked rather than generating
 * a second `operation_id`, preventing duplicate writes; the user can explicitly
 * retry the original payload or discard the uncertain attempt after checking.
 */
export function createIdempotentCommandTracker<TPayload = unknown>(
  generateId: () => string = createOperationId,
) {
  let active: ActiveOperation<TPayload> | null = null;

  return {
    prepare(payload: TPayload): PrepareOutcome<TPayload> {
      const fingerprint = canonicalSerialize(payload);
      if (active?.uncertain) {
        if (active.fingerprint === fingerprint) {
          return {
            status: "ready",
            operationId: active.operationId,
            isRetry: true,
          };
        }
        return {
          status: "blocked_by_uncertain",
          originalOperationId: active.operationId,
          originalPayload: active.payload,
        };
      }
      if (active && active.fingerprint === fingerprint) {
        return {
          status: "ready",
          operationId: active.operationId,
          isRetry: false,
        };
      }
      const operationId = generateId();
      active = { fingerprint, payload, operationId, uncertain: false };
      return { status: "ready", operationId, isRetry: false };
    },
    markUncertain(): void {
      if (active) {
        active = { ...active, uncertain: true };
      }
    },
    markSettled(): void {
      active = null;
    },
    discardUncertain(): void {
      active = null;
    },
    getUncertainOperation(): { operationId: string; payload: TPayload } | null {
      if (!active?.uncertain) return null;
      return { operationId: active.operationId, payload: active.payload };
    },
    isUncertainFor(payload: TPayload): boolean {
      if (!active?.uncertain) return false;
      return active.fingerprint === canonicalSerialize(payload);
    },
    currentOperationId(): string | null {
      return active?.operationId ?? null;
    },
  };
}

function isNetworkOrTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = "name" in error && typeof error.name === "string" ? error.name : "";
  if (name === "AbortError" || name === "TimeoutError") {
    return true;
  }
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  if (
    name === "TypeError" &&
    /failed to fetch|networkerror|load failed|fetch failed|network request failed/i.test(message)
  ) {
    return true;
  }
  return false;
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
  return isNetworkOrTimeoutError(error);
}

export type CommandSubmitOutcome<TPayload, TResult> =
  | {
      status: "succeeded";
      result: TResult;
      operationId: string;
      isRetry: boolean;
    }
  | {
      status: "in_flight";
    }
  | {
      status: "blocked_by_uncertain";
      originalOperationId: string;
      originalPayload: TPayload;
    };

export function useIdempotentCommand<TPayload, TResult>(
  execute: (payload: TPayload, operationId: string) => Promise<TResult>,
) {
  const trackerRef = useRef<ReturnType<typeof createIdempotentCommandTracker<TPayload>> | null>(
    null,
  );
  if (!trackerRef.current) {
    trackerRef.current = createIdempotentCommandTracker<TPayload>();
  }
  const [pending, setPending] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [blockedByUncertain, setBlockedByUncertain] = useState(false);
  const [uncertainOriginalPayload, setUncertainOriginalPayload] = useState<TPayload | null>(null);
  const inFlightRef = useRef(false);

  const dispatch = useCallback(
    async (
      tracker: ReturnType<typeof createIdempotentCommandTracker<TPayload>>,
      payload: TPayload,
      operationId: string,
      isRetry: boolean,
    ): Promise<CommandSubmitOutcome<TPayload, TResult>> => {
      inFlightRef.current = true;
      setPending(true);
      try {
        const result = await execute(payload, operationId);
        tracker.markSettled();
        setUncertain(false);
        setBlockedByUncertain(false);
        setUncertainOriginalPayload(null);
        return { status: "succeeded", result, operationId, isRetry };
      } catch (error) {
        if (isUncertainWriteOutcome(error)) {
          tracker.markUncertain();
          setUncertain(true);
          setUncertainOriginalPayload(payload);
        } else {
          tracker.markSettled();
          setUncertain(false);
          setBlockedByUncertain(false);
          setUncertainOriginalPayload(null);
        }
        throw error;
      } finally {
        inFlightRef.current = false;
        setPending(false);
      }
    },
    [execute],
  );

  const submit = useCallback(
    async (payload: TPayload): Promise<CommandSubmitOutcome<TPayload, TResult>> => {
      if (inFlightRef.current) {
        return { status: "in_flight" };
      }
      const tracker = trackerRef.current ?? createIdempotentCommandTracker<TPayload>();
      trackerRef.current = tracker;
      const prepared = tracker.prepare(payload);
      if (prepared.status === "blocked_by_uncertain") {
        setBlockedByUncertain(true);
        setUncertainOriginalPayload(prepared.originalPayload);
        return prepared;
      }
      setBlockedByUncertain(false);
      return dispatch(tracker, payload, prepared.operationId, prepared.isRetry);
    },
    [dispatch],
  );

  const retryOriginal = useCallback(async () => {
    if (inFlightRef.current) {
      return { status: "in_flight" as const };
    }
    const tracker = trackerRef.current;
    const active = tracker?.getUncertainOperation();
    if (!tracker || !active) return null;
    setBlockedByUncertain(false);
    return dispatch(tracker, active.payload, active.operationId, true);
  }, [dispatch]);

  const discardUncertain = useCallback(() => {
    trackerRef.current?.discardUncertain();
    setUncertain(false);
    setBlockedByUncertain(false);
    setUncertainOriginalPayload(null);
  }, []);

  const reset = useCallback(() => {
    trackerRef.current?.markSettled();
    setUncertain(false);
    setBlockedByUncertain(false);
    setUncertainOriginalPayload(null);
  }, []);

  const isUncertainFor = useCallback(
    (payload: TPayload) =>
      uncertain ? (trackerRef.current?.isUncertainFor(payload) ?? false) : false,
    [uncertain],
  );

  return {
    submit,
    retryOriginal,
    discardUncertain,
    pending,
    uncertain,
    blockedByUncertain,
    uncertainOriginalPayload,
    isUncertainFor,
    reset,
  };
}
