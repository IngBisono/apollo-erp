import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ArchiveX, ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";
import { type RefObject, useCallback, useMemo, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationService, OperationsApi } from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import { OperationActionDialogHost, type OperationActionRequest } from "./OperationActionDialogs";
import { OperationAttentionBadges } from "./OperationAttentionBadges";
import { OperationsHistoryPanel } from "./OperationsHistoryPanel";
import {
  formatOperationAsOf,
  formatOperationAssignmentSummary,
  formatOperationDateTime,
  formatOperationExecutionStatus,
  formatOperationLanguage,
  formatOperationModeSummary,
  formatOperationPlanningStatus,
  formatOperationWithdrawal,
} from "./operations-helpers";
import { OperationStartFeedbackBanner, useOperationStartCommand } from "./operations-start";

function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && (error.status === 404 || error.code === "not_found");
}

export function OperationDetailView({
  operationsApi,
  membership,
  csrfToken,
  serviceId,
  headingRef,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  serviceId: string;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const canDispatch = hasCapability(membership, "operations.dispatch");
  const canTransition = hasCapability(membership, "operations.transition");
  const canViewReservations = hasCapability(membership, "reservations.view");
  const [activeAction, setActiveAction] = useState<OperationActionRequest | null>(null);

  const detailQuery = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "detail", serviceId),
    queryFn: ({ signal }) => operationsApi.getService(membership, serviceId, signal),
  });

  const handleMutationCompleted = useCallback(
    (updated: OperationService) => {
      setActiveAction(null);
      queryClient.setQueryData(
        scopedQueryKey(membership, "operations", "detail", serviceId),
        updated,
      );
      void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "operations") });
    },
    [membership, queryClient, serviceId],
  );

  const startController = useOperationStartCommand({
    operationsApi,
    membership,
    csrfToken,
    onSuccess: handleMutationCompleted,
  });

  const service = detailQuery.data;

  const sortedStops = useMemo(() => {
    if (!service) return [];
    return [...service.stops].sort((a, b) => a.position - b.position);
  }, [service]);

  if (detailQuery.isError && isNotFoundError(detailQuery.error)) {
    return (
      <div className="business-page">
        <StatePanel
          kind="empty"
          title={es.operations.notFoundTitle}
          description={es.operations.notFoundDescription}
        />
        <div className="actions">
          <Link to="/app/operaciones" className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.operations.actions.backToBoard}
          </Link>
        </div>
      </div>
    );
  }

  if (!service) {
    if (detailQuery.isPending) {
      return (
        <div className="business-page">
          <StatePanel kind="loading" title={es.operations.table.loadingTitle} />
        </div>
      );
    }
    if (detailQuery.isError) {
      return (
        <div className="business-page">
          <StatePanel
            kind="error"
            title={es.operations.errors.loadDetailFailed}
            description={detailQuery.error.message}
            onRetry={() => void detailQuery.refetch()}
          />
        </div>
      );
    }
    return null;
  }

  const canStartNow =
    service.execution_status === "pending" &&
    service.planning_status === "assigned" &&
    !service.route_changed;
  const startBlockedReason = service.route_changed
    ? es.operations.startBlockedRouteChanged
    : service.planning_status !== "assigned"
      ? es.operations.startBlockedUnassigned
      : null;

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.operations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.operations.detail.title(service.code)}
          </h1>
          <p className="muted">
            {service.holder_name} · {es.operations.detail.revisionLabel(service.revision)} ·{" "}
            {formatOperationAsOf(service.as_of)}
          </p>
        </div>
        <div className="actions">
          <Link to="/app/operaciones" className="button-link">
            <ArrowLeft aria-hidden="true" />
            {es.operations.actions.backToBoard}
          </Link>
          {canViewReservations && (
            <Link
              to="/app/reservaciones/$reservationId"
              params={{ reservationId: service.reservation_id }}
              className="button-link"
            >
              <ExternalLink aria-hidden="true" />
              {es.operations.actions.viewReservation}
            </Link>
          )}
          <Button pending={detailQuery.isFetching} onClick={() => void detailQuery.refetch()}>
            <RefreshCw aria-hidden="true" />
            {es.operations.refresh.button}
          </Button>
        </div>
      </div>

      {detailQuery.isError && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.operations.errors.loadDetailFailed}</p>
              <p>
                {es.operations.refresh.staleDescription} ({detailQuery.error.message})
              </p>
            </div>
          </div>
          <div className="actions">
            <Button pending={detailQuery.isFetching} onClick={() => void detailQuery.refetch()}>
              <RefreshCw aria-hidden="true" />
              {es.catalog.actions.retry}
            </Button>
          </div>
        </div>
      )}

      {service.closed && (
        <div className="status lab-notice">
          <p className="state-title notice-title">
            <ArchiveX aria-hidden="true" />
            {es.operations.withdrawn.detailTitle(formatOperationWithdrawal(service.closed_cause))}
          </p>
          {service.closed_cause && (
            <p>{es.operations.withdrawn.detailDescription[service.closed_cause]}</p>
          )}
        </div>
      )}

      {service.route_changed && !service.closed && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.operations.routeChangedBannerTitle}</p>
              <p>{es.operations.routeChangedBannerDescription}</p>
            </div>
          </div>
          {canDispatch && (
            <div className="actions">
              <Button
                variant="primary"
                onClick={() => setActiveAction({ kind: "route_review", serviceId: service.id })}
              >
                {es.operations.actions.reviewChange}
              </Button>
            </div>
          )}
        </div>
      )}

      <OperationStartFeedbackBanner controller={startController} />

      <div className="reservation-detail-grid">
        <section className="editor home-card" aria-labelledby="op-data-heading">
          <h2 id="op-data-heading">{es.operations.detail.operationalDataHeading}</h2>
          <dl className="context-details">
            <dt>{es.operations.columns.code}</dt>
            <dd>{service.code}</dd>
            <dt>{es.operations.columns.holder}</dt>
            <dd>{service.holder_name}</dd>
            <dt>{es.reservations.routes.lead}</dt>
            <dd>{service.lead_name ?? service.holder_name}</dd>
            <dt>{es.reservations.routes.type}</dt>
            <dd>{es.reservations.routes.kinds[service.kind]}</dd>
            <dt>{es.operations.detail.scheduledAtLabel}</dt>
            <dd>{formatOperationDateTime(service.scheduled_at)}</dd>
            <dt>{es.operations.columns.mode}</dt>
            <dd>{formatOperationModeSummary(service.mode)}</dd>
            <dt>{es.operations.columns.flight}</dt>
            <dd>{service.flight ?? es.operations.detail.emptyValue}</dd>
            <dt>{es.operations.columns.passengers}</dt>
            <dd>{formatPassengersCompact(service.adults, service.children, service.infants)}</dd>
            <dt>{es.operations.detail.phoneLabel}</dt>
            <dd>{service.phone ?? es.operations.detail.emptyValue}</dd>
            <dt>{es.operations.detail.languageLabel}</dt>
            <dd>{formatOperationLanguage(service.language)}</dd>
            <dt>{es.operations.columns.route}</dt>
            <dd>
              {service.origin_name ?? es.reservations.unavailableLabel} →{" "}
              {service.destination_name ?? es.reservations.unavailableLabel}
            </dd>
            <dt>{es.operations.columns.attention}</dt>
            <dd>
              <OperationAttentionBadges attention={service.attention} />
            </dd>
          </dl>
        </section>

        <section className="editor home-card" aria-labelledby="op-state-heading">
          <h2 id="op-state-heading">{es.operations.detail.stateAssignmentHeading}</h2>
          <dl className="context-details">
            <dt>{es.operations.detail.planningLabel}</dt>
            <dd>{formatOperationPlanningStatus(service.planning_status)}</dd>
            <dt>{es.operations.detail.executionLabel}</dt>
            <dd>
              {service.closed
                ? es.operations.retired
                : formatOperationExecutionStatus(service.execution_status)}
            </dd>
            <dt>
              {service.closed
                ? es.operations.withdrawn.assignmentLabel
                : es.operations.columns.assignment}
            </dt>
            <dd>{formatOperationAssignmentSummary(service.assignment)}</dd>
          </dl>

          {!service.closed && (
            <div className="actions operation-detail-actions">
              {canDispatch && service.route_changed && (
                <Button
                  onClick={() => setActiveAction({ kind: "route_review", serviceId: service.id })}
                >
                  {es.operations.actions.reviewChange}
                </Button>
              )}
              {canDispatch && service.execution_status !== "completed" && (
                <Button onClick={() => setActiveAction({ kind: "assign", serviceId: service.id })}>
                  {service.planning_status === "assigned"
                    ? es.operations.actions.changeAssignment
                    : es.operations.actions.assign}
                </Button>
              )}
              {canDispatch &&
                service.execution_status === "pending" &&
                service.planning_status === "assigned" && (
                  <Button
                    onClick={() => setActiveAction({ kind: "unassign", serviceId: service.id })}
                  >
                    {es.operations.actions.unassign}
                  </Button>
                )}
              {canTransition && service.execution_status === "pending" && (
                <Button
                  variant={canStartNow ? "primary" : "default"}
                  disabled={!canStartNow || startController.pending}
                  pending={startController.startingServiceId === service.id}
                  pendingLabel={es.operations.actions.starting}
                  aria-describedby={startBlockedReason ? "detail-start-blocked" : undefined}
                  onClick={() => void startController.startService(service)}
                >
                  {es.operations.actions.start}
                </Button>
              )}
              {canTransition && service.execution_status === "in_progress" && (
                <>
                  <Button
                    variant="primary"
                    onClick={() => setActiveAction({ kind: "complete", serviceId: service.id })}
                  >
                    {es.operations.actions.complete}
                  </Button>
                  <Button
                    onClick={() =>
                      setActiveAction({ kind: "return_to_pending", serviceId: service.id })
                    }
                  >
                    {es.operations.actions.returnToPending}
                  </Button>
                </>
              )}
              {canTransition && service.execution_status === "completed" && (
                <Button onClick={() => setActiveAction({ kind: "reopen", serviceId: service.id })}>
                  {es.operations.actions.reopen}
                </Button>
              )}
            </div>
          )}
          {!service.closed &&
            canTransition &&
            service.execution_status === "pending" &&
            startBlockedReason && (
              <p id="detail-start-blocked" className="help operation-start-hint">
                {startBlockedReason}
              </p>
            )}
        </section>

        <section className="editor home-card" aria-labelledby="op-stops-heading">
          <h2 id="op-stops-heading">{es.operations.detail.stopsHeading}</h2>
          <ol className="operation-stops-list">
            {sortedStops.map((stop) => {
              const kindLabel =
                stop.stop_type === "pickup"
                  ? es.operations.detail.pickupStop
                  : es.operations.detail.dropoffStop;
              return (
                <li key={stop.id} className="operation-stop-item">
                  <strong>{es.operations.detail.stopOrderLabel(stop.position, kindLabel)}</strong>
                  <span>{stop.place_name ?? es.reservations.unavailableLabel}</span>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="editor home-card" aria-labelledby="op-notes-heading">
          <h2 id="op-notes-heading">{es.operations.detail.notesHeading}</h2>
          <dl className="context-details">
            <dt>{es.operations.detail.publicNotesLabel}</dt>
            <dd>{service.public_notes ?? es.operations.detail.noNotes}</dd>
            <dt>{es.operations.detail.internalNotesLabel}</dt>
            <dd className="internal-note-box">
              {service.internal_notes ?? es.operations.detail.noNotes}
            </dd>
          </dl>
        </section>
      </div>

      <OperationsHistoryPanel
        operationsApi={operationsApi}
        membership={membership}
        serviceId={service.id}
        serviceCode={service.code}
      />

      <OperationActionDialogHost
        action={service.closed ? null : activeAction}
        onClose={() => setActiveAction(null)}
        onCompleted={handleMutationCompleted}
        onSwitchAction={setActiveAction}
        operationsApi={operationsApi}
        membership={membership}
        csrfToken={csrfToken}
      />
    </div>
  );
}
