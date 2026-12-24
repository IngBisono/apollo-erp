import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationService, OperationsApi } from "../../api/operations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { useIdempotentCommand } from "../../lib/idempotency";
import {
  ApiRequestError,
  isOperationInvalidTransitionError,
  isRevisionConflictError,
} from "../../lib/server-errors";
import {
  formatOperationAssignmentSummary,
  formatOperationExecutionStatus,
  formatOperationPlanningStatus,
  formatOperationServiceCode,
} from "./operations-helpers";

type StartCommandPayload = {
  serviceId: string;
  missionId: string;
  expectedRevision: number;
  serviceCode: string;
};

export type StartActionAlert =
  | {
      kind: "conflict";
      serviceCode: string;
      reloadedService: OperationService | null;
    }
  | {
      kind: "invalid_transition";
      serviceCode: string;
      message: string;
      reloadedService: OperationService | null;
    }
  | {
      kind: "error";
      serviceCode: string;
      message: string;
    };

function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.code === "not_found");
}

export function useOperationStartCommand(options: {
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  onSuccess: (updated: OperationService) => void;
}) {
  const { operationsApi, membership, csrfToken, onSuccess } = options;
  const queryClient = useQueryClient();
  const [startingServiceId, setStartingServiceId] = useState<string | null>(null);
  const [alert, setAlert] = useState<StartActionAlert | null>(null);
  const lockRef = useRef(false);

  const command = useIdempotentCommand<StartCommandPayload, OperationService>(
    useCallback(
      (payload, operationId) =>
        operationsApi.transitionMission(membership, csrfToken, payload.missionId, {
          operation_id: operationId,
          expected_revision: payload.expectedRevision,
          target_status: "in_progress",
        }),
      [csrfToken, membership, operationsApi],
    ),
  );

  const handleTransitionFailure = useCallback(
    async (error: unknown, serviceId: string, serviceCode: string) => {
      if (isRevisionConflictError(error)) {
        void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
        let reloaded: OperationService | null = null;
        try {
          reloaded = await operationsApi.getService(membership, serviceId);
        } catch {
          reloaded = null;
        }
        setAlert({ kind: "conflict", serviceCode, reloadedService: reloaded });
        return;
      }
      if (isOperationInvalidTransitionError(error)) {
        void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
        let reloaded: OperationService | null = null;
        try {
          reloaded = await operationsApi.getService(membership, serviceId);
        } catch {
          reloaded = null;
        }
        setAlert({
          kind: "invalid_transition",
          serviceCode,
          message: es.operations.dialogs.invalidTransitionDescription,
          reloadedService: reloaded,
        });
        return;
      }
      if (isNotFoundError(error)) {
        void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
        setAlert({
          kind: "error",
          serviceCode,
          message: es.operations.dialogs.notInBranch404,
        });
        return;
      }
      setAlert({
        kind: "error",
        serviceCode,
        message: error instanceof Error ? error.message : es.operations.errors.saveFailed,
      });
    },
    [membership, operationsApi, queryClient],
  );

  const startService = useCallback(
    async (service: Pick<OperationService, "id" | "code" | "revision">) => {
      if (lockRef.current || command.pending) return;
      lockRef.current = true;
      setStartingServiceId(service.id);
      setAlert(null);

      try {
        let fresh: OperationService;
        try {
          fresh = await operationsApi.getService(membership, service.id);
        } catch (error) {
          if (isNotFoundError(error)) {
            void queryClient.invalidateQueries({
              queryKey: scopedQueryKey(membership, "operations"),
            });
            setAlert({
              kind: "error",
              serviceCode: formatOperationServiceCode(service),
              message: es.operations.dialogs.notInBranch404,
            });
            return;
          }
          setAlert({
            kind: "error",
            serviceCode: formatOperationServiceCode(service),
            message: error instanceof Error ? error.message : es.operations.dialogs.freshError,
          });
          return;
        }

        if (fresh.revision !== service.revision) {
          void queryClient.invalidateQueries({
            queryKey: scopedQueryKey(membership, "operations"),
          });
          setAlert({
            kind: "invalid_transition",
            serviceCode: formatOperationServiceCode(fresh),
            message: es.operations.startServiceChangedNotice,
            reloadedService: fresh,
          });
          return;
        }

        if (
          fresh.execution_status !== "pending" ||
          fresh.planning_status !== "assigned" ||
          fresh.route_changed
        ) {
          void queryClient.invalidateQueries({
            queryKey: scopedQueryKey(membership, "operations"),
          });
          setAlert({
            kind: "invalid_transition",
            serviceCode: formatOperationServiceCode(fresh),
            message: fresh.route_changed
              ? es.operations.startBlockedRouteChanged
              : fresh.planning_status !== "assigned"
                ? fresh.type === "excursion"
                  ? es.operations.startBlockedUnassignedExcursion
                  : es.operations.startBlockedUnassigned
                : es.operations.dialogs.invalidTransitionDescription,
            reloadedService: fresh,
          });
          return;
        }

        const payload: StartCommandPayload = {
          serviceId: fresh.id,
          missionId: fresh.mission_id,
          expectedRevision: fresh.revision,
          serviceCode: formatOperationServiceCode(fresh),
        };

        try {
          const outcome = await command.submit(payload);
          if (outcome.status === "succeeded") {
            onSuccess(outcome.result);
          }
        } catch (error) {
          if (!command.isUncertainFor(payload)) {
            await handleTransitionFailure(error, fresh.id, formatOperationServiceCode(fresh));
          }
        }
      } finally {
        lockRef.current = false;
        setStartingServiceId(null);
      }
    },
    [command, handleTransitionFailure, membership, onSuccess, operationsApi, queryClient],
  );

  const retryOriginal = useCallback(async () => {
    if (lockRef.current || command.pending) return;
    const original = command.uncertainOriginalPayload;
    if (!original) return;
    lockRef.current = true;
    setStartingServiceId(original.serviceId);
    setAlert(null);
    try {
      const outcome = await command.retryOriginal();
      if (outcome && outcome.status === "succeeded") {
        onSuccess(outcome.result);
      }
    } catch (error) {
      if (!command.isUncertainFor(original)) {
        await handleTransitionFailure(error, original.serviceId, original.serviceCode);
      }
    } finally {
      lockRef.current = false;
      setStartingServiceId(null);
    }
  }, [command, handleTransitionFailure, onSuccess]);

  const discardUncertain = useCallback(() => {
    command.discardUncertain();
    setAlert(null);
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
  }, [command, membership, queryClient]);

  return {
    startService,
    retryOriginal,
    discardUncertain,
    dismissAlert: () => setAlert(null),
    startingServiceId,
    pending: startingServiceId !== null || command.pending,
    uncertain: command.uncertain,
    blockedByUncertain: command.blockedByUncertain,
    uncertainPayload: command.uncertainOriginalPayload,
    alert,
  };
}

export function OperationStartFeedbackBanner({
  controller,
}: {
  controller: ReturnType<typeof useOperationStartCommand>;
}) {
  if (!controller.uncertain && !controller.alert) {
    return null;
  }

  return (
    <div className="story-stack no-print">
      {controller.uncertain && controller.uncertainPayload && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">
                {es.operations.startUncertainTitle(controller.uncertainPayload.serviceCode)}
              </p>
              <p>
                {controller.blockedByUncertain
                  ? es.patterns.form.uncertainBlockedEdit
                  : es.patterns.form.uncertainDescription}
              </p>
            </div>
          </div>
          <div className="actions">
            <Button
              variant="primary"
              pending={controller.pending}
              onClick={() => void controller.retryOriginal()}
            >
              <RefreshCw aria-hidden="true" />
              {es.patterns.form.uncertainRetryOriginal}
            </Button>
            <Button disabled={controller.pending} onClick={controller.discardUncertain}>
              <Trash2 aria-hidden="true" />
              {es.patterns.form.uncertainDiscard}
            </Button>
          </div>
        </div>
      )}

      {controller.alert && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">
                {controller.alert.kind === "conflict"
                  ? `${es.operations.dialogs.conflictTitle} (${controller.alert.serviceCode})`
                  : controller.alert.kind === "invalid_transition"
                    ? `${es.operations.dialogs.invalidTransitionTitle} (${controller.alert.serviceCode})`
                    : `${es.operations.startActionErrorTitle} (${controller.alert.serviceCode})`}
              </p>
              {controller.alert.kind === "conflict" ? (
                <p>{es.operations.dialogs.conflictDescription}</p>
              ) : (
                <p>{controller.alert.message}</p>
              )}
              {(controller.alert.kind === "conflict" ||
                controller.alert.kind === "invalid_transition") &&
                controller.alert.reloadedService && (
                  <p className="help">
                    {es.operations.detail.planningLabel}:{" "}
                    {formatOperationPlanningStatus(
                      controller.alert.reloadedService.planning_status,
                    )}{" "}
                    · {es.operations.detail.executionLabel}:{" "}
                    {formatOperationExecutionStatus(
                      controller.alert.reloadedService.execution_status,
                    )}{" "}
                    · {es.operations.columns.assignment}:{" "}
                    {formatOperationAssignmentSummary(controller.alert.reloadedService.assignment)}{" "}
                    ·{" "}
                    {es.operations.detail.revisionLabel(controller.alert.reloadedService.revision)}
                  </p>
                )}
            </div>
          </div>
          <div className="actions">
            <Button onClick={controller.dismissAlert}>{es.operations.actions.close}</Button>
          </div>
        </div>
      )}
    </div>
  );
}
