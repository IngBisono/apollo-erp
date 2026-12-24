import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  OperationRegularizationInput,
  OperationsApi,
  OperationTransferService,
  OperationUnplannedService,
} from "../../api/operations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError, isRevisionConflictError } from "../../lib/server-errors";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import {
  formatOperationDateHeading,
  formatOperationDateTime,
  formatOperationExecutionStatus,
  formatOperationServiceCode,
  formatOperationTime,
  validateReasonDraft,
} from "./operations-helpers";
import { type RegularizationAction, regularizationActions } from "./unplanned-helpers";
import { useErrorFocus } from "./use-error-focus";

const copy = es.operations.unplanned;
const texts = copy.dialogs;

type Values = { reason: string; resolution: string; route_id: string };
// `Omit` alone would merge the variants of the union.
type WithoutOperationId<T> = T extends unknown ? Omit<T, "operation_id"> : never;
type CommandBody = WithoutOperationId<OperationRegularizationInput>;

const allowedFields = new Set<keyof Values>(["reason", "resolution", "route_id"]);

function failure(status: number, code: string, message: string, field?: keyof Values) {
  return new ApiRequestError(status, code, message, {
    fieldErrors: field ? { [field]: message } : undefined,
    uncertain: false,
  });
}

const MAX_CANDIDATE_PAGES = 20;

type LoadedCandidates = {
  readonly items: readonly OperationTransferService[];
  readonly partial: boolean;
};

/** Every reservation transfer of that date whose own mission nobody has worked on, capped at 20 pages. */
async function loadCandidates(
  operationsApi: OperationsApi,
  membership: Membership,
  date: string,
  signal: AbortSignal,
): Promise<LoadedCandidates> {
  const byRoute = new Map<string, OperationTransferService>();
  for (let page = 1; page <= MAX_CANDIDATE_PAGES; page += 1) {
    const result = await operationsApi.listServices(
      membership,
      {
        date,
        type: "transfer",
        planning_status: "unassigned",
        execution_status: "pending",
        page,
      },
      signal,
    );
    for (const service of result.data) {
      if (service.type === "transfer" && service.origin === "reservation" && !service.closed) {
        byRoute.set(service.route_id, service);
      }
    }
    if (!result.has_more) {
      return { items: [...byRoute.values()], partial: false };
    }
  }
  return { items: [...byRoute.values()], partial: true };
}

function buildComparison(server: OperationUnplannedService, seen: OperationUnplannedService) {
  const rows = [
    {
      label: copy.statusLabel,
      read: (item: OperationUnplannedService) =>
        copy.statuses[item.unplanned.regularization.status],
    },
    {
      label: copy.detail.resolutionLabel,
      read: (item: OperationUnplannedService) =>
        item.unplanned.regularization.resolution ?? es.operations.detail.emptyValue,
    },
    { label: copy.detail.reservationLabel, read: formatOperationServiceCode },
    {
      label: es.operations.detail.executionLabel,
      read: (item: OperationUnplannedService) =>
        item.closed ? es.operations.retired : formatOperationExecutionStatus(item.execution_status),
    },
  ];
  return rows
    .map(({ label, read }) => ({ label, serverValue: read(server), draftValue: read(seen) }))
    .filter((row) => row.serverValue !== row.draftValue);
}

export function RegularizationDialog({
  action,
  initialService,
  operationsApi,
  membership,
  csrfToken,
  onClose,
  onCompleted,
  onCloseAutoFocus,
}: {
  action: RegularizationAction;
  initialService: OperationUnplannedService;
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  onClose: () => void;
  onCompleted: (updated: OperationUnplannedService) => void;
  onCloseAutoFocus: (event: Event) => void;
}) {
  const queryClient = useQueryClient();
  // What the person decided on: a background refresh must not change it under them.
  const [base, setBase] = useState(initialService);
  const [latest, setLatest] = useState<OperationUnplannedService | null>(null);
  const [loadingLatest, setLoadingLatest] = useState(false);
  const [reloadError, setReloadError] = useState("");
  const reasonId = useId();
  const resolutionId = useId();
  const routeErrorId = useId();
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const linking = action === "link";
  const { declared, regularization } = base.unplanned;
  const applicable = regularizationActions(base).includes(action);

  const candidatesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "link-candidates", base.business_date),
    queryFn: ({ signal }) => loadCandidates(operationsApi, membership, base.business_date, signal),
    enabled: linking,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  const candidates = candidatesQuery.data?.items ?? [];
  const partialCandidates = Boolean(candidatesQuery.data?.partial);

  const reloadService = async () => {
    if (loadingLatest) return;
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
    setLoadingLatest(true);
    setReloadError("");
    try {
      const fresh = await operationsApi.getService(membership, base.id);
      if (fresh.type === "transfer" && fresh.unplanned) {
        setLatest(fresh);
      } else {
        setLatest(null);
        setReloadError(texts.conflictReloadFailed);
      }
    } catch {
      setLatest(null);
      setReloadError(texts.conflictReloadFailed);
    } finally {
      setLoadingLatest(false);
    }
  };

  /** Turns each refusal into words for this action; the draft always stays in the form. */
  const explain = async (error: unknown): Promise<unknown> => {
    if (isRevisionConflictError(error)) {
      await reloadService();
      return error;
    }
    if (!(error instanceof ApiRequestError) || error.uncertain) return error;
    if (error.code === "route_not_linkable" || error.code === "route_date_mismatch") {
      form.setValue("route_id", "");
      void candidatesQuery.refetch();
      const message =
        error.code === "route_not_linkable" ? texts.routeNotLinkable : texts.routeDateMismatch;
      return failure(409, error.code, message, "route_id");
    }
    if (error.code === "invalid_transition") {
      await reloadService();
      return failure(
        409,
        error.code,
        action === "undo" ? texts.undoInvalid : texts.invalidTransition,
      );
    }
    if (error.status === 403) {
      return failure(403, error.code, action === "undo" ? texts.undoForbidden : texts.forbidden);
    }
    if (error.status === 404) {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
      return failure(404, error.code, es.operations.dialogs.notInBranch404);
    }
    if (error.status === 422 && linking && !error.fieldErrors) {
      form.setValue("route_id", "");
      void candidatesQuery.refetch();
      return failure(422, error.code, texts.routeUnknown, "route_id");
    }
    return error;
  };

  const controller = useServerValidatedForm<Values, OperationUnplannedService, CommandBody>({
    defaultValues: { reason: "", resolution: "", route_id: "" },
    allowedFields,
    expectedRevision: regularization.revision,
    prepareCommandPayload: (values) => {
      const fieldErrors: Record<string, string> = {};
      const reason = validateReasonDraft(values.reason, true);
      const resolution = values.resolution.trim();
      if (reason.error) fieldErrors.reason = reason.error;
      if (action === "reject" && (!resolution || resolution.length > 500)) {
        fieldErrors.resolution = texts.resolutionRequired;
      }
      if (linking && !candidates.some((route) => route.route_id === values.route_id)) {
        fieldErrors.route_id = texts.routeRequired;
      }
      if (Object.keys(fieldErrors).length > 0) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors,
          uncertain: false,
        });
      }
      const common = {
        expected_revision: regularization.revision,
        reason: reason.reason ?? "",
      };
      if (linking) {
        return { ...common, target_status: "regularized", route_id: values.route_id };
      }
      return action === "reject"
        ? { ...common, target_status: "rejected", resolution }
        : { ...common, target_status: "investigating" };
    },
    onSubmitCommand: async (body, operationId) => {
      setLatest(null);
      setReloadError("");
      try {
        return await operationsApi.regularizeUnplannedService(membership, csrfToken, base.id, {
          operation_id: operationId,
          ...body,
        });
      } catch (error) {
        throw await explain(error);
      }
    },
    onSuccess: onCompleted,
  });
  const { form, pending } = controller;
  const { errors, submitCount } = form.formState;
  const containerRef = useErrorFocus<HTMLDivElement>(submitCount);
  const reasonField = form.register("reason");
  const close = () => {
    // The change may have been saved even though nobody saw the answer.
    if (controller.uncertain) {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
    }
    onClose();
  };

  const reasonBlock = (
    <div className="field">
      <label htmlFor={reasonId}>{es.operations.dialogs.reasonLabel} *</label>
      <textarea
        id={reasonId}
        className="input"
        rows={3}
        maxLength={500}
        disabled={pending}
        aria-required="true"
        aria-invalid={errors.reason ? "true" : undefined}
        aria-describedby={`${reasonId}-hint${errors.reason ? ` ${reasonId}-error` : ""}`}
        {...reasonField}
        ref={(node) => {
          reasonField.ref(node);
          reasonRef.current = node;
        }}
      />
      <p id={`${reasonId}-hint`} className="help">
        {es.operations.dialogs.reasonHint}
      </p>
      {errors.reason && (
        <p id={`${reasonId}-error`} className="field-error" role="alert">
          {errors.reason.message}
        </p>
      )}
    </div>
  );

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={texts.titles[action]}
      description={texts.descriptions[action]}
      pending={pending}
      wide={linking}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        // The route list comes first and may still be loading: start at the dialog itself.
        (linking ? (event.currentTarget as HTMLElement) : reasonRef.current)?.focus();
      }}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <div ref={containerRef}>
        <ValidatedForm
          controller={controller}
          className="story-stack"
          conflictTitle={texts.conflictTitle}
          conflictDescription={texts.conflictDescription}
          conflictReloadLabel={
            latest ? es.operations.dialogs.applyLatestRevision : es.catalog.actions.retry
          }
          conflictCurrentRevision={latest?.unplanned.regularization.revision}
          conflictComparison={latest ? buildComparison(latest, base) : undefined}
          conflictComparisonLoading={loadingLatest}
          conflictComparisonError={reloadError || undefined}
          conflictDraftColumnLabel={es.operations.dialogs.conflictInitialColumn}
          onReloadLatest={
            latest
              ? () => {
                  setBase(latest);
                  setLatest(null);
                  setReloadError("");
                  controller.dismissConflict();
                  reasonRef.current?.focus();
                }
              : reloadError
                ? () => void reloadService()
                : undefined
          }
        >
          {!applicable && (
            <p className="status lab-notice" role="status">
              {texts.notApplicable(copy.statuses[regularization.status])}
            </p>
          )}

          {linking && (
            <div className="reservation-detail-grid">
              <section aria-labelledby={`${routeErrorId}-declared`}>
                <h3 id={`${routeErrorId}-declared`}>{copy.detail.declaredHeading}</h3>
                <dl className="context-details">
                  <dt>{es.reservations.routes.lead}</dt>
                  <dd>{declared.lead_name}</dd>
                  <dt>{es.operations.detail.scheduledAtLabel}</dt>
                  <dd>{formatOperationDateTime(declared.scheduled_at)}</dd>
                  <dt>{es.operations.columns.route}</dt>
                  <dd>
                    {declared.origin_name ?? es.reservations.unavailableLabel} →{" "}
                    {declared.destination_name ?? es.reservations.unavailableLabel}
                  </dd>
                  <dt>{es.operations.columns.passengers}</dt>
                  <dd>
                    {formatPassengersCompact(declared.adults, declared.children, declared.infants)}
                  </dd>
                </dl>
              </section>
              <fieldset
                className="rate-options-box"
                disabled={pending}
                data-invalid={errors.route_id ? "true" : undefined}
                aria-describedby={errors.route_id ? routeErrorId : undefined}
              >
                <legend>
                  {texts.candidatesLegend(formatOperationDateHeading(base.business_date))}
                </legend>
                {errors.route_id && (
                  <p id={routeErrorId} className="field-error" role="alert">
                    {errors.route_id.message}
                  </p>
                )}
                {candidatesQuery.isPending ? (
                  <StatePanel kind="loading" title={texts.candidatesLoading} />
                ) : candidatesQuery.isError ? (
                  <StatePanel
                    kind="error"
                    title={texts.candidatesError}
                    description={candidatesQuery.error.message}
                    onRetry={() => void candidatesQuery.refetch()}
                  />
                ) : candidates.length === 0 ? (
                  <>
                    {partialCandidates && (
                      <p className="status lab-notice" role="status">
                        {texts.candidatesPartialNotice(MAX_CANDIDATE_PAGES)}
                      </p>
                    )}
                    <StatePanel
                      kind="empty"
                      title={texts.candidatesEmptyTitle}
                      description={texts.candidatesEmptyDescription}
                    />
                    <div className="actions">
                      <Button
                        pending={candidatesQuery.isFetching}
                        onClick={() => void candidatesQuery.refetch()}
                      >
                        {texts.candidatesRefresh}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    {partialCandidates && (
                      <p className="status lab-notice" role="status">
                        {texts.candidatesPartialNotice(MAX_CANDIDATE_PAGES)}
                      </p>
                    )}
                    {candidates.map((route) => (
                      <label key={route.route_id} className="rate-option-card">
                        <input type="radio" value={route.route_id} {...form.register("route_id")} />
                        <span>
                          <strong>
                            {route.code} · {route.holder_name}
                          </strong>
                          <span className="rate-option-terms">
                            {formatOperationTime(route.scheduled_at)} ·{" "}
                            {formatPassengersCompact(route.adults, route.children, route.infants)}
                          </span>
                          <span className="rate-option-terms">
                            {route.origin_name ?? es.reservations.unavailableLabel} →{" "}
                            {route.destination_name ?? es.reservations.unavailableLabel}
                          </span>
                        </span>
                      </label>
                    ))}
                  </>
                )}
              </fieldset>
            </div>
          )}

          {action === "reject" && (
            <div className="field">
              <label htmlFor={resolutionId}>{texts.resolutionLabel} *</label>
              <textarea
                id={resolutionId}
                className="input"
                rows={3}
                maxLength={500}
                disabled={pending}
                aria-required="true"
                aria-invalid={errors.resolution ? "true" : undefined}
                aria-describedby={`${resolutionId}-hint${errors.resolution ? ` ${resolutionId}-error` : ""}`}
                {...form.register("resolution")}
              />
              <p id={`${resolutionId}-hint`} className="help">
                {texts.resolutionHint}
              </p>
              {errors.resolution && (
                <p id={`${resolutionId}-error`} className="field-error" role="alert">
                  {errors.resolution.message}
                </p>
              )}
            </div>
          )}

          {reasonBlock}

          <div className="actions dialog-actions">
            <Button onClick={close} disabled={pending}>
              {es.patterns.dialog.defaultCancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={!applicable || (linking && candidates.length === 0)}
              pending={pending}
              pendingLabel={es.patterns.dialog.defaultPending}
            >
              {copy.actions[action]}
            </Button>
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}
