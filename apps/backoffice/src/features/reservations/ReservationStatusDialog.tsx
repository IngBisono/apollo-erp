import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { Reservation, ReservationsApi } from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import type { RequestStatusAction } from "./ReservationStatusActions";
import {
  type ReservationStatusAction,
  reservationSummaryComparison,
  statusActionApplies,
  statusActionErrorMessage,
} from "./reservation-lifecycle";

const copy = es.reservations.lifecycle;
const reasonFields: ReadonlySet<"reason"> = new Set(["reason"]);

type StatusCommand = { expected_revision: number; reason?: string };

function ReservationStatusDialog({
  action,
  reservation,
  reservationsApi,
  membership,
  csrfToken,
  onClose,
  onCompleted,
  onStale,
  onCloseAutoFocus,
}: {
  action: ReservationStatusAction;
  reservation: Reservation;
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
  onClose: () => void;
  onCompleted: (saved: Reservation) => void;
  onStale: () => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const [base, setBase] = useState(reservation);
  const [server, setServer] = useState<Reservation | null>(null);
  const [serverError, setServerError] = useState("");
  const [rejected, setRejected] = useState(false);
  const reasonId = useId();
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const required = action === "cancel";

  const mutation = useMutation({
    mutationFn: ({ command, operationId }: { command: StatusCommand; operationId: string }) =>
      action === "cancel"
        ? reservationsApi.cancelReservation(membership, csrfToken, base.id, {
            operation_id: operationId,
            ...command,
            reason: command.reason ?? "",
          })
        : reservationsApi.suspendReservation(membership, csrfToken, base.id, {
            operation_id: operationId,
            ...command,
          }),
  });

  const controller = useServerValidatedForm<{ reason: string }, Reservation, StatusCommand>({
    defaultValues: { reason: "" },
    allowedFields: reasonFields,
    expectedRevision: base.revision,
    prepareCommandPayload: ({ reason }) => {
      const clean = reason.trim();
      const message =
        required && !clean ? copy.reasonMissing : clean.length > 500 ? copy.reasonTooLong : null;
      if (message) {
        reasonRef.current?.focus();
        throw new ApiRequestError(422, "validation_failed", message, {
          fieldErrors: { reason: message },
          uncertain: false,
        });
      }
      return { expected_revision: base.revision, ...(clean ? { reason: clean } : {}) };
    },
    onSubmitCommand: async (command, operationId) => {
      try {
        return await mutation.mutateAsync({ command, operationId });
      } catch (error) {
        const message =
          error instanceof ApiRequestError ? statusActionErrorMessage(action, error) : null;
        if (!(error instanceof ApiRequestError) || !message) throw error;
        // The status shown behind the dialog is out of date.
        if (error.code !== "service_in_progress") onStale();
        setRejected(true);
        throw new ApiRequestError(409, error.code, message, { uncertain: false });
      }
    },
    onSuccess: onCompleted,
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

  const outdated = server !== null && !statusActionApplies(action, server.status);
  const reasonField = register("reason");
  const close = () => {
    // An unconfirmed attempt may have been applied.
    if (uncertain) onStale();
    onClose();
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={action === "suspend" ? copy.suspendTitle(base.code) : copy.cancelTitle(base.code)}
      description={action === "suspend" ? copy.suspendDescription : copy.cancelDescription}
      pending={pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        reasonRef.current?.focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div ref={bodyRef}>
        <ValidatedForm
          controller={controller}
          conflictTitle={copy.conflictTitle}
          conflictDescription={
            outdated
              ? copy.notApplicable(es.reservations.statusNames[server.status])
              : copy.conflictDescription
          }
          conflictCurrentRevision={server?.revision}
          conflictComparison={server ? reservationSummaryComparison(server, base) : undefined}
          conflictComparisonLoading={!server && !serverError}
          conflictComparisonError={serverError || undefined}
          conflictDraftColumnLabel={copy.conflictInitialColumn}
          conflictReloadLabel={copy.conflictAdopt}
          onReloadLatest={
            server && !outdated
              ? () => {
                  setBase(server);
                  setServer(null);
                  controller.dismissConflict();
                  reasonRef.current?.focus();
                }
              : undefined
          }
          className="story-stack"
        >
          <div className="field">
            <label htmlFor={reasonId}>{required ? copy.reasonRequired : copy.reasonOptional}</label>
            <textarea
              id={reasonId}
              className="input"
              rows={3}
              maxLength={500}
              disabled={pending}
              aria-required={required}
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
            {!outdated && !rejected && (
              <Button
                type="submit"
                variant={action === "suspend" ? "primary" : "default"}
                className={action === "cancel" ? "danger" : undefined}
                pending={pending}
                pendingLabel={copy.working}
              >
                {action === "suspend" ? copy.suspend : copy.cancel}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}

/** Opens the suspend and cancel dialogs, announces the result and returns focus on close. */
export function useReservationStatusDialog({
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
    action: ReservationStatusAction;
    reservation: Reservation;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const requestAction: RequestStatusAction = (action, reservation, trigger) => {
    triggerRef.current = trigger;
    setNotice("");
    setRequest({ action, reservation });
  };
  const refresh = () => {
    for (const scope of ["reservations", "operations"]) {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, scope) });
    }
  };

  return {
    requestAction,
    clearNotice: () => setNotice(""),
    notice: notice && (
      <p className="status lab-notice" role="status" ref={noticeRef} tabIndex={-1}>
        {notice}
      </p>
    ),
    dialog: request && (
      <ReservationStatusDialog
        action={request.action}
        reservation={request.reservation}
        reservationsApi={reservationsApi}
        membership={membership}
        csrfToken={csrfToken}
        onClose={() => setRequest(null)}
        onStale={refresh}
        onCompleted={(saved) => {
          setNotice(
            request.action === "suspend"
              ? copy.suspendedNotice(saved.code)
              : copy.cancelledNotice(saved.code),
          );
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
