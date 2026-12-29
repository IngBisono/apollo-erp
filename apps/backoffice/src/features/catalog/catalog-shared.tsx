import { useBlocker } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { FieldValues } from "react-hook-form";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { type ServerValidatedFormController, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isUncertainWriteOutcome, useIdempotentCommand } from "../../lib/idempotency";
import { parseCatalogUrlSearch } from "../../lib/url-filters";

/**
 * Blocks navigation leaving the active catalog tab while any registered child form or import panel
 * has unsaved edits, without interfering with in-tab URL search/pagination changes.
 */
export function useCatalogUnsavedBlocker() {
  const unsaved = useUnsavedChangesController();
  return useBlocker({
    shouldBlockFn: ({ current, next }) => {
      if (!unsaved.hasUnsavedChanges()) return false;
      if (current.pathname === next.pathname) {
        const currentTab = parseCatalogUrlSearch(current.search).tab;
        const nextTab = parseCatalogUrlSearch(next.search).tab;
        if (currentTab === nextTab) {
          return false;
        }
      }
      return true;
    },
    withResolver: true,
    enableBeforeUnload: unsaved.anyDirty,
  });
}

export function CatalogUnsavedBlockerDialog({
  blocker,
  title,
  description,
  confirmLabel,
}: {
  blocker: ReturnType<typeof useCatalogUnsavedBlocker>;
  title?: string;
  description?: string;
  confirmLabel?: string;
}) {
  const unsaved = useUnsavedChangesController();
  if (blocker.status !== "blocked") return null;
  const activePrompt = unsaved.getActivePrompt();
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) {
          blocker.reset();
        }
      }}
      title={title ?? activePrompt?.title ?? es.patterns.unsavedChanges.title}
      description={
        description ?? activePrompt?.description ?? es.patterns.unsavedChanges.description
      }
      confirmLabel={
        confirmLabel ?? activePrompt?.confirmLabel ?? es.patterns.unsavedChanges.confirmLeave
      }
      cancelLabel={es.patterns.unsavedChanges.cancelStay}
      tone="danger"
      onConfirm={() => {
        unsaved.clearAllDirty();
        blocker.proceed();
      }}
    />
  );
}

/**
 * Shared activation/deactivation state machine reused by Zones and Places
 * (single idempotent command, retry after uncertainty, and error banner).
 */
export function useCatalogActivationToggle<TRecord extends { id: string }>(options: {
  executeToggle: (record: TRecord, nextActive: boolean, operationId: string) => Promise<TRecord>;
  activeOf: (record: TRecord) => boolean;
  onSuccess: (updated: TRecord) => void;
  onError?: (error: unknown) => void;
}) {
  const { executeToggle, activeOf, onSuccess, onError } = options;
  const [target, setTarget] = useState<TRecord | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const command = useIdempotentCommand<{ record: TRecord; nextActive: boolean }, TRecord>(
    (payload, operationId) => executeToggle(payload.record, payload.nextActive, operationId),
  );

  function requestToggle(record: TRecord) {
    setErrorMessage("");
    setTarget(record);
  }

  /** Without a dialog the record is given here, instead of the one that was asked about. */
  async function confirmToggle(record: TRecord | null = target) {
    if (!record) return;
    setErrorMessage("");
    try {
      const outcome = await command.submit({
        record,
        nextActive: !activeOf(record),
      });
      if (outcome.status === "succeeded") {
        setTarget(null);
        onSuccess(outcome.result);
      }
    } catch (error) {
      setTarget(null);
      if (!isUncertainWriteOutcome(error)) {
        setErrorMessage(error instanceof Error ? error.message : es.catalog.errors.unknownFailure);
        onError?.(error);
      }
    }
  }

  async function retryToggle() {
    setErrorMessage("");
    try {
      const outcome = await command.retryOriginal();
      if (outcome && outcome.status === "succeeded") {
        onSuccess(outcome.result);
      }
    } catch (error) {
      if (!isUncertainWriteOutcome(error)) {
        setErrorMessage(error instanceof Error ? error.message : es.catalog.errors.unknownFailure);
        onError?.(error);
      }
    }
  }

  return {
    target,
    setTarget,
    errorMessage,
    command,
    requestToggle,
    confirmToggle,
    retryToggle,
  };
}

export function CatalogActivationConfirmDialog<TRecord extends { id: string; active: boolean }>({
  toggle,
  title,
  description,
  confirmLabel,
}: {
  toggle: ReturnType<typeof useCatalogActivationToggle<TRecord>>;
  title: (record: TRecord) => string;
  description: (record: TRecord) => string;
  confirmLabel: (record: TRecord) => string;
}) {
  if (!toggle.target) return null;
  const target = toggle.target;
  return (
    <ConfirmDialog
      open={Boolean(toggle.target)}
      onOpenChange={(open) => {
        if (!open && !toggle.command.pending) {
          toggle.setTarget(null);
        }
      }}
      title={title(target)}
      description={description(target)}
      confirmLabel={confirmLabel(target)}
      cancelLabel={es.catalog.actions.cancelForm}
      tone={target.active ? "danger" : "default"}
      pending={toggle.command.pending}
      onConfirm={() => void toggle.confirmToggle()}
    />
  );
}

/**
 * Shared editor frame for Zones and Places: wires 409 latest-version fetch +
 * comparison table, reload latest handler, and 409 catalog_duplicate navigation.
 */
export function CatalogEditorSection<
  TFieldValues extends FieldValues,
  TRecord extends { id: string; revision: number },
  TCommandPayload = TFieldValues,
>({
  heading,
  mode,
  editingRecord,
  controller,
  errorFallback,
  fetchLatest,
  buildConflictComparison,
  onReloadRecord,
  onOpenExisting,
  extraFeedback,
  focusHeadingOnMount = false,
  children,
}: {
  heading: string;
  mode: "create" | "edit";
  editingRecord: TRecord | null;
  controller: ServerValidatedFormController<TFieldValues, TRecord, TCommandPayload>;
  errorFallback: string;
  fetchLatest: (id: string, signal?: AbortSignal) => Promise<TRecord>;
  buildConflictComparison: (serverRecord: TRecord) => readonly ConflictFieldComparison[];
  onReloadRecord: (fresh: TRecord) => void;
  onOpenExisting?: (existingId: string) => Promise<void>;
  extraFeedback?: ReactNode;
  /** Takes the user to the editor, which opens above the list that launched it. */
  focusHeadingOnMount?: boolean;
  children: (state: { disabling: boolean }) => ReactNode;
}) {
  const [reloadError, setReloadError] = useState("");
  const [reloading, setReloading] = useState(false);
  const [openingExisting, setOpeningExisting] = useState(false);
  const [serverSnapshot, setServerSnapshot] = useState<TRecord | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverError, setServerError] = useState("");

  const { conflict, duplicateExistingId, pending } = controller;
  const fetchLatestRef = useRef(fetchLatest);
  fetchLatestRef.current = fetchLatest;

  const editingRecordId = editingRecord?.id;
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (focusHeadingOnMount) headingRef.current?.focus();
  }, [focusHeadingOnMount]);

  useEffect(() => {
    if (!conflict || mode !== "edit" || !editingRecordId) {
      setServerSnapshot(null);
      setServerError("");
      setServerLoading(false);
      return;
    }
    const abort = new AbortController();
    setServerLoading(true);
    setServerError("");
    void fetchLatestRef
      .current(editingRecordId, abort.signal)
      .then((fresh) => {
        if (!abort.signal.aborted) {
          setServerSnapshot(fresh);
          setServerLoading(false);
        }
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          setServerError(es.patterns.conflict.comparisonUnavailable);
          setServerLoading(false);
        }
      });
    return () => {
      abort.abort();
    };
  }, [conflict, editingRecordId, mode]);

  const conflictComparison =
    conflict && serverSnapshot ? buildConflictComparison(serverSnapshot) : undefined;

  async function handleReloadLatest() {
    if (!editingRecord) return;
    setReloadError("");
    setReloading(true);
    try {
      const fresh = serverSnapshot ?? (await fetchLatest(editingRecord.id));
      onReloadRecord(fresh);
    } catch (error) {
      setReloadError(error instanceof Error ? error.message : errorFallback);
    } finally {
      setReloading(false);
    }
  }

  async function handleOpenExisting() {
    if (!duplicateExistingId || !onOpenExisting) return;
    setReloadError("");
    setOpeningExisting(true);
    try {
      await onOpenExisting(duplicateExistingId);
    } catch (error) {
      setReloadError(error instanceof Error ? error.message : errorFallback);
    } finally {
      setOpeningExisting(false);
    }
  }

  return (
    <section className="editor catalog-editor" aria-label={heading}>
      <div className="catalog-editor-header">
        <h2 ref={headingRef} tabIndex={focusHeadingOnMount ? -1 : undefined}>
          {heading}
        </h2>
      </div>

      {reloadError && (
        <p className="error" role="alert">
          {reloadError}
        </p>
      )}

      <ValidatedForm
        controller={controller}
        conflictCurrentRevision={serverSnapshot?.revision}
        conflictComparison={conflictComparison}
        conflictComparisonLoading={serverLoading}
        conflictComparisonError={serverError || undefined}
        onReloadLatest={
          mode === "edit" && editingRecord ? () => void handleReloadLatest() : undefined
        }
        extraFeedback={
          <>
            {duplicateExistingId && (
              <div className="conflict-banner" role="alert">
                <div className="conflict-banner-body">
                  <div>
                    <p className="state-title">{es.catalog.errors.duplicateTitle}</p>
                    <p>{es.catalog.errors.duplicateDescription}</p>
                  </div>
                </div>
                {onOpenExisting && (
                  <div className="actions">
                    <Button
                      variant="primary"
                      disabled={openingExisting}
                      onClick={() => void handleOpenExisting()}
                    >
                      <ExternalLink aria-hidden="true" />
                      {es.catalog.actions.openExisting}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {extraFeedback}
          </>
        }
      >
        {children({ disabling: pending || reloading })}
      </ValidatedForm>
    </section>
  );
}
