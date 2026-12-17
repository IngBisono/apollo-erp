import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { es } from "../../../i18n/es";
import { isUncertainWriteOutcome } from "../../../lib/idempotency";
import {
  ApiRequestError,
  isCatalogDuplicateError,
  isPartyDuplicateError,
} from "../../../lib/server-errors";
import type {
  CatalogImportKind,
  CatalogImportPayloadByKind,
  PreparedImportRow,
  PreparedImportSheet,
} from "./import-schemas";
import { buildPendingRowsTsv } from "./tabular-parser";

export type ImportRowRuntimeStatus =
  | "ready"
  | "error"
  | "duplicate_in_file"
  | "running"
  | "created"
  | "existing"
  | "unconfirmed"
  | "server_error"
  | "stopped";

export type ImportRowState<K extends CatalogImportKind = CatalogImportKind> =
  PreparedImportRow<K> & {
    status: ImportRowRuntimeStatus;
    reason?: string;
    attempts: number;
  };

export type ExecuteImportCreate<K extends CatalogImportKind> = (
  payload: CatalogImportPayloadByKind[K],
  operationId: string,
  signal: AbortSignal,
) => Promise<unknown>;

const DEFAULT_RATE_LIMIT_MS = 1500;
const MAX_RATE_LIMIT_RETRIES = 4;

function isAuthStopError(error: unknown): boolean {
  if (error instanceof ApiRequestError) {
    return error.status === 401 || error.status === 403 || error.status === 419;
  }
  return false;
}

function isDuplicateOutcome(error: unknown): boolean {
  return (
    isCatalogDuplicateError(error) ||
    isPartyDuplicateError(error) ||
    (error instanceof ApiRequestError &&
      error.status === 409 &&
      (error.code === "catalog_duplicate" || error.code === "party_duplicate"))
  );
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve(true);
      },
      Math.max(ms, 0),
    );

    function onAbort() {
      clearTimeout(timer);
      resolve(false);
    }

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function toInitialRuntimeRows<K extends CatalogImportKind>(
  rows: readonly PreparedImportRow<K>[],
): ImportRowState<K>[] {
  return rows.map((row) => ({
    ...row,
    status: row.initialStatus,
    reason: row.errorMessage,
    attempts: 0,
  }));
}

export function useCatalogImportRunner<K extends CatalogImportKind>(options: {
  sheet: PreparedImportSheet<K> | null;
  executeCreate: ExecuteImportCreate<K>;
  onAnyCreated: () => void;
}) {
  const { sheet, executeCreate, onAnyCreated } = options;

  const [rows, setRows] = useState<ImportRowState<K>[]>(() =>
    sheet && !sheet.missingColumnsError ? toInitialRuntimeRows(sheet.rows) : [],
  );
  const [running, setRunning] = useState(false);
  const [phaseNotice, setPhaseNotice] = useState("");
  const [haltError, setHaltError] = useState("");

  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const executeCreateRef = useRef(executeCreate);
  executeCreateRef.current = executeCreate;
  const onAnyCreatedRef = useRef(onAnyCreated);
  onAnyCreatedRef.current = onAnyCreated;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const resetWithSheet = useCallback((nextSheet: PreparedImportSheet<K> | null) => {
    abortRef.current?.abort();
    setRunning(false);
    setPhaseNotice("");
    setHaltError("");
    setRows(
      nextSheet && !nextSheet.missingColumnsError ? toInitialRuntimeRows(nextSheet.rows) : [],
    );
  }, []);

  const updateRow = useCallback(
    (rowId: string, updater: (prev: ImportRowState<K>) => ImportRowState<K>) => {
      if (!mountedRef.current) return;
      setRows((prev) => prev.map((row) => (row.id === rowId ? updater(row) : row)));
    },
    [],
  );

  const executeSingleRow = useCallback(
    async (
      row: ImportRowState<K>,
      signal: AbortSignal,
    ): Promise<{ outcome: "created" | "existing" | "unconfirmed" | "server_error" | "halted" }> => {
      if (!row.payload) {
        return { outcome: "server_error" };
      }

      let uncertainRetriesLeft = 1;
      let rateLimitRetriesLeft = MAX_RATE_LIMIT_RETRIES;

      while (true) {
        if (signal.aborted) {
          return { outcome: "halted" };
        }

        updateRow(row.id, (prev) => ({
          ...prev,
          status: "running",
          reason: undefined,
          attempts: prev.attempts + 1,
        }));

        try {
          await executeCreateRef.current(row.payload, row.operationId, signal);
          updateRow(row.id, (prev) => ({ ...prev, status: "created", reason: undefined }));
          onAnyCreatedRef.current();
          return { outcome: "created" };
        } catch (error) {
          if (signal.aborted) {
            updateRow(row.id, (prev) => ({
              ...prev,
              status: "unconfirmed",
              reason: es.patterns.form.uncertainDescription,
            }));
            return { outcome: "halted" };
          }

          if (isAuthStopError(error)) {
            const message =
              error instanceof Error && error.message.trim()
                ? error.message
                : es.catalog.import.authHaltedNotice;
            updateRow(row.id, (prev) => ({ ...prev, status: "server_error", reason: message }));
            return { outcome: "halted" };
          }

          if (isDuplicateOutcome(error)) {
            updateRow(row.id, (prev) => ({
              ...prev,
              status: "existing",
              reason: es.catalog.import.rowStatuses.existing,
            }));
            return { outcome: "existing" };
          }

          if (
            error instanceof ApiRequestError &&
            error.status === 429 &&
            rateLimitRetriesLeft > 0
          ) {
            rateLimitRetriesLeft -= 1;
            const waitMs = error.retryAfterMs ?? DEFAULT_RATE_LIMIT_MS;
            const waitSeconds = Math.max(1, Math.ceil(waitMs / 1000));
            if (mountedRef.current) {
              setPhaseNotice(es.catalog.import.waitingRateLimit(waitSeconds));
            }
            const completedWait = await abortableDelay(waitMs, signal);
            if (mountedRef.current) {
              setPhaseNotice("");
            }
            if (!completedWait) {
              updateRow(row.id, (prev) => ({ ...prev, status: "stopped", reason: undefined }));
              return { outcome: "halted" };
            }
            continue;
          }

          if (isUncertainWriteOutcome(error)) {
            if (uncertainRetriesLeft > 0) {
              uncertainRetriesLeft -= 1;
              continue;
            }
            const msg =
              error instanceof Error && error.message.trim()
                ? error.message
                : es.patterns.form.uncertainDescription;
            updateRow(row.id, (prev) => ({
              ...prev,
              status: "unconfirmed",
              reason: msg,
            }));
            return { outcome: "unconfirmed" };
          }

          const errMsg =
            error instanceof Error && error.message.trim()
              ? error.message
              : es.catalog.errors.unknownFailure;
          updateRow(row.id, (prev) => ({ ...prev, status: "server_error", reason: errMsg }));
          return { outcome: "server_error" };
        }
      }
    },
    [updateRow],
  );

  const startImport = useCallback(async () => {
    const queue = rows.filter((row) => row.status === "ready" || row.status === "stopped");
    if (queue.length === 0) return;

    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setHaltError("");
    setPhaseNotice("");

    let stoppedByAuth = false;
    let index = 0;

    for (; index < queue.length; index += 1) {
      if (controller.signal.aborted) break;
      const targetRow = queue[index];
      const result = await executeSingleRow(targetRow, controller.signal);
      if (result.outcome === "halted") {
        stoppedByAuth = !controller.signal.aborted;
        break;
      }
    }

    if (!mountedRef.current) return;

    if (controller.signal.aborted || stoppedByAuth) {
      const remainingIds = new Set(
        queue.slice(index + (stoppedByAuth ? 1 : 0)).map((item) => item.id),
      );
      setRows((prev) =>
        prev.map((row) =>
          remainingIds.has(row.id) && (row.status === "ready" || row.status === "running")
            ? { ...row, status: "stopped" }
            : row,
        ),
      );
      if (stoppedByAuth) {
        setHaltError(es.catalog.import.authHaltedNotice);
      } else {
        setPhaseNotice(es.catalog.import.stoppedNotice);
      }
    } else {
      setPhaseNotice(es.catalog.import.finishedNotice);
    }

    setRunning(false);
    abortRef.current = null;
  }, [executeSingleRow, rows]);

  const stopImport = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const retryUnconfirmedRow = useCallback(
    async (rowId: string) => {
      if (running) return;
      const row = rows.find((item) => item.id === rowId && item.status === "unconfirmed");
      if (!row) return;
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setHaltError("");
      const result = await executeSingleRow(row, controller.signal);
      if (mountedRef.current && result.outcome === "halted" && !controller.signal.aborted) {
        setHaltError(es.catalog.import.authHaltedNotice);
      }
      if (mountedRef.current) {
        setRunning(false);
      }
      abortRef.current = null;
    },
    [executeSingleRow, rows, running],
  );

  const summary = useMemo(() => {
    let ready = 0;
    let errors = 0;
    let serverErrors = 0;
    let duplicatesInFile = 0;
    let created = 0;
    let existing = 0;
    let unconfirmed = 0;
    let stopped = 0;
    let processed = 0;

    for (const row of rows) {
      if (row.status === "ready") ready += 1;
      else if (row.status === "error" || row.status === "server_error") {
        errors += 1;
        if (row.status === "server_error") {
          serverErrors += 1;
          processed += 1;
        }
      } else if (row.status === "duplicate_in_file") duplicatesInFile += 1;
      else if (row.status === "created") {
        created += 1;
        processed += 1;
      } else if (row.status === "existing") {
        existing += 1;
        processed += 1;
      } else if (row.status === "unconfirmed") {
        unconfirmed += 1;
        processed += 1;
      } else if (row.status === "stopped") stopped += 1;
      else if (row.status === "running") processed += 1;
    }

    const validTotal = rows.filter((row) => row.initialStatus === "ready").length;

    return {
      total: rows.length,
      ready,
      errors,
      duplicatesInFile,
      created,
      existing,
      unconfirmed,
      stopped,
      processed,
      validTotal,
      hasCompletedRun:
        !running &&
        (created > 0 || existing > 0 || unconfirmed > 0 || stopped > 0 || serverErrors > 0),
    };
  }, [rows, running]);

  const buildPendingTsv = useCallback(() => {
    if (!sheet) return "";
    const pendingRows = rows
      .filter((row) => row.status !== "created" && row.status !== "existing")
      .map((row) => ({
        rawCells: row.rawCells,
        reason:
          row.reason ??
          (row.status === "stopped"
            ? es.catalog.import.rowStatuses.stopped
            : es.catalog.import.rowStatuses[row.status]),
      }));
    return buildPendingRowsTsv(sheet.rawHeaders, pendingRows, es.catalog.import.reasonsHeader);
  }, [rows, sheet]);

  return {
    rows,
    running,
    phaseNotice,
    haltError,
    summary,
    resetWithSheet,
    startImport,
    stopImport,
    retryUnconfirmedRow,
    buildPendingTsv,
  };
}
