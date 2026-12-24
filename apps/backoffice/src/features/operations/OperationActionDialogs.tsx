import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type {
  OperationExecutionStatus,
  OperationService,
  OperationSupplier,
  OperationsApi,
  OperationTransferService,
} from "../../api/operations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { FormField } from "../../components/FormField";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import {
  ApiRequestError,
  isOperationInvalidTransitionError,
  isRevisionConflictError,
} from "../../lib/server-errors";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import {
  type AssignCommandBody,
  type AssignFormValues,
  buildAssignCommandBody,
  buildRouteReviewCommandBody,
  buildTransitionCommandBody,
  buildUnassignCommandBody,
  findPendingRouteChangeEvent,
  formatOperationAssignmentSummary,
  formatOperationChangedFields,
  formatOperationDateHeading,
  formatOperationDateTime,
  formatOperationExcursionPickupSummary,
  formatOperationExecutionStatus,
  formatOperationModeSummary,
  formatOperationPlanningStatus,
  formatOperationTime,
  type ReasonFormValues,
  validateAssignDraft,
  validateReasonDraft,
} from "./operations-helpers";

export type OperationActionRequest =
  | { kind: "assign"; serviceId: string }
  | { kind: "unassign"; serviceId: string }
  | { kind: "route_review"; serviceId: string }
  | { kind: "complete"; serviceId: string }
  | { kind: "return_to_pending"; serviceId: string }
  | { kind: "reopen"; serviceId: string };

function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.code === "not_found");
}

function formatServiceRoute(
  service: Pick<OperationTransferService, "origin_name" | "destination_name">,
) {
  return `${service.origin_name ?? es.reservations.unavailableLabel} → ${
    service.destination_name ?? es.reservations.unavailableLabel
  }`;
}

function OperationServiceSummary({
  service,
  includeAssignment = false,
}: {
  service: OperationService;
  includeAssignment?: boolean;
}) {
  const isExcursion = service.type === "excursion";
  return (
    <dl className="context-details">
      <dt>{es.operations.columns.code}</dt>
      <dd>{service.code}</dd>
      <dt>{es.operations.columns.holder}</dt>
      <dd>{service.holder_name}</dd>
      {service.type === "transfer" ? (
        <>
          <dt>{es.operations.detail.scheduledAtLabel}</dt>
          <dd>{formatOperationDateTime(service.scheduled_at)}</dd>
          <dt>{es.operations.columns.route}</dt>
          <dd>{formatServiceRoute(service)}</dd>
          <dt>{es.operations.columns.passengers}</dt>
          <dd>{formatPassengersCompact(service.adults, service.children, service.infants)}</dd>
          <dt>{es.operations.columns.mode}</dt>
          <dd>{formatOperationModeSummary(service.mode)}</dd>
          <dt>{es.operations.columns.flight}</dt>
          <dd>{service.flight ?? es.operations.detail.emptyValue}</dd>
        </>
      ) : (
        <>
          <dt>{es.operations.excursion.productLabel}</dt>
          <dd>{service.excursion_name}</dd>
          <dt>{es.operations.excursion.dateLabel}</dt>
          <dd>{formatOperationDateHeading(service.business_date)}</dd>
          <dt>{es.operations.excursion.shiftLabel}</dt>
          <dd>
            {service.shift_name} ({service.shift_time})
          </dd>
          <dt>{es.operations.excursion.effectiveTimeLabel}</dt>
          <dd>{formatOperationTime(service.scheduled_at)}</dd>
          <dt>{es.operations.excursion.pickupLabel}</dt>
          <dd>{formatOperationExcursionPickupSummary(service.pickup)}</dd>
          <dt>{es.operations.columns.passengers}</dt>
          <dd>{formatPassengersCompact(service.adults, service.children, service.infants)}</dd>
        </>
      )}
      {includeAssignment && (
        <>
          <dt>
            {isExcursion
              ? es.operations.assignment.supplierLabel
              : es.operations.columns.assignment}
          </dt>
          <dd>{formatOperationAssignmentSummary(service.assignment)}</dd>
        </>
      )}
    </dl>
  );
}

function buildServerStateComparison(
  serverService: OperationService | null,
  previousService: OperationService,
): readonly ConflictFieldComparison[] | undefined {
  if (!serverService) return undefined;
  const isExcursion = serverService.type === "excursion" && previousService.type === "excursion";
  const rows: ConflictFieldComparison[] = [
    {
      label: es.operations.detail.scheduledAtLabel,
      serverValue: formatOperationDateTime(serverService.scheduled_at),
      draftValue: formatOperationDateTime(previousService.scheduled_at),
    },
    ...(serverService.type === "transfer" && previousService.type === "transfer"
      ? [
          {
            label: es.operations.columns.route,
            serverValue: formatServiceRoute(serverService),
            draftValue: formatServiceRoute(previousService),
          },
          {
            label: es.operations.columns.mode,
            serverValue: formatOperationModeSummary(serverService.mode),
            draftValue: formatOperationModeSummary(previousService.mode),
          },
          {
            label: es.operations.columns.flight,
            serverValue: serverService.flight ?? es.operations.detail.emptyValue,
            draftValue: previousService.flight ?? es.operations.detail.emptyValue,
          },
        ]
      : isExcursion
        ? [
            {
              label: es.operations.excursion.productLabel,
              serverValue: serverService.excursion_name,
              draftValue: previousService.excursion_name,
            },
            {
              label: es.operations.excursion.shiftLabel,
              serverValue: `${serverService.shift_name} (${serverService.shift_time})`,
              draftValue: `${previousService.shift_name} (${previousService.shift_time})`,
            },
            {
              label: es.operations.excursion.pickupLabel,
              serverValue: formatOperationExcursionPickupSummary(serverService.pickup),
              draftValue: formatOperationExcursionPickupSummary(previousService.pickup),
            },
          ]
        : []),
    {
      label: es.operations.columns.passengers,
      serverValue: formatPassengersCompact(
        serverService.adults,
        serverService.children,
        serverService.infants,
      ),
      draftValue: formatPassengersCompact(
        previousService.adults,
        previousService.children,
        previousService.infants,
      ),
    },
    {
      label: es.operations.detail.planningLabel,
      serverValue: formatOperationPlanningStatus(serverService.planning_status),
      draftValue: formatOperationPlanningStatus(previousService.planning_status),
    },
    {
      label: es.operations.detail.executionLabel,
      serverValue: formatOperationExecutionStatus(serverService.execution_status),
      draftValue: formatOperationExecutionStatus(previousService.execution_status),
    },
    {
      label:
        serverService.type === "excursion"
          ? es.operations.assignment.supplierLabel
          : es.operations.columns.assignment,
      serverValue: formatOperationAssignmentSummary(serverService.assignment),
      draftValue: formatOperationAssignmentSummary(previousService.assignment),
    },
    {
      label: es.operations.routeChangedBadge,
      serverValue: serverService.route_changed
        ? es.operations.dialogs.booleanYes
        : es.operations.dialogs.booleanNo,
      draftValue: previousService.route_changed
        ? es.operations.dialogs.booleanYes
        : es.operations.dialogs.booleanNo,
    },
  ];
  return rows.filter((row) => row.serverValue !== row.draftValue);
}

function ServerStateSnapshotBox({ service, title }: { service: OperationService; title: string }) {
  return (
    <div className="conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <AlertTriangle aria-hidden="true" />
        <div>
          <p className="state-title">{title}</p>
          <p>
            {es.operations.detail.planningLabel}:{" "}
            {formatOperationPlanningStatus(service.planning_status)} ·{" "}
            {es.operations.detail.executionLabel}:{" "}
            {formatOperationExecutionStatus(service.execution_status)} ·{" "}
            {es.operations.detail.revisionLabel(service.revision)}
          </p>
          {service.type === "transfer" ? (
            <p className="help">
              {formatOperationDateTime(service.scheduled_at)} · {formatServiceRoute(service)} ·{" "}
              {formatPassengersCompact(service.adults, service.children, service.infants)} ·{" "}
              {formatOperationModeSummary(service.mode)} · {es.operations.columns.flight}:{" "}
              {service.flight ?? es.operations.detail.emptyValue}
            </p>
          ) : (
            <p className="help">
              {formatOperationDateTime(service.scheduled_at)} · {service.excursion_name} ·{" "}
              {service.shift_name} ({service.shift_time}) ·{" "}
              {formatOperationExcursionPickupSummary(service.pickup)} ·{" "}
              {formatPassengersCompact(service.adults, service.children, service.infants)}
            </p>
          )}
          <p className="help">
            {service.type === "excursion"
              ? es.operations.assignment.supplierLabel
              : es.operations.columns.assignment}
            : {formatOperationAssignmentSummary(service.assignment)}
            {service.route_changed ? ` · ${es.operations.routeChangedBadge}` : ""}
          </p>
        </div>
      </div>
    </div>
  );
}

function useOperationMutationFeedback(
  operationsApi: OperationsApi,
  membership: Membership,
  serviceId: string,
) {
  const queryClient = useQueryClient();
  const [serverSnapshot, setServerSnapshot] = useState<OperationService | null>(null);
  const [conflictLoading, setConflictLoading] = useState(false);
  const [transitionReloaded, setTransitionReloaded] = useState<OperationService | null>(null);

  const clearFeedback = useCallback(() => {
    setServerSnapshot(null);
    setTransitionReloaded(null);
  }, []);

  const wrapCommand = useCallback(
    async (exec: () => Promise<OperationService>): Promise<OperationService> => {
      setServerSnapshot(null);
      setTransitionReloaded(null);
      try {
        return await exec();
      } catch (error) {
        if (isRevisionConflictError(error)) {
          setConflictLoading(true);
          void queryClient.invalidateQueries({
            queryKey: scopedQueryKey(membership, "operations"),
          });
          try {
            const fresh = await operationsApi.getService(membership, serviceId);
            setServerSnapshot(fresh);
          } catch {
            setServerSnapshot(null);
          } finally {
            setConflictLoading(false);
          }
          throw error;
        }
        if (isOperationInvalidTransitionError(error)) {
          void queryClient.invalidateQueries({
            queryKey: scopedQueryKey(membership, "operations"),
          });
          try {
            const fresh = await operationsApi.getService(membership, serviceId);
            setTransitionReloaded(fresh);
          } catch {
            setTransitionReloaded(null);
          }
          throw new ApiRequestError(
            409,
            "invalid_transition",
            `${es.operations.dialogs.invalidTransitionTitle}. ${es.operations.dialogs.invalidTransitionDescription}`,
            { uncertain: false },
          );
        }
        if (isNotFoundError(error)) {
          void queryClient.invalidateQueries({
            queryKey: scopedQueryKey(membership, "operations"),
          });
          throw new ApiRequestError(404, "not_found", es.operations.dialogs.notInBranch404, {
            uncertain: false,
          });
        }
        throw error;
      }
    },
    [membership, operationsApi, queryClient, serviceId],
  );

  return {
    serverSnapshot,
    conflictLoading,
    transitionReloaded,
    clearFeedback,
    wrapCommand,
  };
}

const assignFieldAliases: Readonly<Record<string, keyof AssignFormValues>> = {
  "assignment.supplier_id": "supplier_id",
  "assignment.driver_name": "driver_name",
  "assignment.vehicle_label": "vehicle_label",
  supplier_id: "supplier_id",
  driver_name: "driver_name",
  vehicle_label: "vehicle_label",
  reason: "reason",
};

const assignAllowedFields = new Set<keyof AssignFormValues>([
  "kind",
  "driver_name",
  "vehicle_label",
  "supplier_id",
  "reason",
]);

function AssignActionForm({
  initialService,
  operationsApi,
  membership,
  csrfToken,
  onSuccess,
  onCancel,
  onPendingChange,
}: {
  initialService: OperationService;
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  onSuccess: (updated: OperationService) => void;
  onCancel: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [baseService, setBaseService] = useState(initialService);
  const baseServiceRef = useRef(baseService);
  baseServiceRef.current = baseService;
  const isExcursion = baseService.type === "excursion";

  const supplierSelectId = useId();
  const supplierErrorId = useId();
  const reasonInputId = useId();
  const reasonErrorId = useId();
  const feedback = useOperationMutationFeedback(operationsApi, membership, initialService.id);

  const suppliersQuery = useQuery<readonly OperationSupplier[]>({
    queryKey:
      baseService.type === "excursion"
        ? scopedQueryKey(
            membership,
            "operations",
            "suppliers",
            "excursion",
            baseService.excursion_id,
          )
        : scopedQueryKey(membership, "operations", "suppliers", "transport"),
    queryFn: ({ signal }) =>
      operationsApi.listSuppliers(
        membership,
        baseService.type === "excursion"
          ? { service: "excursion", excursion_id: baseService.excursion_id }
          : { service: "transport" },
        signal,
      ),
    enabled: baseService.execution_status !== "completed",
  });

  const requireReason = baseService.execution_status === "in_progress";
  const requireReasonRef = useRef(requireReason);
  requireReasonRef.current = requireReason;

  const defaultValues: AssignFormValues = useMemo(() => {
    if (initialService.type === "excursion") {
      return {
        kind: "supplier",
        driver_name: "",
        vehicle_label: "",
        supplier_id: initialService.assignment?.supplier_id ?? "",
        reason: "",
      };
    }
    if (initialService.assignment?.kind === "supplier") {
      return {
        kind: "supplier",
        driver_name: initialService.assignment.driver_name ?? "",
        vehicle_label: initialService.assignment.vehicle_label ?? "",
        supplier_id: initialService.assignment.supplier_id,
        reason: "",
      };
    }
    if (initialService.assignment?.kind === "own") {
      return {
        kind: "own",
        driver_name: initialService.assignment.driver_name,
        vehicle_label: initialService.assignment.vehicle_label,
        supplier_id: "",
        reason: "",
      };
    }
    return {
      kind: "own",
      driver_name: "",
      vehicle_label: "",
      supplier_id: "",
      reason: "",
    };
  }, [initialService]);

  const controller = useServerValidatedForm<AssignFormValues, OperationService, AssignCommandBody>({
    defaultValues,
    allowedFields: assignAllowedFields,
    fieldAliases: assignFieldAliases,
    expectedRevision: baseService.revision,
    prepareCommandPayload: (values) => {
      const check = validateAssignDraft(
        values,
        requireReasonRef.current,
        baseServiceRef.current.type,
      );
      if (Object.keys(check.fieldErrors).length > 0) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: check.fieldErrors as Record<string, string>,
          uncertain: false,
        });
      }
      return buildAssignCommandBody({
        expectedRevision: baseServiceRef.current.revision,
        serviceType: baseServiceRef.current.type,
        kind: baseServiceRef.current.type === "excursion" ? "supplier" : values.kind,
        driverName: check.driverName,
        vehicleLabel: check.vehicleLabel,
        supplierId: check.supplierId,
        reason: check.reason,
      });
    },
    onSubmitCommand: async (prepared, operationId) => {
      try {
        return await feedback.wrapCommand(() =>
          operationsApi.assignMission(membership, csrfToken, baseServiceRef.current.mission_id, {
            operation_id: operationId,
            ...prepared,
          }),
        );
      } catch (error) {
        if (
          error instanceof ApiRequestError &&
          error.status === 422 &&
          (!error.fieldErrors || Object.keys(error.fieldErrors).length === 0) &&
          prepared.assignment?.kind === "supplier"
        ) {
          const message =
            baseServiceRef.current.type === "excursion"
              ? es.operations.validation.excursionSupplierUnavailable422
              : es.operations.validation.supplierUnavailable422;
          throw new ApiRequestError(422, error.code, message, {
            fieldErrors: { supplier_id: message },
            uncertain: false,
          });
        }
        throw error;
      }
    },
    onSuccess,
  });

  useEffect(() => {
    onPendingChange(controller.pending);
  }, [controller.pending, onPendingChange]);

  const {
    form: {
      register,
      watch,
      setValue,
      clearErrors,
      formState: { errors },
    },
    pending,
  } = controller;

  const currentKind = isExcursion ? "supplier" : watch("kind");
  const currentSupplierId = watch("supplier_id");
  const activeSuppliers = suppliersQuery.data ?? [];

  const assignedSupplier =
    baseService.assignment?.kind === "supplier" ? baseService.assignment : null;
  const assignedSupplierMissingFromList = Boolean(
    assignedSupplier &&
      suppliersQuery.isSuccess &&
      !activeSuppliers.some((item) => item.id === assignedSupplier.supplier_id),
  );

  const selectedUnavailableSupplier = Boolean(
    assignedSupplierMissingFromList &&
      assignedSupplier &&
      currentSupplierId === assignedSupplier.supplier_id,
  );
  const suppliersEmpty = suppliersQuery.isSuccess && activeSuppliers.length === 0;

  if (baseService.execution_status === "completed") {
    return (
      <div className="story-stack">
        <StatePanel
          kind="error"
          title={es.operations.dialogs.invalidTransitionTitle}
          description={es.operations.dialogs.invalidTransitionDescription}
        />
        <div className="actions dialog-actions">
          <Button onClick={onCancel}>{es.operations.actions.close}</Button>
        </div>
      </div>
    );
  }

  return (
    <ValidatedForm
      controller={controller}
      conflictTitle={es.operations.dialogs.conflictTitle}
      conflictDescription={es.operations.dialogs.conflictDescription}
      conflictReloadLabel={es.operations.dialogs.applyLatestRevision}
      conflictCurrentRevision={feedback.serverSnapshot?.revision}
      conflictComparison={buildServerStateComparison(feedback.serverSnapshot, baseService)}
      conflictComparisonLoading={feedback.conflictLoading}
      conflictDraftColumnLabel={es.operations.dialogs.conflictInitialColumn}
      onReloadLatest={
        feedback.serverSnapshot
          ? () => {
              setBaseService(feedback.serverSnapshot as OperationService);
              feedback.clearFeedback();
              controller.dismissConflict();
            }
          : undefined
      }
      extraFeedback={
        feedback.transitionReloaded ? (
          <ServerStateSnapshotBox
            service={feedback.transitionReloaded}
            title={es.operations.dialogs.conflictServerStateTitle}
          />
        ) : undefined
      }
      className="story-stack"
    >
      {requireReason && (
        <p className="status lab-notice" role="status">
          {isExcursion
            ? es.operations.dialogs.assignInProgressExcursionNotice
            : es.operations.dialogs.assignInProgressNotice}
        </p>
      )}

      <OperationServiceSummary service={baseService} />

      {!isExcursion && (
        <fieldset className="party-services-fieldset" disabled={pending}>
          <legend>{es.operations.dialogs.assignKindLabel}</legend>
          <div className="source-selector-row">
            <label className="checkbox-inline">
              <input
                type="radio"
                value="own"
                checked={currentKind === "own"}
                onChange={() => {
                  setValue("kind", "own", { shouldDirty: true });
                  clearErrors();
                }}
              />
              <span>{es.operations.assignment.ownKind}</span>
            </label>
            <label className="checkbox-inline">
              <input
                type="radio"
                value="supplier"
                checked={currentKind === "supplier"}
                onChange={() => {
                  setValue("kind", "supplier", { shouldDirty: true });
                  clearErrors();
                }}
              />
              <span>{es.operations.assignment.supplierKind}</span>
            </label>
          </div>
        </fieldset>
      )}

      {currentKind === "own" ? (
        <>
          <FormField
            label={es.operations.assignment.driverLabel}
            required
            maxLength={80}
            disabled={pending}
            error={errors.driver_name?.message}
            {...register("driver_name")}
          />
          <FormField
            label={es.operations.assignment.vehicleLabel}
            required
            maxLength={80}
            disabled={pending}
            error={errors.vehicle_label?.message}
            {...register("vehicle_label")}
          />
        </>
      ) : (
        <>
          <div className="field">
            <label htmlFor={supplierSelectId}>
              {isExcursion
                ? es.operations.assignment.supplierLabel
                : es.operations.assignment.supplierKind}{" "}
              *
            </label>
            <select
              id={supplierSelectId}
              className="input"
              disabled={pending}
              aria-required="true"
              aria-invalid={errors.supplier_id ? "true" : undefined}
              aria-describedby={errors.supplier_id ? supplierErrorId : undefined}
              {...register("supplier_id")}
            >
              <option value="">
                {isExcursion
                  ? es.operations.dialogs.excursionSupplierSelectPlaceholder
                  : es.operations.dialogs.supplierSelectPlaceholder}
              </option>
              {baseService.assignment?.kind === "supplier" &&
                (suppliersQuery.isPending || assignedSupplierMissingFromList) && (
                  <option value={baseService.assignment.supplier_id}>
                    {assignedSupplierMissingFromList
                      ? es.operations.assignment.unavailableSupplier(
                          baseService.assignment.supplier_name,
                        )
                      : (baseService.assignment.supplier_name ??
                        es.operations.assignment.unavailableName)}
                  </option>
                )}
              {activeSuppliers.map((supplier) => (
                <option key={supplier.id} value={supplier.id}>
                  {supplier.name}
                </option>
              ))}
            </select>
            {suppliersQuery.isPending && (
              <p className="help" role="status">
                {isExcursion
                  ? es.operations.dialogs.excursionSuppliersLoading
                  : es.operations.dialogs.suppliersLoading}
              </p>
            )}
            {suppliersQuery.isError && (
              <div className="zone-picker-error" role="alert">
                <span>
                  {isExcursion
                    ? es.operations.dialogs.excursionSuppliersError
                    : es.operations.dialogs.suppliersError}
                </span>
                <Button onClick={() => void suppliersQuery.refetch()}>
                  {es.catalog.actions.retry}
                </Button>
              </div>
            )}
            {suppliersEmpty && (
              <p className={isExcursion ? "status lab-notice" : "help"} role="status">
                {isExcursion
                  ? es.operations.dialogs.excursionSuppliersEmpty
                  : es.operations.dialogs.transportSuppliersEmpty}
              </p>
            )}
            {selectedUnavailableSupplier && !errors.supplier_id && (
              <p className="help">
                {isExcursion
                  ? es.operations.dialogs.excursionSupplierUnavailableHint
                  : es.operations.dialogs.supplierUnavailableHint}
              </p>
            )}
            {errors.supplier_id && (
              <p id={supplierErrorId} className="field-error" role="alert">
                {errors.supplier_id.message}
              </p>
            )}
          </div>
          {!isExcursion && (
            <>
              <FormField
                label={es.operations.assignment.driverOptionalLabel}
                maxLength={80}
                disabled={pending}
                error={errors.driver_name?.message}
                {...register("driver_name")}
              />
              <FormField
                label={es.operations.assignment.vehicleOptionalLabel}
                maxLength={80}
                disabled={pending}
                error={errors.vehicle_label?.message}
                {...register("vehicle_label")}
              />
            </>
          )}
        </>
      )}

      <div className="field">
        <label htmlFor={reasonInputId}>
          {requireReason
            ? `${es.operations.dialogs.reasonLabel} *`
            : es.operations.dialogs.reasonOptionalLabel}
        </label>
        <textarea
          id={reasonInputId}
          className="input"
          rows={3}
          maxLength={500}
          disabled={pending}
          aria-required={requireReason}
          aria-invalid={errors.reason ? "true" : undefined}
          aria-describedby={errors.reason ? reasonErrorId : undefined}
          {...register("reason")}
        />
        <p className="help">{es.operations.dialogs.reasonHint}</p>
        {errors.reason && (
          <p id={reasonErrorId} className="field-error" role="alert">
            {errors.reason.message}
          </p>
        )}
      </div>

      <div className="actions dialog-actions">
        <Button onClick={onCancel} disabled={pending}>
          {es.patterns.dialog.defaultCancel}
        </Button>
        <Button
          type="submit"
          variant="primary"
          pending={pending}
          pendingLabel={es.patterns.dialog.defaultPending}
        >
          {es.catalog.actions.save}
        </Button>
      </div>
    </ValidatedForm>
  );
}

const reasonAllowedFields = new Set<keyof ReasonFormValues>(["reason"]);
const reasonFieldAliases: Readonly<Record<string, keyof ReasonFormValues>> = { reason: "reason" };

function SimpleReasonCommandForm({
  kind,
  initialService,
  operationsApi,
  membership,
  requireReason,
  confirmLabel,
  dangerTone = false,
  buildBody,
  sendCommand,
  onSuccess,
  onCancel,
  onSwitchToAssign,
  onPendingChange,
}: {
  kind: Exclude<OperationActionRequest["kind"], "assign">;
  initialService: OperationService;
  operationsApi: OperationsApi;
  membership: Membership;
  requireReason: boolean;
  confirmLabel: string;
  dangerTone?: boolean;
  buildBody: (expectedRevision: number, reason: string | null) => unknown;
  sendCommand: (
    missionId: string,
    payloadWithOpId: Record<string, unknown>,
  ) => Promise<OperationService>;
  onSuccess: (updated: OperationService) => void;
  onCancel: () => void;
  onSwitchToAssign?: () => void;
  onPendingChange: (pending: boolean) => void;
}) {
  const [baseService, setBaseService] = useState(initialService);
  const baseServiceRef = useRef(baseService);
  baseServiceRef.current = baseService;
  const reasonId = useId();
  const reasonErrorId = useId();
  const feedback = useOperationMutationFeedback(operationsApi, membership, initialService.id);
  const isExcursion = baseService.type === "excursion";

  const recentEventsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "events", initialService.id, 1),
    queryFn: ({ signal }) =>
      operationsApi.getServiceEvents(membership, initialService.id, 1, signal),
    enabled: kind === "route_review" && isExcursion,
  });
  const pendingChange =
    kind === "route_review" && isExcursion
      ? findPendingRouteChangeEvent(recentEventsQuery.data?.data, recentEventsQuery.data?.has_more)
      : null;
  const supplierChangedInReservation = Boolean(pendingChange?.changed_fields.includes("supplier"));

  const controller = useServerValidatedForm<
    ReasonFormValues,
    OperationService,
    Record<string, unknown>
  >({
    defaultValues: { reason: "" },
    allowedFields: reasonAllowedFields,
    fieldAliases: reasonFieldAliases,
    expectedRevision: baseService.revision,
    prepareCommandPayload: (values) => {
      const check = validateReasonDraft(values.reason, requireReason);
      if (check.error) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: { reason: check.error },
          uncertain: false,
        });
      }
      return buildBody(baseServiceRef.current.revision, check.reason) as Record<string, unknown>;
    },
    onSubmitCommand: (prepared, operationId) =>
      feedback.wrapCommand(() =>
        sendCommand(baseServiceRef.current.mission_id, {
          operation_id: operationId,
          ...prepared,
        }),
      ),
    onSuccess,
  });

  useEffect(() => {
    onPendingChange(controller.pending);
  }, [controller.pending, onPendingChange]);

  const {
    form: {
      register,
      formState: { errors },
    },
    pending,
  } = controller;

  return (
    <ValidatedForm
      controller={controller}
      conflictTitle={es.operations.dialogs.conflictTitle}
      conflictDescription={es.operations.dialogs.conflictDescription}
      conflictReloadLabel={es.operations.dialogs.applyLatestRevision}
      conflictCurrentRevision={feedback.serverSnapshot?.revision}
      conflictComparison={buildServerStateComparison(feedback.serverSnapshot, baseService)}
      conflictComparisonLoading={feedback.conflictLoading}
      conflictDraftColumnLabel={es.operations.dialogs.conflictInitialColumn}
      onReloadLatest={
        feedback.serverSnapshot
          ? () => {
              setBaseService(feedback.serverSnapshot as OperationService);
              feedback.clearFeedback();
              controller.dismissConflict();
            }
          : undefined
      }
      extraFeedback={
        feedback.transitionReloaded ? (
          <ServerStateSnapshotBox
            service={feedback.transitionReloaded}
            title={es.operations.dialogs.conflictServerStateTitle}
          />
        ) : undefined
      }
      className="story-stack"
    >
      {kind === "route_review" && isExcursion && pendingChange && (
        <div className="status lab-notice" role="status">
          <p className="state-title">
            {pendingChange.complete
              ? formatOperationChangedFields(pendingChange.changed_fields, "excursion")
              : pendingChange.changed_fields.length > 0
                ? es.operations.routeChangedPartialSummary(
                    formatOperationChangedFields(pendingChange.changed_fields, "excursion"),
                  )
                : es.operations.routeChangedPartialEmpty}
          </p>
          {!pendingChange.complete && <p>{es.operations.routeChangedPartialNotice}</p>}
          {supplierChangedInReservation && <p>{es.operations.routeChangedSupplierNotice}</p>}
        </div>
      )}

      <OperationServiceSummary service={baseService} includeAssignment />

      <div className="field">
        <label htmlFor={reasonId}>
          {requireReason
            ? `${es.operations.dialogs.reasonLabel} *`
            : es.operations.dialogs.reasonOptionalLabel}
        </label>
        <textarea
          id={reasonId}
          className="input"
          rows={3}
          maxLength={500}
          disabled={pending}
          aria-required={requireReason}
          aria-invalid={errors.reason ? "true" : undefined}
          aria-describedby={errors.reason ? reasonErrorId : undefined}
          {...register("reason")}
        />
        <p className="help">{es.operations.dialogs.reasonHint}</p>
        {errors.reason && (
          <p id={reasonErrorId} className="field-error" role="alert">
            {errors.reason.message}
          </p>
        )}
      </div>

      <div className="actions dialog-actions">
        <Button onClick={onCancel} disabled={pending}>
          {es.patterns.dialog.defaultCancel}
        </Button>
        {kind === "route_review" && onSwitchToAssign && (
          <Button onClick={onSwitchToAssign} disabled={pending}>
            {isExcursion
              ? es.operations.actions.changeSupplier
              : es.operations.actions.changeAssignment}
          </Button>
        )}
        <Button
          type="submit"
          variant={dangerTone ? "default" : "primary"}
          className={dangerTone ? "danger" : undefined}
          pending={pending}
          pendingLabel={es.patterns.dialog.defaultPending}
        >
          {confirmLabel}
        </Button>
      </div>
    </ValidatedForm>
  );
}

function getDialogTitleAndDescription(
  action: OperationActionRequest,
  service?: OperationService,
): { title: string; description: string } {
  const code = service?.code ?? "…";
  const isExcursion = service?.type === "excursion";
  switch (action.kind) {
    case "assign":
      return {
        title: isExcursion
          ? es.operations.dialogs.assignExcursionTitle(
              code,
              service?.planning_status === "assigned",
            )
          : es.operations.dialogs.assignTitle(code, service?.planning_status === "assigned"),
        description: isExcursion
          ? es.operations.dialogs.assignExcursionDescription
          : es.operations.dialogs.assignDescription,
      };
    case "unassign":
      return {
        title: isExcursion
          ? es.operations.dialogs.unassignExcursionTitle(code)
          : es.operations.dialogs.unassignTitle(code),
        description: isExcursion
          ? es.operations.dialogs.unassignExcursionDescription
          : es.operations.dialogs.unassignDescription,
      };
    case "route_review":
      return {
        title: es.operations.dialogs.reviewTitle(code),
        description: isExcursion
          ? es.operations.dialogs.reviewExcursionDescription
          : es.operations.dialogs.reviewDescription,
      };
    case "complete":
      return {
        title: isExcursion
          ? es.operations.dialogs.completeExcursionTitle(code)
          : es.operations.dialogs.completeTitle(code),
        description: isExcursion
          ? es.operations.dialogs.completeExcursionDescription
          : es.operations.dialogs.completeDescription,
      };
    case "return_to_pending":
      return {
        title: es.operations.dialogs.returnToPendingTitle(code),
        description: es.operations.dialogs.returnToPendingDescription,
      };
    case "reopen":
      return {
        title: isExcursion
          ? es.operations.dialogs.reopenExcursionTitle(code)
          : es.operations.dialogs.reopenTitle(code),
        description: isExcursion
          ? es.operations.dialogs.reopenExcursionDescription
          : es.operations.dialogs.reopenDescription,
      };
  }
}

export function OperationActionDialogHost({
  action,
  onClose,
  onCompleted,
  onSwitchAction,
  operationsApi,
  membership,
  csrfToken,
}: {
  action: OperationActionRequest | null;
  onClose: () => void;
  onCompleted: (updated: OperationService) => void;
  onSwitchAction?: (next: OperationActionRequest) => void;
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
}) {
  const queryClient = useQueryClient();
  const [openSeq, setOpenSeq] = useState(0);
  const [pending, setPending] = useState(false);

  const actionSignature = action ? `${action.kind}:${action.serviceId}` : "";
  useEffect(() => {
    if (actionSignature) {
      setOpenSeq((n) => n + 1);
      setPending(false);
    }
  }, [actionSignature]);

  const freshQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "operations-action-fresh",
      action?.kind ?? "",
      action?.serviceId ?? "",
      openSeq,
    ),
    queryFn: ({ signal }) => operationsApi.getService(membership, action?.serviceId ?? "", signal),
    enabled: action !== null && openSeq > 0,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  useEffect(() => {
    if (freshQuery.isError && !freshQuery.data && isNotFoundError(freshQuery.error)) {
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
    }
  }, [freshQuery.data, freshQuery.error, freshQuery.isError, membership, queryClient]);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen && !pending) {
        onClose();
      }
    },
    [onClose, pending],
  );

  if (!action) return null;

  const { title, description } = getDialogTitleAndDescription(action, freshQuery.data);

  return (
    <FormDialog
      open
      onOpenChange={handleOpenChange}
      title={title}
      description={description}
      pending={pending}
      wide={action.kind === "assign" || action.kind === "route_review"}
    >
      {freshQuery.data ? (
        (() => {
          const freshService = freshQuery.data;
          const formKey = `${action.kind}:${freshService.id}:${openSeq}`;
          if (action.kind === "assign") {
            return (
              <AssignActionForm
                key={formKey}
                initialService={freshService}
                operationsApi={operationsApi}
                membership={membership}
                csrfToken={csrfToken}
                onSuccess={onCompleted}
                onCancel={onClose}
                onPendingChange={setPending}
              />
            );
          }
          if (action.kind === "unassign") {
            return (
              <SimpleReasonCommandForm
                key={formKey}
                kind="unassign"
                initialService={freshService}
                operationsApi={operationsApi}
                membership={membership}
                requireReason={false}
                confirmLabel={
                  freshService.type === "excursion"
                    ? es.operations.actions.unassignSupplier
                    : es.operations.actions.unassign
                }
                dangerTone
                buildBody={(expectedRevision, reason) =>
                  buildUnassignCommandBody(expectedRevision, reason)
                }
                sendCommand={(missionId, payload) =>
                  operationsApi.assignMission(
                    membership,
                    csrfToken,
                    missionId,
                    payload as Parameters<OperationsApi["assignMission"]>[3],
                  )
                }
                onSuccess={onCompleted}
                onCancel={onClose}
                onPendingChange={setPending}
              />
            );
          }
          if (action.kind === "route_review") {
            return (
              <SimpleReasonCommandForm
                key={formKey}
                kind="route_review"
                initialService={freshService}
                operationsApi={operationsApi}
                membership={membership}
                requireReason={false}
                confirmLabel={
                  freshService.type === "excursion"
                    ? es.operations.actions.keepSupplier
                    : es.operations.actions.keepAssignment
                }
                buildBody={(expectedRevision, reason) =>
                  buildRouteReviewCommandBody(expectedRevision, reason)
                }
                sendCommand={(missionId, payload) =>
                  operationsApi.reviewRoute(
                    membership,
                    csrfToken,
                    missionId,
                    payload as Parameters<OperationsApi["reviewRoute"]>[3],
                  )
                }
                onSuccess={onCompleted}
                onCancel={onClose}
                onSwitchToAssign={
                  onSwitchAction
                    ? () => onSwitchAction({ kind: "assign", serviceId: freshService.id })
                    : undefined
                }
                onPendingChange={setPending}
              />
            );
          }
          const targetStatus: OperationExecutionStatus =
            action.kind === "complete"
              ? "completed"
              : action.kind === "return_to_pending"
                ? "pending"
                : "in_progress";
          const requireReason = action.kind !== "complete";
          const confirmLabel =
            action.kind === "complete"
              ? es.operations.actions.complete
              : action.kind === "return_to_pending"
                ? es.operations.actions.returnToPending
                : es.operations.actions.reopen;
          return (
            <SimpleReasonCommandForm
              key={formKey}
              kind={action.kind}
              initialService={freshService}
              operationsApi={operationsApi}
              membership={membership}
              requireReason={requireReason}
              confirmLabel={confirmLabel}
              buildBody={(expectedRevision, reason) =>
                buildTransitionCommandBody(expectedRevision, targetStatus, reason)
              }
              sendCommand={(missionId, payload) =>
                operationsApi.transitionMission(
                  membership,
                  csrfToken,
                  missionId,
                  payload as Parameters<OperationsApi["transitionMission"]>[3],
                )
              }
              onSuccess={onCompleted}
              onCancel={onClose}
              onPendingChange={setPending}
            />
          );
        })()
      ) : freshQuery.isPending ? (
        <div className="story-stack">
          <p className="help" role="status">
            {es.operations.dialogs.freshLoading}
          </p>
          <div className="actions dialog-actions">
            <Button onClick={onClose}>{es.operations.actions.close}</Button>
          </div>
        </div>
      ) : freshQuery.isError ? (
        <div className="story-stack">
          <StatePanel
            kind="error"
            title={
              isNotFoundError(freshQuery.error)
                ? es.operations.notFoundTitle
                : es.operations.dialogs.freshError
            }
            description={
              isNotFoundError(freshQuery.error)
                ? es.operations.dialogs.notInBranch404
                : freshQuery.error.message
            }
            onRetry={
              isNotFoundError(freshQuery.error) ? undefined : () => void freshQuery.refetch()
            }
          />
          <div className="actions dialog-actions">
            <Button onClick={onClose}>{es.operations.actions.close}</Button>
          </div>
        </div>
      ) : null}
    </FormDialog>
  );
}
