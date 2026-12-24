import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  Reservation,
  ReservationChange,
  ReservationSnapshot,
  ReservationsApi,
} from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import {
  formatReservationChangeSummary,
  type ReservationConflictComparisonResolvers,
} from "./reservation-helpers";
import {
  buildReservationRestoreComparison,
  canRestoreReservations,
  RESTORE_REASON_REQUIRED,
  reservationSummaryComparison,
  restoreActionErrorMessage,
} from "./reservation-lifecycle";

const copy = es.reservations.restore;
const reasonFields: ReadonlySet<"reason"> = new Set(["reason"]);

type RestoreCommand = {
  expected_revision: number;
  source_revision: number;
  reason?: string;
};

function ReservationRestoreDialog({
  reservation,
  entry,
  resolvers,
  reservationsApi,
  membership,
  csrfToken,
  onClose,
  onCompleted,
  onStale,
  onCloseAutoFocus,
}: {
  reservation: Reservation;
  entry: ReservationChange;
  resolvers: ReservationConflictComparisonResolvers;
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
  onClose: () => void;
  onCompleted: (saved: Reservation, sourceRevision: number) => void;
  onStale: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const [base, setBase] = useState(reservation);
  const [server, setServer] = useState<Reservation | null>(null);
  const [serverError, setServerError] = useState("");
  const [offerEdit, setOfferEdit] = useState(false);
  const [rejected, setRejected] = useState(false);
  const reasonId = useId();
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const comparisonRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const sourceRevision = entry.after.revision;
  const canEdit = canRestoreReservations(membership);

  const mutation = useMutation({
    mutationFn: ({ command, operationId }: { command: RestoreCommand; operationId: string }) =>
      reservationsApi.restoreReservation(membership, csrfToken, base.id, {
        operation_id: operationId,
        ...command,
      }),
  });

  const controller = useServerValidatedForm<{ reason: string }, Reservation, RestoreCommand>({
    defaultValues: { reason: "" },
    allowedFields: reasonFields,
    expectedRevision: base.revision,
    prepareCommandPayload: ({ reason }) => {
      const clean = reason.trim();
      const message =
        RESTORE_REASON_REQUIRED && !clean
          ? copy.reasonMissing
          : clean.length > 500
            ? copy.reasonTooLong
            : null;
      if (message) {
        reasonRef.current?.focus();
        throw new ApiRequestError(422, "validation_failed", message, {
          fieldErrors: { reason: message },
          uncertain: false,
        });
      }
      setOfferEdit(false);
      setRejected(false);
      return {
        expected_revision: base.revision,
        source_revision: sourceRevision,
        ...(clean ? { reason: clean } : {}),
      };
    },
    onSubmitCommand: async (command, operationId) => {
      try {
        return await mutation.mutateAsync({ command, operationId });
      } catch (error) {
        if (!(error instanceof ApiRequestError)) throw error;
        const mapped = restoreActionErrorMessage(error);
        if (!mapped) throw error;
        if (
          error.code === "reservation_cancelled" ||
          error.code === "invalid_restore_source" ||
          error.code === "service_in_progress"
        ) {
          onStale();
        }
        setOfferEdit(mapped.offerEdit);
        setRejected(mapped.terminal);
        throw new ApiRequestError(error.status, error.code, mapped.message, { uncertain: false });
      }
    },
    onSuccess: (saved) => onCompleted(saved, sourceRevision),
  });

  const {
    form: {
      register,
      formState: { errors },
    },
    pending,
    conflict,
    uncertain,
  } = controller;

  const latest = useRef({ reservationsApi, membership, onStale });
  latest.current = { reservationsApi, membership, onStale };
  const reservationId = base.id;
  useEffect(() => {
    if (!conflict) return;
    const abort = new AbortController();
    const { reservationsApi: api, membership: actor, onStale: refresh } = latest.current;
    setServer(null);
    setServerError("");
    refresh();
    api
      .getReservation(actor, reservationId, abort.signal)
      .then((fresh) => {
        if (!abort.signal.aborted) setServer(fresh);
      })
      .catch(() => {
        if (!abort.signal.aborted) setServerError(es.reservations.errors.loadDetailFailed);
      });
    return () => abort.abort();
  }, [conflict, reservationId]);

  // Disabling the submit button drops focus: return it to whatever explains the outcome.
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && !pending && !bodyRef.current?.contains(document.activeElement)) {
      bodyRef.current
        ?.querySelector<HTMLElement>(".form-error-summary, .conflict-banner button, textarea")
        ?.focus();
    }
    wasPending.current = pending;
  }, [pending]);

  const comparison = useMemo(
    () => buildReservationRestoreComparison(base, entry.after, resolvers),
    [base, entry.after, resolvers],
  );
  const summaryLines = useMemo(
    () =>
      formatReservationChangeSummary(
        {
          ...entry,
          before: base as ReservationSnapshot,
          after: entry.after,
          restored_from_revision: null,
          reason: null,
        },
        resolvers,
      ),
    [base, entry, resolvers],
  );

  const outdated = server !== null && server.status === "cancelled";
  const reasonField = register("reason");
  const close = () => {
    if (uncertain) onStale();
    onClose();
  };

  return (
    <FormDialog
      open
      wide
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={copy.dialogTitle(base.code, sourceRevision)}
      description={copy.dialogDescription}
      pending={pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        comparisonRef.current?.focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div ref={bodyRef} className="story-stack">
        <div className="restore-notice" role="note">
          <p>{copy.notices.general}</p>
          {base.status === "suspended" && <p>{copy.notices.suspended}</p>}
        </div>

        {summaryLines.length > 0 && (
          <div className="restore-summary">
            <p className="state-title">{copy.summaryHeading}</p>
            <ul className="catalog-change-list">
              {(() => {
                const seenCounts = new Map<string, number>();
                return summaryLines.map((line) => {
                  const occurrence = seenCounts.get(line) ?? 0;
                  seenCounts.set(line, occurrence + 1);
                  return <li key={`${line}#${occurrence}`}>{line}</li>;
                });
              })()}
            </ul>
          </div>
        )}

        <section
          ref={comparisonRef}
          className="table-scroll conflict-comparison"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: Scrollable comparison tables require a keyboard stop when overflowing horizontally or receiving initial modal focus.
          tabIndex={0}
          aria-label={copy.comparisonTitle}
        >
          <table className="dense-table data-table-responsive">
            <thead>
              <tr>
                <th scope="col">{es.patterns.conflict.fieldColumn}</th>
                <th scope="col">{copy.currentColumn(base.revision)}</th>
                <th scope="col">{copy.targetColumn(sourceRevision)}</th>
              </tr>
            </thead>
            <tbody>
              {comparison.map((row) => (
                <tr
                  key={row.label}
                  className={row.serverValue !== row.draftValue ? "restore-diff-row" : undefined}
                >
                  <th scope="row" data-label={es.patterns.conflict.fieldColumn}>
                    {row.label}
                  </th>
                  <td data-label={copy.currentColumn(base.revision)}>{row.serverValue}</td>
                  <td data-label={copy.targetColumn(sourceRevision)}>{row.draftValue}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <ValidatedForm
          controller={controller}
          conflictTitle={copy.conflictTitle}
          conflictDescription={outdated ? copy.cancelledNotice : copy.conflictDescription}
          conflictCurrentRevision={server?.revision}
          conflictComparison={server ? reservationSummaryComparison(server, base) : undefined}
          conflictComparisonLoading={!server && !serverError}
          conflictComparisonError={serverError || undefined}
          conflictDraftColumnLabel={es.reservations.lifecycle.conflictInitialColumn}
          conflictReloadLabel={copy.conflictAdopt}
          onReloadLatest={
            server && !outdated
              ? () => {
                  setBase(server);
                  setServer(null);
                  setOfferEdit(false);
                  setRejected(false);
                  controller.dismissConflict();
                  reasonRef.current?.focus();
                }
              : undefined
          }
          className="story-stack"
        >
          <div className="field">
            <label htmlFor={reasonId}>
              {RESTORE_REASON_REQUIRED ? copy.reasonRequired : copy.reasonOptional}
            </label>
            <textarea
              id={reasonId}
              className="input"
              rows={3}
              maxLength={500}
              disabled={pending || outdated || rejected}
              aria-required={RESTORE_REASON_REQUIRED || undefined}
              aria-invalid={errors.reason ? "true" : undefined}
              aria-describedby={`${reasonId}-hint${errors.reason ? ` ${reasonId}-error` : ""}`}
              {...reasonField}
              ref={(node) => {
                reasonField.ref(node);
                reasonRef.current = node;
              }}
            />
            <p id={`${reasonId}-hint`} className="help">
              {copy.reasonHint}
            </p>
            {errors.reason && (
              <p id={`${reasonId}-error`} className="field-error" role="alert">
                {errors.reason.message}
              </p>
            )}
          </div>
          <div className="actions dialog-actions">
            <Button onClick={close} disabled={pending}>
              {copy.back}
            </Button>
            {offerEdit && canEdit && !outdated && base.status !== "cancelled" && (
              <Link
                to="/app/reservaciones/$reservationId/editar"
                params={{ reservationId: base.id }}
                className="button-link"
                onClick={onClose}
              >
                {copy.goToEdit}
              </Link>
            )}
            {!outdated && !rejected && (
              <Button type="submit" variant="primary" pending={pending} pendingLabel={copy.working}>
                {copy.confirm}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}

/** Opens the restore-version comparison dialog, announces completion and restores focus on close. */
export function useReservationRestoreDialog({
  reservationsApi,
  membership,
  csrfToken,
  headingRef,
}: {
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const [request, setRequest] = useState<{
    reservation: Reservation;
    entry: ReservationChange;
    resolvers: ReservationConflictComparisonResolvers;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const requestRestore = (
    reservation: Reservation,
    entry: ReservationChange,
    resolvers: ReservationConflictComparisonResolvers,
    trigger: HTMLElement,
  ) => {
    triggerRef.current = trigger;
    setNotice("");
    setRequest({ reservation, entry, resolvers });
  };

  const refresh = () => {
    for (const scope of ["reservations", "operations"]) {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, scope) });
    }
  };

  return {
    requestRestore,
    notice: notice && (
      <p className="status lab-notice" role="status" ref={noticeRef} tabIndex={-1}>
        {notice}
      </p>
    ),
    dialog: request && (
      <ReservationRestoreDialog
        reservation={request.reservation}
        entry={request.entry}
        resolvers={request.resolvers}
        reservationsApi={reservationsApi}
        membership={membership}
        csrfToken={csrfToken}
        onClose={() => setRequest(null)}
        onStale={refresh}
        onCompleted={(saved, sourceRevision) => {
          setNotice(copy.restoredNotice(saved.code, sourceRevision, saved.revision));
          setRequest(null);
          queryClient.setQueryData(
            scopedQueryKey(membership, "reservations", "detail", saved.id),
            saved,
          );
          refresh();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const trigger = triggerRef.current;
          (noticeRef.current ?? (trigger?.isConnected ? trigger : headingRef?.current))?.focus();
        }}
      />
    ),
  };
}
