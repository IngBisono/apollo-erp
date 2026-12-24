import { Link } from "@tanstack/react-router";
import { type ReactNode, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { OperationsApi, OperationUnplannedService } from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
import { Button } from "../../components/Button";
import { es } from "../../i18n/es";
import { formatCatalogActorLabel } from "../catalog/catalog-format";
import { formatPassengersCompact } from "../reservations/reservation-helpers";
import {
  formatOperationDateTime,
  formatOperationLanguage,
  formatOperationModeSummary,
  formatOperationServiceCode,
} from "./operations-helpers";
import { RegularizationDialog } from "./RegularizationDialog";
import { RegularizationHistoryPanel, useRegularizationEvents } from "./RegularizationHistoryPanel";
import {
  formatEvidence,
  formatOperationOrigin,
  type RegularizationAction,
  regularizationActions,
} from "./unplanned-helpers";

const copy = es.operations.unplanned;
const empty = es.operations.detail.emptyValue;
const place = (name: string | null) => name ?? es.reservations.unavailableLabel;

export function UnplannedServicePanel({
  operationsApi,
  membership,
  csrfToken,
  service,
  onCompleted,
}: {
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
  service: OperationUnplannedService;
  onCompleted: (updated: OperationUnplannedService) => void;
}) {
  const [action, setAction] = useState<RegularizationAction | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { declared, differences, regularization, evidence, authorization } = service.unplanned;
  // The event that opens the history carries who registered it; a very long history hides it.
  const registration = useRegularizationEvents(
    operationsApi,
    membership,
    service.id,
    1,
  ).data?.data.find((event) => event.before === null);
  const linked = regularization.status === "regularized";
  const actions = hasCapability(membership, "operations.dispatch")
    ? regularizationActions(service)
    : [];

  const withDifference = (
    field: (typeof differences)[number],
    declaredValue: string,
    reservationValue: string,
  ): ReactNode => (
    <>
      {declaredValue}
      {differences.includes(field) && (
        <>
          <br />
          <strong>{copy.detail.reservationValue(reservationValue)}</strong>
        </>
      )}
    </>
  );

  return (
    <>
      <div className="reservation-detail-grid">
        <section className="editor home-card" aria-labelledby="unplanned-status-heading">
          <h2 id="unplanned-status-heading" ref={headingRef} tabIndex={-1}>
            {copy.detail.regularizationHeading}
          </h2>
          <dl className="context-details">
            <dt>{copy.detail.originLabel}</dt>
            <dd>{formatOperationOrigin(service)}</dd>
            <dt>{es.operations.columns.status}</dt>
            <dd>
              <span className="badge">{copy.statuses[regularization.status]}</span>
            </dd>
            <dt>{copy.detail.reservationLabel}</dt>
            <dd>{formatOperationServiceCode(service)}</dd>
            {regularization.resolution && (
              <>
                <dt>{copy.detail.resolutionLabel}</dt>
                <dd>{regularization.resolution}</dd>
              </>
            )}
          </dl>
          {linked && (
            <p>
              {differences.length > 0
                ? copy.detail.differences(
                    differences.map((field) => copy.detail.differenceNames[field]).join(", "),
                  )
                : copy.detail.noDifferences}
            </p>
          )}
          {service.unplanned.declared_applies ? (
            <p>{copy.detail.declaredApplies}</p>
          ) : (
            linked && !service.closed && <p>{copy.detail.reservationApplies}</p>
          )}
          {linked && service.closed && <p>{copy.detail.undoBlocked}</p>}
          <div className="actions operation-detail-actions">
            {actions.map((item) => (
              <Button
                key={item}
                onClick={(event) => {
                  triggerRef.current = event.currentTarget;
                  setAction(item);
                }}
              >
                {copy.actions[item]}
              </Button>
            ))}
            <Link to="/app/operaciones/sin-regularizar" className="button-link">
              {copy.trayLink}
            </Link>
          </div>
        </section>

        <section className="editor home-card" aria-labelledby="unplanned-declared-heading">
          <h2 id="unplanned-declared-heading">{copy.detail.declaredHeading}</h2>
          <dl className="context-details">
            <dt>{es.reservations.routes.lead}</dt>
            <dd>{declared.lead_name}</dd>
            <dt>{es.operations.detail.scheduledAtLabel}</dt>
            <dd>
              {withDifference(
                "scheduled_at",
                formatOperationDateTime(declared.scheduled_at),
                formatOperationDateTime(service.scheduled_at),
              )}
            </dd>
            <dt>{es.reservations.form.fields.origin_id}</dt>
            <dd>
              {withDifference("origin", place(declared.origin_name), place(service.origin_name))}
            </dd>
            <dt>{es.reservations.form.fields.destination_id}</dt>
            <dd>
              {withDifference(
                "destination",
                place(declared.destination_name),
                place(service.destination_name),
              )}
            </dd>
            <dt>{es.operations.columns.passengers}</dt>
            <dd>
              {withDifference(
                "passengers",
                formatPassengersCompact(declared.adults, declared.children, declared.infants),
                formatPassengersCompact(service.adults, service.children, service.infants),
              )}
            </dd>
            <dt>{es.operations.columns.mode}</dt>
            <dd>{formatOperationModeSummary(declared.mode)}</dd>
            <dt>{es.operations.columns.flight}</dt>
            <dd>{declared.flight ?? empty}</dd>
            <dt>{es.operations.detail.phoneLabel}</dt>
            <dd>{declared.phone ?? empty}</dd>
            <dt>{es.operations.detail.languageLabel}</dt>
            <dd>{formatOperationLanguage(declared.language)}</dd>
          </dl>
        </section>

        <section className="editor home-card" aria-labelledby="unplanned-authorization-heading">
          <h2 id="unplanned-authorization-heading">{copy.detail.authorizationHeading}</h2>
          <dl className="context-details">
            <dt>{copy.detail.registeredByLabel}</dt>
            <dd>
              {registration
                ? formatCatalogActorLabel(registration.actor_user_id, registration.actor_name)
                : copy.detail.registeredByFallback}
            </dd>
            <dt>{copy.register.authorizedBy}</dt>
            <dd>{authorization.authorized_by}</dd>
            <dt>{copy.register.authorizationReason}</dt>
            <dd>{authorization.reason}</dd>
            <dt>{copy.detail.evidenceLabel}</dt>
            <dd>{formatEvidence(evidence)}</dd>
            <dt>{copy.detail.evidenceNoteLabel}</dt>
            <dd>{evidence.note ?? empty}</dd>
            <dt>{copy.detail.claimedAgencyLabel}</dt>
            <dd>
              {service.unplanned.claimed_agency
                ? copy.detail.unverified(service.unplanned.claimed_agency.name)
                : empty}
            </dd>
            <dt>{copy.detail.internalNoteLabel}</dt>
            <dd>{declared.internal_note ?? empty}</dd>
          </dl>
        </section>
      </div>

      <RegularizationHistoryPanel
        operationsApi={operationsApi}
        membership={membership}
        serviceId={service.id}
      />

      {action && (
        <RegularizationDialog
          key={action}
          action={action}
          initialService={service}
          operationsApi={operationsApi}
          membership={membership}
          csrfToken={csrfToken}
          onClose={() => setAction(null)}
          onCompleted={(updated) => {
            setAction(null);
            onCompleted(updated);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const trigger = triggerRef.current;
            (trigger?.isConnected ? trigger : headingRef.current)?.focus();
          }}
        />
      )}
    </>
  );
}
