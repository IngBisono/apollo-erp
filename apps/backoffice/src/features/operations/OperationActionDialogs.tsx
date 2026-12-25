import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronRight, Clock, Plus, Trash2 } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { type Path, useFieldArray, useWatch } from "react-hook-form";
import type { Membership } from "../../api/identity-response";
import {
  NO_SHOW_CHANNELS,
  NO_SHOW_MAX_CONTACT_ATTEMPTS,
  NO_SHOW_RESULTS,
  type OperationDriverOption,
  type OperationMissionResources,
  type OperationResourceReason,
  type OperationService,
  type OperationSupplier,
  type OperationsApi,
  type OperationTransferService,
  type OperationTransitionInput,
  type OperationVehicleOption,
} from "../../api/operations-api";
import { hasCapability } from "../../app/navigation";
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
import { extractSantoDomingoDateTime } from "../reservations/santo-domingo-time";
import {
  formatDriverLanguagesList,
  formatDriverWarningsList,
  formatResourceReason,
  formatResourceReasonsList,
  isEligibilityConflictCode,
  normalizeResourceSearchText,
  partitionResourceOptions,
} from "./fleet-helpers";
import {
  type AssignCommandBody,
  type AssignFormValues,
  buildAssignCommandBody,
  buildRouteReviewCommandBody,
  buildTransitionCommandBody,
  buildUnassignCommandBody,
  computeNoShowWaitMinutes,
  emptyNoShowContactAttempt,
  findPendingRouteChangeEvent,
  formatOperationAssignmentSummary,
  formatOperationChangedFields,
  formatOperationDateHeading,
  formatOperationDateTime,
  formatOperationExcursionPickupSummary,
  formatOperationExecutionStatus,
  formatOperationModeSummary,
  formatOperationPlanningStatus,
  formatOperationServiceCode,
  formatOperationTime,
  type NoShowFormValues,
  type ReasonFormValues,
  type RouteReviewCommandBody,
  type RouteReviewFormValues,
  validateAssignDraft,
  validateNoShowDraft,
  validateReasonDraft,
  validateRouteReviewDraft,
} from "./operations-helpers";

export type OperationActionRequest =
  | { kind: "assign"; serviceId: string }
  | { kind: "unassign"; serviceId: string }
  | { kind: "route_review"; serviceId: string }
  | { kind: "complete"; serviceId: string }
  | { kind: "return_to_pending"; serviceId: string }
  | { kind: "reopen"; serviceId: string }
  | { kind: "no_show"; serviceId: string }
  | { kind: "correct_no_show_pending"; serviceId: string }
  | { kind: "correct_no_show_in_progress"; serviceId: string };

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
      <dd>{formatOperationServiceCode(service)}</dd>
      <dt>{es.operations.columns.holder}</dt>
      <dd>{service.holder_name ?? es.operations.noReservation}</dd>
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
  "assignment.driver_id": "driver_id",
  "assignment.vehicle_id": "vehicle_id",
  "assignment.driver_name": "driver_name",
  "assignment.vehicle_label": "vehicle_label",
  supplier_id: "supplier_id",
  driver_id: "driver_id",
  vehicle_id: "vehicle_id",
  accept_overlap: "accept_overlap",
  driver_name: "driver_name",
  vehicle_label: "vehicle_label",
  reason: "reason",
};

const assignAllowedFields = new Set<keyof AssignFormValues>([
  "kind",
  "driver_id",
  "vehicle_id",
  "accept_overlap",
  "driver_name",
  "vehicle_label",
  "supplier_id",
  "reason",
]);

function EligibilityConflictAlert({ messages }: { messages: readonly string[] | null }) {
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (messages && messages.length > 0) {
      alertRef.current?.focus();
    }
  }, [messages]);

  if (!messages || messages.length === 0) return null;
  return (
    <div ref={alertRef} className="conflict-banner" role="alert" tabIndex={-1}>
      <div className="conflict-banner-body">
        <AlertTriangle aria-hidden="true" />
        <div>
          <p className="state-title">{es.operations.assignment.eligibility409Title}</p>
          <ul className="catalog-change-list">
            {messages.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function OverlapAcceptanceBox({
  overlapMinutes,
  checked,
  disabled,
  error,
  checkboxRef,
  onChange,
}: {
  overlapMinutes: number;
  checked: boolean;
  disabled: boolean;
  error?: string;
  checkboxRef?: RefObject<HTMLInputElement | null>;
  onChange: (nextChecked: boolean) => void;
}) {
  const checkboxId = useId();
  const errorId = useId();
  return (
    <div className="status lab-notice story-stack">
      <p className="state-title notice-title">
        <AlertTriangle aria-hidden="true" />
        <span>{es.operations.assignment.overlapNoticeTitle(overlapMinutes)}</span>
      </p>
      <p>{es.operations.assignment.overlapNoticeDescription}</p>
      <label className="catalog-checkbox" htmlFor={checkboxId}>
        <input
          ref={checkboxRef}
          id={checkboxId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>{es.operations.assignment.acceptOverlapLabel(overlapMinutes)} *</span>
      </label>
      {error && (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function EmptyFleetNotice({
  missingDrivers,
  missingVehicles,
  canDispatch,
  onNavigate,
}: {
  missingDrivers: boolean;
  missingVehicles: boolean;
  canDispatch: boolean;
  onNavigate: () => void;
}) {
  if (!missingDrivers && !missingVehicles) return null;
  const title =
    missingDrivers && missingVehicles
      ? es.operations.assignment.emptyBothTitle
      : missingDrivers
        ? es.operations.assignment.emptyDriversTitle
        : es.operations.assignment.emptyVehiclesTitle;
  return (
    <div className="status lab-notice story-stack" role="status">
      <p className="state-title">{title}</p>
      <p>{es.operations.assignment.emptyFleetDescription}</p>
      {canDispatch && (
        <div className="actions">
          {missingDrivers && (
            <Link to="/app/operaciones/choferes" className="button-link" onClick={onNavigate}>
              {es.operations.assignment.registerDriversLink}
            </Link>
          )}
          {missingVehicles && (
            <Link to="/app/operaciones/vehiculos" className="button-link" onClick={onNavigate}>
              {es.operations.assignment.registerVehiclesLink}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

type FleetResourceOptionBase = {
  id: string;
  name: string;
  eligibility: OperationDriverOption["eligibility"];
  reasons: readonly OperationResourceReason[];
};

const FLEET_FILTER_THRESHOLD = 8;
const FLEET_SCROLL_THRESHOLD = 5;

function FleetResourceOptionsList<TOption extends FleetResourceOptionBase>({
  options,
  legend,
  selectedId,
  disabled,
  error,
  firstEligibleInputRef,
  filterInputRef,
  filterLabel,
  filterPlaceholder,
  getSearchText,
  renderMeta,
  renderWarnings,
  formatBlockedReason,
  formatOverlapReason,
  onSelect,
}: {
  options: readonly TOption[];
  legend: string;
  selectedId: string;
  disabled: boolean;
  error?: string;
  firstEligibleInputRef?: RefObject<HTMLInputElement | null>;
  filterInputRef?: RefObject<HTMLInputElement | null>;
  filterLabel: string;
  filterPlaceholder: string;
  getSearchText: (option: TOption) => string;
  renderMeta: (option: TOption) => ReactNode;
  renderWarnings?: (option: TOption) => ReactNode;
  formatBlockedReason: (option: TOption) => string | null;
  formatOverlapReason: (option: TOption) => string | null;
  onSelect: (id: string) => void;
}) {
  const legendId = useId();
  const errorId = useId();
  const radioName = useId();
  const filterId = useId();
  const blockedPanelId = useId();

  const ordered = useMemo(() => partitionResourceOptions(options), [options]);
  const allSelectable = useMemo(
    () => ordered.filter((item) => item.eligibility !== "blocked"),
    [ordered],
  );
  const allBlocked = useMemo(
    () => ordered.filter((item) => item.eligibility === "blocked"),
    [ordered],
  );

  const hasNoSelectable = allSelectable.length === 0;
  const [blockedOpen, setBlockedOpen] = useState(hasNoSelectable);
  const [filterText, setFilterText] = useState("");

  useEffect(() => {
    if (hasNoSelectable) {
      setBlockedOpen(true);
    }
  }, [hasNoSelectable]);

  const showFilter = options.length > FLEET_FILTER_THRESHOLD;
  const normalizedQuery = showFilter ? normalizeResourceSearchText(filterText) : "";

  const matchesQuery = useCallback(
    (option: TOption) => {
      if (!normalizedQuery) return true;
      if (option.id === selectedId) return true;
      return normalizeResourceSearchText(getSearchText(option)).includes(normalizedQuery);
    },
    [getSearchText, normalizedQuery, selectedId],
  );

  const filteredSelectable = useMemo(
    () => (normalizedQuery ? allSelectable.filter(matchesQuery) : allSelectable),
    [allSelectable, matchesQuery, normalizedQuery],
  );

  const filteredBlocked = useMemo(
    () => (normalizedQuery ? allBlocked.filter(matchesQuery) : allBlocked),
    [allBlocked, matchesQuery, normalizedQuery],
  );

  function renderOption(option: TOption, isFirstSelectable: boolean) {
    const isBlocked = option.eligibility === "blocked";
    const isOverlap = option.eligibility === "reason_required";
    const reasonText = isBlocked
      ? formatBlockedReason(option)
      : isOverlap
        ? formatOverlapReason(option)
        : null;

    return (
      <label
        key={option.id}
        className={
          isBlocked
            ? "rate-option-card fleet-resource-card fleet-resource-card-disabled"
            : "rate-option-card fleet-resource-card"
        }
      >
        <input
          ref={isFirstSelectable ? firstEligibleInputRef : undefined}
          type="radio"
          name={radioName}
          value={option.id}
          checked={selectedId === option.id}
          disabled={disabled || isBlocked}
          onFocus={(event) => {
            const card = event.currentTarget.closest<HTMLElement>(".fleet-resource-card");
            if (card && typeof card.scrollIntoView === "function") {
              card.scrollIntoView({ block: "nearest", inline: "nearest" });
            }
          }}
          onChange={() => onSelect(option.id)}
        />
        <span className="fleet-resource-card-body">
          {renderMeta(option)}
          {renderWarnings?.(option)}
          {isOverlap && reasonText && (
            <span className="badge badge-attention-warn">{reasonText}</span>
          )}
          {isBlocked && reasonText && <span className="badge badge-inactive">{reasonText}</span>}
        </span>
      </label>
    );
  }

  return (
    <fieldset
      className="rate-options-box story-stack"
      aria-labelledby={legendId}
      aria-invalid={error ? "true" : undefined}
      aria-describedby={error ? errorId : undefined}
    >
      <legend id={legendId}>{legend} *</legend>
      {showFilter && (
        <div className="field fleet-filter-field">
          <label htmlFor={filterId}>{filterLabel}</label>
          <input
            ref={filterInputRef}
            id={filterId}
            type="search"
            className="input"
            value={filterText}
            placeholder={filterPlaceholder}
            disabled={disabled}
            onChange={(event) => setFilterText(event.target.value)}
          />
        </div>
      )}
      {allSelectable.length > 0 ? (
        <div className="fleet-resource-group">
          <p className="help">{es.operations.assignment.eligibleGroupLabel}</p>
          {filteredSelectable.length > 0 ? (
            <div
              className={
                filteredSelectable.length > FLEET_SCROLL_THRESHOLD
                  ? "rate-options-list fleet-options-scroll"
                  : "rate-options-list"
              }
            >
              {filteredSelectable.map((item, index) => renderOption(item, index === 0))}
            </div>
          ) : (
            <p className="help" role="status">
              {es.operations.assignment.noFilteredEligibleOptions}
            </p>
          )}
        </div>
      ) : (
        <p className="help" role="status">
          {es.operations.assignment.noEligibleOptionsAvailable}
        </p>
      )}
      {allBlocked.length > 0 && (
        <div className="fleet-blocked-section">
          <button
            type="button"
            className="fleet-blocked-toggle"
            aria-expanded={blockedOpen}
            aria-controls={blockedPanelId}
            onClick={() => setBlockedOpen((prev) => !prev)}
          >
            <ChevronRight
              aria-hidden="true"
              className={
                blockedOpen
                  ? "fleet-blocked-chevron fleet-blocked-chevron-open"
                  : "fleet-blocked-chevron"
              }
            />
            <span>{es.operations.assignment.blockedGroupLabel(filteredBlocked.length)}</span>
          </button>
          {blockedOpen && (
            <div id={blockedPanelId} className="fleet-resource-group">
              {filteredBlocked.length > 0 ? (
                <div className="rate-options-list">
                  {filteredBlocked.map((item) => renderOption(item, false))}
                </div>
              ) : (
                <p className="help">{es.operations.assignment.noFilteredBlockedOptions}</p>
              )}
            </div>
          )}
        </div>
      )}
      {error && (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}

function FleetDriverOptionsList({
  drivers,
  overlapMinutes,
  selectedDriverId,
  disabled,
  error,
  firstEligibleInputRef,
  filterInputRef,
  onSelect,
}: {
  drivers: readonly OperationDriverOption[];
  overlapMinutes: number;
  selectedDriverId: string;
  disabled: boolean;
  error?: string;
  firstEligibleInputRef?: RefObject<HTMLInputElement | null>;
  filterInputRef?: RefObject<HTMLInputElement | null>;
  onSelect: (driverId: string) => void;
}) {
  return (
    <FleetResourceOptionsList
      options={drivers}
      legend={es.operations.assignment.ownDriverSelectLabel}
      selectedId={selectedDriverId}
      disabled={disabled}
      error={error}
      firstEligibleInputRef={firstEligibleInputRef}
      filterInputRef={filterInputRef}
      filterLabel={es.operations.assignment.filterDriversLabel}
      filterPlaceholder={es.operations.assignment.filterDriversPlaceholder}
      getSearchText={(driver) => driver.name}
      renderMeta={(driver) => {
        const languagesText =
          driver.languages.length > 0 ? formatDriverLanguagesList(driver.languages) : null;
        return (
          <>
            <strong>{driver.name}</strong>
            {languagesText && <span className="help">{languagesText}</span>}
          </>
        );
      }}
      renderWarnings={(driver) =>
        driver.warnings.length > 0 ? (
          <span className="badge badge-attention-warn">
            {formatDriverWarningsList(driver.warnings)}
          </span>
        ) : null
      }
      formatBlockedReason={(driver) =>
        driver.reasons.length > 0 ? formatResourceReasonsList(driver.reasons, overlapMinutes) : null
      }
      formatOverlapReason={(driver) =>
        driver.reasons.length > 0 ? formatResourceReasonsList(driver.reasons, overlapMinutes) : null
      }
      onSelect={onSelect}
    />
  );
}

function FleetVehicleOptionsList({
  vehicles,
  overlapMinutes,
  servicePassengers,
  selectedVehicleId,
  disabled,
  error,
  firstEligibleInputRef,
  filterInputRef,
  onSelect,
}: {
  vehicles: readonly OperationVehicleOption[];
  overlapMinutes: number;
  servicePassengers: number;
  selectedVehicleId: string;
  disabled: boolean;
  error?: string;
  firstEligibleInputRef?: RefObject<HTMLInputElement | null>;
  filterInputRef?: RefObject<HTMLInputElement | null>;
  onSelect: (vehicleId: string) => void;
}) {
  return (
    <FleetResourceOptionsList
      options={vehicles}
      legend={es.operations.assignment.ownVehicleSelectLabel}
      selectedId={selectedVehicleId}
      disabled={disabled}
      error={error}
      firstEligibleInputRef={firstEligibleInputRef}
      filterInputRef={filterInputRef}
      filterLabel={es.operations.assignment.filterVehiclesLabel}
      filterPlaceholder={es.operations.assignment.filterVehiclesPlaceholder}
      getSearchText={(vehicle) => [vehicle.name, vehicle.plate ?? ""].filter(Boolean).join(" ")}
      renderMeta={(vehicle) => {
        const titleParts = [vehicle.name, vehicle.plate, vehicle.vehicle_type].filter(Boolean);
        const capacityText = es.operations.assignment.vehicleCapacitySummary(
          vehicle.passenger_capacity,
          vehicle.luggage_capacity,
          servicePassengers,
        );
        return (
          <>
            <strong>{titleParts.join(" · ")}</strong>
            <span className="help">{capacityText}</span>
          </>
        );
      }}
      formatBlockedReason={(vehicle) =>
        vehicle.reasons.length > 0
          ? formatResourceReasonsList(
              vehicle.reasons,
              overlapMinutes,
              vehicle.passenger_capacity,
              servicePassengers,
            )
          : null
      }
      formatOverlapReason={(vehicle) =>
        vehicle.reasons.length > 0
          ? formatResourceReasonsList(
              vehicle.reasons,
              overlapMinutes,
              vehicle.passenger_capacity,
              servicePassengers,
            )
          : null
      }
      onSelect={onSelect}
    />
  );
}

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
  const canDispatch = hasCapability(membership, "operations.dispatch");

  const supplierSelectId = useId();
  const supplierErrorId = useId();
  const reasonInputId = useId();
  const reasonErrorId = useId();
  const saveBlockedId = useId();
  const firstEligibleDriverRef = useRef<HTMLInputElement | null>(null);
  const driverFilterInputRef = useRef<HTMLInputElement | null>(null);
  const firstEligibleVehicleRef = useRef<HTMLInputElement | null>(null);
  const vehicleFilterInputRef = useRef<HTMLInputElement | null>(null);
  const acceptOverlapCheckboxRef = useRef<HTMLInputElement | null>(null);
  const feedback = useOperationMutationFeedback(operationsApi, membership, initialService.id);
  const [eligibilityAlert, setEligibilityAlert] = useState<readonly string[] | null>(null);
  const [overlapConflictDetected, setOverlapConflictDetected] = useState(false);
  const [assignedIneligible, setAssignedIneligible] = useState<{
    driver: string | null;
    vehicle: string | null;
  }>({ driver: null, vehicle: null });
  const reconciledKeyRef = useRef<string | null>(null);
  const resourcesDataRef = useRef<OperationMissionResources | undefined>(undefined);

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
  const requiresOverlapRef = useRef(false);

  const defaultValues: AssignFormValues = useMemo(() => {
    if (initialService.type === "excursion") {
      return {
        kind: "supplier",
        driver_id: "",
        vehicle_id: "",
        accept_overlap: false,
        driver_name: "",
        vehicle_label: "",
        supplier_id: initialService.assignment?.supplier_id ?? "",
        reason: "",
      };
    }
    if (initialService.assignment?.kind === "supplier") {
      return {
        kind: "supplier",
        driver_id: "",
        vehicle_id: "",
        accept_overlap: false,
        driver_name: initialService.assignment.driver_name ?? "",
        vehicle_label: initialService.assignment.vehicle_label ?? "",
        supplier_id: initialService.assignment.supplier_id,
        reason: "",
      };
    }
    if (initialService.assignment?.kind === "own") {
      return {
        kind: "own",
        driver_id: initialService.assignment.driver_id ?? "",
        vehicle_id: initialService.assignment.vehicle_id ?? "",
        accept_overlap: false,
        driver_name: "",
        vehicle_label: "",
        supplier_id: "",
        reason: "",
      };
    }
    return {
      kind: "own",
      driver_id: "",
      vehicle_id: "",
      accept_overlap: false,
      driver_name: "",
      vehicle_label: "",
      supplier_id: "",
      reason: "",
    };
  }, [initialService]);

  const resourcesQueryRef = useRef<{
    refetch: () => Promise<{ data?: OperationMissionResources }>;
  } | null>(null);
  const setValueRef = useRef<((name: keyof AssignFormValues, val: never) => void) | null>(null);

  const controller = useServerValidatedForm<AssignFormValues, OperationService, AssignCommandBody>({
    defaultValues,
    allowedFields: assignAllowedFields,
    fieldAliases: assignFieldAliases,
    expectedRevision: baseService.revision,
    prepareCommandPayload: (values) => {
      const freshResources = resourcesDataRef.current;
      const sanitizedValues =
        baseServiceRef.current.type === "transfer" && values.kind === "own" && freshResources
          ? {
              ...values,
              driver_id: freshResources.drivers.some(
                (d) => d.id === values.driver_id.trim() && d.eligibility !== "blocked",
              )
                ? values.driver_id
                : "",
              vehicle_id: freshResources.vehicles.some(
                (v) => v.id === values.vehicle_id.trim() && v.eligibility !== "blocked",
              )
                ? values.vehicle_id
                : "",
            }
          : values;
      const check = validateAssignDraft(
        sanitizedValues,
        requireReasonRef.current,
        baseServiceRef.current.type,
        requiresOverlapRef.current,
      );
      if (Object.keys(check.fieldErrors).length > 0) {
        const firstField = Object.keys(check.fieldErrors)[0] as Path<AssignFormValues> | undefined;
        if (firstField === "driver_id") {
          queueMicrotask(() => {
            (firstEligibleDriverRef.current ?? driverFilterInputRef.current)?.focus();
          });
        } else if (firstField === "vehicle_id") {
          queueMicrotask(() => {
            (firstEligibleVehicleRef.current ?? vehicleFilterInputRef.current)?.focus();
          });
        } else if (firstField === "accept_overlap") {
          queueMicrotask(() => acceptOverlapCheckboxRef.current?.focus());
        } else if (firstField) {
          queueMicrotask(() => controller.form.setFocus(firstField));
        }
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: check.fieldErrors as Record<string, string>,
          uncertain: false,
        });
      }
      return buildAssignCommandBody({
        expectedRevision: baseServiceRef.current.revision,
        serviceType: baseServiceRef.current.type,
        kind: baseServiceRef.current.type === "excursion" ? "supplier" : values.kind,
        driverId: check.driverId,
        vehicleId: check.vehicleId,
        acceptOverlap: check.acceptOverlap,
        driverName: check.driverName,
        vehicleLabel: check.vehicleLabel,
        supplierId: check.supplierId,
        reason: check.reason,
      });
    },
    onSubmitCommand: async (prepared, operationId) => {
      setEligibilityAlert(null);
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
          error.status === 409 &&
          isEligibilityConflictCode(error.code) &&
          baseServiceRef.current.type === "transfer" &&
          prepared.assignment?.kind === "own" &&
          "driver_id" in prepared.assignment
        ) {
          const sentDriverId = prepared.assignment.driver_id;
          const sentVehicleId = prepared.assignment.vehicle_id;
          const refreshed = await resourcesQueryRef.current?.refetch();
          const freshData = refreshed?.data;
          const changes: string[] = [];
          const fieldErrors: Record<string, string> = {};

          if (freshData) {
            const freshDriver = freshData.drivers.find((d) => d.id === sentDriverId);
            const freshVehicle = freshData.vehicles.find((v) => v.id === sentVehicleId);
            if (!freshDriver) {
              setValueRef.current?.("driver_id", "" as never);
              changes.push(es.operations.assignment.eligibility409DriverRemoved);
              fieldErrors.driver_id = es.operations.assignment.eligibility409DriverRemoved;
            } else if (freshDriver.eligibility === "blocked") {
              setValueRef.current?.("driver_id", "" as never);
              const msg = es.operations.assignment.eligibility409DriverBlocked(
                freshDriver.name,
                formatResourceReasonsList(freshDriver.reasons, freshData.overlap_minutes),
              );
              changes.push(msg);
              fieldErrors.driver_id = msg;
            }
            if (!freshVehicle) {
              setValueRef.current?.("vehicle_id", "" as never);
              changes.push(es.operations.assignment.eligibility409VehicleRemoved);
              fieldErrors.vehicle_id = es.operations.assignment.eligibility409VehicleRemoved;
            } else if (freshVehicle.eligibility === "blocked") {
              setValueRef.current?.("vehicle_id", "" as never);
              const msg = es.operations.assignment.eligibility409VehicleBlocked(
                freshVehicle.name,
                formatResourceReasonsList(
                  freshVehicle.reasons,
                  freshData.overlap_minutes,
                  freshVehicle.passenger_capacity,
                  freshData.passengers,
                ),
              );
              changes.push(msg);
              fieldErrors.vehicle_id = msg;
            }
            const overlapAppeared =
              error.code === "resource_overlap" ||
              freshDriver?.eligibility === "reason_required" ||
              freshVehicle?.eligibility === "reason_required";
            if (overlapAppeared) {
              setValueRef.current?.("accept_overlap", false as never);
              setOverlapConflictDetected(true);
              const msg = es.operations.assignment.eligibility409OverlapAppeared(
                freshData.overlap_minutes,
              );
              changes.push(msg);
              fieldErrors.accept_overlap = es.operations.validation.acceptOverlapRequired;
            }
          }

          if (changes.length === 0) {
            changes.push(
              es.operations.assignment.eligibility409GenericBlocked(
                formatResourceReason(
                  error.code as OperationResourceReason,
                  freshData?.overlap_minutes,
                ),
              ),
            );
          }

          setEligibilityAlert(changes);
          throw new ApiRequestError(409, error.code, changes[0], {
            fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : { reason: changes[0] },
            uncertain: false,
          });
        }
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

  setValueRef.current = (name, val) => setValue(name, val, { shouldDirty: true });

  const currentKind = isExcursion ? "supplier" : watch("kind");
  const currentDriverId = watch("driver_id");
  const currentVehicleId = watch("vehicle_id");
  const currentAcceptOverlap = watch("accept_overlap");
  const currentSupplierId = watch("supplier_id");
  const activeSuppliers = suppliersQuery.data ?? [];

  const resourcesQuery = useQuery<OperationMissionResources>({
    queryKey: scopedQueryKey(membership, "operations", "resources", baseService.mission_id),
    queryFn: ({ signal }) =>
      operationsApi.getMissionResources(membership, baseService.mission_id, signal),
    enabled:
      baseService.type === "transfer" &&
      baseService.execution_status !== "completed" &&
      currentKind === "own",
  });
  resourcesQueryRef.current = resourcesQuery;
  resourcesDataRef.current = resourcesQuery.data;

  useEffect(() => {
    if (
      baseService.type !== "transfer" ||
      currentKind !== "own" ||
      !resourcesQuery.data ||
      !resourcesQuery.dataUpdatedAt
    ) {
      return;
    }
    const reconcileKey = `${baseService.mission_id}:${baseService.revision}:${resourcesQuery.dataUpdatedAt}`;
    if (reconciledKeyRef.current === reconcileKey) {
      return;
    }
    reconciledKeyRef.current = reconcileKey;

    const fresh = resourcesQuery.data;
    const assignment = baseService.assignment?.kind === "own" ? baseService.assignment : null;
    const initialDriverId = assignment?.driver_id ?? "";
    const initialVehicleId = assignment?.vehicle_id ?? "";
    let driverNotice: string | null = null;
    let vehicleNotice: string | null = null;

    if (initialDriverId) {
      const match = fresh.drivers.find((d) => d.id === initialDriverId);
      if (!match) {
        driverNotice = es.operations.assignment.assignedDriverUnavailable(assignment?.driver_name);
      } else if (match.eligibility === "blocked") {
        driverNotice = es.operations.assignment.assignedDriverBlocked(
          match.name,
          formatResourceReasonsList(match.reasons, fresh.overlap_minutes),
        );
      }
      if (driverNotice && controller.form.getValues("driver_id") === initialDriverId) {
        setValue("driver_id", "", { shouldDirty: false });
      }
    }

    if (initialVehicleId) {
      const match = fresh.vehicles.find((v) => v.id === initialVehicleId);
      if (!match) {
        vehicleNotice = es.operations.assignment.assignedVehicleUnavailable(
          assignment?.vehicle_label,
        );
      } else if (match.eligibility === "blocked") {
        vehicleNotice = es.operations.assignment.assignedVehicleBlocked(
          match.name,
          formatResourceReasonsList(
            match.reasons,
            fresh.overlap_minutes,
            match.passenger_capacity,
            fresh.passengers,
          ),
        );
      }
      if (vehicleNotice && controller.form.getValues("vehicle_id") === initialVehicleId) {
        setValue("vehicle_id", "", { shouldDirty: false });
      }
    }

    setAssignedIneligible({ driver: driverNotice, vehicle: vehicleNotice });
  }, [
    baseService,
    controller.form,
    currentKind,
    resourcesQuery.data,
    resourcesQuery.dataUpdatedAt,
    setValue,
  ]);

  const selectedDriverOption =
    resourcesQuery.data?.drivers.find((d) => d.id === currentDriverId) ?? null;
  const selectedVehicleOption =
    resourcesQuery.data?.vehicles.find((v) => v.id === currentVehicleId) ?? null;
  const effectiveDriverId =
    selectedDriverOption && selectedDriverOption.eligibility !== "blocked" ? currentDriverId : "";
  const effectiveVehicleId =
    selectedVehicleOption && selectedVehicleOption.eligibility !== "blocked"
      ? currentVehicleId
      : "";
  const hasSelectedOverlap =
    selectedDriverOption?.eligibility === "reason_required" ||
    selectedVehicleOption?.eligibility === "reason_required";
  const requiresOverlapAcceptance =
    currentKind === "own" && (hasSelectedOverlap || overlapConflictDetected);
  requiresOverlapRef.current = requiresOverlapAcceptance;

  const selectableDriversCount = resourcesQuery.data
    ? resourcesQuery.data.drivers.filter((d) => d.eligibility !== "blocked").length
    : 0;
  const selectableVehiclesCount = resourcesQuery.data
    ? resourcesQuery.data.vehicles.filter((v) => v.eligibility !== "blocked").length
    : 0;
  const ownSaveBlockedReason = (() => {
    if (baseService.type !== "transfer" || currentKind !== "own") {
      return null;
    }
    if (resourcesQuery.isPending) {
      return es.operations.assignment.saveBlockedResourcesPending;
    }
    if (resourcesQuery.isError) {
      return es.operations.assignment.resourcesError;
    }
    if (selectableDriversCount === 0 && selectableVehiclesCount === 0) {
      return es.operations.assignment.saveBlockedNoEligibleBoth;
    }
    if (selectableDriversCount === 0) {
      return es.operations.assignment.saveBlockedNoEligibleDrivers;
    }
    if (selectableVehiclesCount === 0) {
      return es.operations.assignment.saveBlockedNoEligibleVehicles;
    }
    return null;
  })();

  const assignedIneligibleMessages = [assignedIneligible.driver, assignedIneligible.vehicle].filter(
    (msg): msg is string => Boolean(msg),
  );

  const effectiveRequireReason = requireReason || requiresOverlapAcceptance;

  const isLegacyOwnFreeText =
    baseService.type === "transfer" &&
    baseService.assignment?.kind === "own" &&
    !baseService.assignment.driver_id;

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
              void resourcesQuery.refetch();
            }
          : undefined
      }
      extraFeedback={
        <>
          {feedback.transitionReloaded ? (
            <ServerStateSnapshotBox
              service={feedback.transitionReloaded}
              title={es.operations.dialogs.conflictServerStateTitle}
            />
          ) : null}
          <EligibilityConflictAlert messages={eligibilityAlert} />
        </>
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
                  setValue("accept_overlap", false);
                  setOverlapConflictDetected(false);
                  setEligibilityAlert(null);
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
                  setValue("accept_overlap", false);
                  setOverlapConflictDetected(false);
                  setEligibilityAlert(null);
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
          {isLegacyOwnFreeText && baseService.assignment?.kind === "own" && (
            <p className="status lab-notice" role="status">
              {es.operations.assignment.legacyOwnNotice(
                baseService.assignment.driver_name,
                baseService.assignment.vehicle_label,
              )}
            </p>
          )}
          {resourcesQuery.isPending && (
            <p className="help" role="status">
              {es.operations.assignment.resourcesLoading}
            </p>
          )}
          {resourcesQuery.isError && (
            <div className="zone-picker-error" role="alert">
              <span>{es.operations.assignment.resourcesError}</span>
              <Button onClick={() => void resourcesQuery.refetch()}>
                {es.catalog.actions.retry}
              </Button>
            </div>
          )}
          {resourcesQuery.data && (
            <>
              {assignedIneligibleMessages.length > 0 && (
                <div className="conflict-banner" role="alert">
                  <div className="conflict-banner-body">
                    <AlertTriangle aria-hidden="true" />
                    <div>
                      <p className="state-title">
                        {es.operations.assignment.assignedIneligibleTitle}
                      </p>
                      <ul className="catalog-change-list">
                        {assignedIneligibleMessages.map((line) => (
                          <li key={line}>{line}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
              <EmptyFleetNotice
                missingDrivers={resourcesQuery.data.drivers.length === 0}
                missingVehicles={resourcesQuery.data.vehicles.length === 0}
                canDispatch={canDispatch}
                onNavigate={onCancel}
              />
              {resourcesQuery.data.drivers.length > 0 && (
                <FleetDriverOptionsList
                  drivers={resourcesQuery.data.drivers}
                  overlapMinutes={resourcesQuery.data.overlap_minutes}
                  selectedDriverId={effectiveDriverId}
                  disabled={pending}
                  error={errors.driver_id?.message}
                  firstEligibleInputRef={firstEligibleDriverRef}
                  filterInputRef={driverFilterInputRef}
                  onSelect={(driverId) => {
                    setValue("driver_id", driverId, { shouldDirty: true });
                    setValue("accept_overlap", false);
                    setOverlapConflictDetected(false);
                    setEligibilityAlert(null);
                    setAssignedIneligible((prev) => ({ ...prev, driver: null }));
                    clearErrors(["driver_id", "accept_overlap"]);
                  }}
                />
              )}
              {resourcesQuery.data.vehicles.length > 0 && (
                <FleetVehicleOptionsList
                  vehicles={resourcesQuery.data.vehicles}
                  overlapMinutes={resourcesQuery.data.overlap_minutes}
                  servicePassengers={resourcesQuery.data.passengers}
                  selectedVehicleId={effectiveVehicleId}
                  disabled={pending}
                  error={errors.vehicle_id?.message}
                  firstEligibleInputRef={firstEligibleVehicleRef}
                  filterInputRef={vehicleFilterInputRef}
                  onSelect={(vehicleId) => {
                    setValue("vehicle_id", vehicleId, { shouldDirty: true });
                    setValue("accept_overlap", false);
                    setOverlapConflictDetected(false);
                    setEligibilityAlert(null);
                    setAssignedIneligible((prev) => ({ ...prev, vehicle: null }));
                    clearErrors(["vehicle_id", "accept_overlap"]);
                  }}
                />
              )}
              {requiresOverlapAcceptance && (
                <OverlapAcceptanceBox
                  overlapMinutes={resourcesQuery.data.overlap_minutes}
                  checked={Boolean(currentAcceptOverlap)}
                  disabled={pending}
                  error={errors.accept_overlap?.message}
                  checkboxRef={acceptOverlapCheckboxRef}
                  onChange={(nextChecked) => {
                    setValue("accept_overlap", nextChecked, { shouldDirty: true });
                    if (nextChecked) {
                      clearErrors("accept_overlap");
                    }
                  }}
                />
              )}
            </>
          )}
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
          {effectiveRequireReason
            ? `${es.operations.dialogs.reasonLabel} *`
            : es.operations.dialogs.reasonOptionalLabel}
        </label>
        <textarea
          id={reasonInputId}
          className="input"
          rows={3}
          maxLength={500}
          disabled={pending}
          aria-required={effectiveRequireReason}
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

      {ownSaveBlockedReason && (
        <p id={saveBlockedId} className="help" role="status">
          {ownSaveBlockedReason}
        </p>
      )}
      <div className="actions dialog-actions">
        <Button onClick={onCancel} disabled={pending}>
          {es.patterns.dialog.defaultCancel}
        </Button>
        <Button
          type="submit"
          variant="primary"
          disabled={Boolean(ownSaveBlockedReason)}
          aria-describedby={ownSaveBlockedReason ? saveBlockedId : undefined}
          pending={pending}
          pendingLabel={es.patterns.dialog.defaultPending}
        >
          {es.catalog.actions.save}
        </Button>
      </div>
    </ValidatedForm>
  );
}

const routeReviewAllowedFields = new Set<keyof RouteReviewFormValues>(["accept_overlap", "reason"]);
const routeReviewFieldAliases: Readonly<Record<string, keyof RouteReviewFormValues>> = {
  accept_overlap: "accept_overlap",
  reason: "reason",
};

function RouteReviewActionForm({
  initialService,
  operationsApi,
  membership,
  csrfToken,
  onSuccess,
  onCancel,
  onSwitchToAssign,
  onPendingChange,
}: {
  initialService: OperationService;
  operationsApi: OperationsApi;
  membership: Membership;
  csrfToken: string;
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
  const routeOverlapCheckboxRef = useRef<HTMLInputElement | null>(null);
  const feedback = useOperationMutationFeedback(operationsApi, membership, initialService.id);
  const isExcursion = baseService.type === "excursion";
  const [eligibilityAlert, setEligibilityAlert] = useState<readonly string[] | null>(null);
  const [overlapConflictDetected, setOverlapConflictDetected] = useState(false);

  const ownFleetIds =
    baseService.type === "transfer" &&
    baseService.assignment?.kind === "own" &&
    baseService.assignment.driver_id &&
    baseService.assignment.vehicle_id
      ? {
          driverId: baseService.assignment.driver_id,
          vehicleId: baseService.assignment.vehicle_id,
          driverName: baseService.assignment.driver_name,
          vehicleLabel: baseService.assignment.vehicle_label,
        }
      : null;

  const recentEventsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "operations", "events", initialService.id, 1),
    queryFn: ({ signal }) =>
      operationsApi.getServiceEvents(membership, initialService.id, 1, signal),
    enabled: isExcursion,
  });
  const pendingChange = isExcursion
    ? findPendingRouteChangeEvent(recentEventsQuery.data?.data, recentEventsQuery.data?.has_more)
    : null;
  const supplierChangedInReservation = Boolean(pendingChange?.changed_fields.includes("supplier"));

  const resourcesQuery = useQuery<OperationMissionResources>({
    queryKey: scopedQueryKey(membership, "operations", "resources", baseService.mission_id),
    queryFn: ({ signal }) =>
      operationsApi.getMissionResources(membership, baseService.mission_id, signal),
    enabled: ownFleetIds !== null,
  });
  const resourcesQueryRef = useRef(resourcesQuery);
  resourcesQueryRef.current = resourcesQuery;

  const assignedDriverOption = ownFleetIds
    ? (resourcesQuery.data?.drivers.find((d) => d.id === ownFleetIds.driverId) ?? null)
    : null;
  const assignedVehicleOption = ownFleetIds
    ? (resourcesQuery.data?.vehicles.find((v) => v.id === ownFleetIds.vehicleId) ?? null)
    : null;

  const fleetBlockReasons: string[] = [];
  // Assignments typed before the fleet register can only be replaced; the server rejects keeping one.
  if (baseService.assignment?.kind === "own" && !ownFleetIds) {
    fleetBlockReasons.push(
      es.operations.assignment.routeReviewTypedAssignment(
        baseService.assignment.driver_name,
        baseService.assignment.vehicle_label,
      ),
    );
  }
  if (ownFleetIds && resourcesQuery.data) {
    if (!assignedDriverOption) {
      fleetBlockReasons.push(es.operations.assignment.eligibility409DriverRemoved);
    } else if (assignedDriverOption.eligibility === "blocked") {
      fleetBlockReasons.push(
        es.operations.assignment.routeReviewBlockedDriver(
          assignedDriverOption.name,
          formatResourceReasonsList(
            assignedDriverOption.reasons,
            resourcesQuery.data.overlap_minutes,
          ),
        ),
      );
    }
    if (!assignedVehicleOption) {
      fleetBlockReasons.push(es.operations.assignment.eligibility409VehicleRemoved);
    } else if (assignedVehicleOption.eligibility === "blocked") {
      fleetBlockReasons.push(
        es.operations.assignment.routeReviewBlockedVehicle(
          assignedVehicleOption.name,
          formatResourceReasonsList(
            assignedVehicleOption.reasons,
            resourcesQuery.data.overlap_minutes,
            assignedVehicleOption.passenger_capacity,
            resourcesQuery.data.passengers,
          ),
        ),
      );
    }
  }
  const fleetBlocked = fleetBlockReasons.length > 0;
  const requiresOverlapAcceptance =
    ownFleetIds !== null &&
    !fleetBlocked &&
    (assignedDriverOption?.eligibility === "reason_required" ||
      assignedVehicleOption?.eligibility === "reason_required" ||
      overlapConflictDetected);
  const requiresOverlapRef = useRef(requiresOverlapAcceptance);
  requiresOverlapRef.current = requiresOverlapAcceptance;
  const setValueRef = useRef<((name: keyof RouteReviewFormValues, val: never) => void) | null>(
    null,
  );

  const controller = useServerValidatedForm<
    RouteReviewFormValues,
    OperationService,
    RouteReviewCommandBody
  >({
    defaultValues: { accept_overlap: false, reason: "" },
    allowedFields: routeReviewAllowedFields,
    fieldAliases: routeReviewFieldAliases,
    expectedRevision: baseService.revision,
    prepareCommandPayload: (values) => {
      const check = validateRouteReviewDraft(values, requiresOverlapRef.current);
      if (Object.keys(check.fieldErrors).length > 0) {
        const firstField = Object.keys(check.fieldErrors)[0] as
          | Path<RouteReviewFormValues>
          | undefined;
        if (firstField === "accept_overlap") {
          queueMicrotask(() => routeOverlapCheckboxRef.current?.focus());
        } else if (firstField) {
          queueMicrotask(() => controller.form.setFocus(firstField));
        }
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: check.fieldErrors as Record<string, string>,
          uncertain: false,
        });
      }
      return buildRouteReviewCommandBody(
        baseServiceRef.current.revision,
        check.reason,
        check.acceptOverlap,
      );
    },
    onSubmitCommand: async (prepared, operationId) => {
      setEligibilityAlert(null);
      try {
        return await feedback.wrapCommand(() =>
          operationsApi.reviewRoute(membership, csrfToken, baseServiceRef.current.mission_id, {
            operation_id: operationId,
            ...prepared,
          }),
        );
      } catch (error) {
        if (
          error instanceof ApiRequestError &&
          error.status === 409 &&
          isEligibilityConflictCode(error.code)
        ) {
          const refreshed = await resourcesQueryRef.current.refetch();
          const freshData = refreshed.data;
          const changes: string[] = [];
          const fieldErrors: Record<string, string> = {};
          if (freshData && ownFleetIds) {
            const freshDriver = freshData.drivers.find((d) => d.id === ownFleetIds.driverId);
            const freshVehicle = freshData.vehicles.find((v) => v.id === ownFleetIds.vehicleId);
            if (!freshDriver) {
              changes.push(es.operations.assignment.eligibility409DriverRemoved);
            } else if (freshDriver.eligibility === "blocked") {
              changes.push(
                es.operations.assignment.routeReviewBlockedDriver(
                  freshDriver.name,
                  formatResourceReasonsList(freshDriver.reasons, freshData.overlap_minutes),
                ),
              );
            }
            if (!freshVehicle) {
              changes.push(es.operations.assignment.eligibility409VehicleRemoved);
            } else if (freshVehicle.eligibility === "blocked") {
              changes.push(
                es.operations.assignment.routeReviewBlockedVehicle(
                  freshVehicle.name,
                  formatResourceReasonsList(
                    freshVehicle.reasons,
                    freshData.overlap_minutes,
                    freshVehicle.passenger_capacity,
                    freshData.passengers,
                  ),
                ),
              );
            }
            const overlapAppeared =
              error.code === "resource_overlap" ||
              freshDriver?.eligibility === "reason_required" ||
              freshVehicle?.eligibility === "reason_required";
            if (overlapAppeared && changes.length === 0) {
              setValueRef.current?.("accept_overlap", false as never);
              setOverlapConflictDetected(true);
              changes.push(
                es.operations.assignment.eligibility409OverlapAppeared(freshData.overlap_minutes),
              );
              fieldErrors.accept_overlap = es.operations.validation.acceptOverlapRequired;
            }
          }
          if (changes.length === 0) {
            changes.push(
              es.operations.assignment.eligibility409GenericBlocked(
                formatResourceReason(
                  error.code as OperationResourceReason,
                  freshData?.overlap_minutes,
                ),
              ),
            );
          }
          setEligibilityAlert(changes);
          throw new ApiRequestError(409, error.code, changes[0], {
            fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : { reason: changes[0] },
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
  setValueRef.current = (name, val) => setValue(name, val, { shouldDirty: true });

  const currentAcceptOverlap = watch("accept_overlap");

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
              if (ownFleetIds) {
                void resourcesQuery.refetch();
              }
            }
          : undefined
      }
      extraFeedback={
        <>
          {feedback.transitionReloaded ? (
            <ServerStateSnapshotBox
              service={feedback.transitionReloaded}
              title={es.operations.dialogs.conflictServerStateTitle}
            />
          ) : null}
          <EligibilityConflictAlert messages={eligibilityAlert} />
        </>
      }
      className="story-stack"
    >
      {isExcursion && pendingChange && (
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

      {ownFleetIds && resourcesQuery.isPending && (
        <p className="help" role="status">
          {es.operations.assignment.resourcesLoading}
        </p>
      )}
      {ownFleetIds && resourcesQuery.isError && (
        <div className="zone-picker-error" role="alert">
          <span>{es.operations.assignment.resourcesError}</span>
          <Button onClick={() => void resourcesQuery.refetch()}>{es.catalog.actions.retry}</Button>
        </div>
      )}

      {fleetBlocked && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.operations.assignment.routeReviewBlockedTitle}</p>
              <ul className="catalog-change-list">
                {fleetBlockReasons.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <p className="help">{es.operations.assignment.routeReviewBlockedHint}</p>
            </div>
          </div>
        </div>
      )}

      {!fleetBlocked && assignedDriverOption && assignedDriverOption.warnings.length > 0 && (
        <p className="status lab-notice" role="status">
          {es.operations.assignment.routeReviewWarningsNotice(
            formatDriverWarningsList(assignedDriverOption.warnings),
          )}
        </p>
      )}

      {requiresOverlapAcceptance && resourcesQuery.data && (
        <OverlapAcceptanceBox
          overlapMinutes={resourcesQuery.data.overlap_minutes}
          checked={Boolean(currentAcceptOverlap)}
          disabled={pending}
          error={errors.accept_overlap?.message}
          checkboxRef={routeOverlapCheckboxRef}
          onChange={(nextChecked) => {
            setValue("accept_overlap", nextChecked, { shouldDirty: true });
            if (nextChecked) {
              clearErrors("accept_overlap");
            }
          }}
        />
      )}

      <div className="field">
        <label htmlFor={reasonId}>
          {requiresOverlapAcceptance
            ? `${es.operations.dialogs.reasonLabel} *`
            : es.operations.dialogs.reasonOptionalLabel}
        </label>
        <textarea
          id={reasonId}
          className="input"
          rows={3}
          maxLength={500}
          disabled={pending}
          aria-required={requiresOverlapAcceptance}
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
        {onSwitchToAssign && (
          <Button
            variant={fleetBlocked ? "primary" : "default"}
            onClick={onSwitchToAssign}
            disabled={pending}
          >
            {isExcursion
              ? es.operations.actions.changeSupplier
              : es.operations.actions.changeAssignment}
          </Button>
        )}
        <Button
          type="submit"
          variant={fleetBlocked ? "default" : "primary"}
          disabled={fleetBlocked || (ownFleetIds !== null && resourcesQuery.isPending)}
          pending={pending}
          pendingLabel={es.patterns.dialog.defaultPending}
        >
          {isExcursion ? es.operations.actions.keepSupplier : es.operations.actions.keepAssignment}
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
  kind: Exclude<OperationActionRequest["kind"], "assign" | "no_show">;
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

function buildNoShowAllowedFieldsAndAliases(): {
  allowedFields: ReadonlySet<Path<NoShowFormValues>>;
  fieldAliases: Readonly<Record<string, Path<NoShowFormValues>>>;
} {
  const allowedFields = new Set<Path<NoShowFormValues>>([
    "arrived_date",
    "arrived_time",
    "wait_ended_date",
    "wait_ended_time",
    "reason",
  ]);
  const fieldAliases: Record<string, Path<NoShowFormValues>> = {
    arrived_date: "arrived_date",
    arrived_time: "arrived_time",
    arrived_at: "arrived_time",
    wait_ended_date: "wait_ended_date",
    wait_ended_time: "wait_ended_time",
    wait_ended_at: "wait_ended_time",
    reason: "reason",
  };
  for (let index = 0; index < NO_SHOW_MAX_CONTACT_ATTEMPTS; index += 1) {
    const channelPath = `contact_attempts.${index}.channel` as Path<NoShowFormValues>;
    const datePath = `contact_attempts.${index}.date` as Path<NoShowFormValues>;
    const timePath = `contact_attempts.${index}.time` as Path<NoShowFormValues>;
    const resultPath = `contact_attempts.${index}.result` as Path<NoShowFormValues>;
    allowedFields.add(channelPath);
    allowedFields.add(datePath);
    allowedFields.add(timePath);
    allowedFields.add(resultPath);
    fieldAliases[channelPath] = channelPath;
    fieldAliases[datePath] = datePath;
    fieldAliases[timePath] = timePath;
    fieldAliases[resultPath] = resultPath;
    fieldAliases[`contact_attempts.${index}.attempted_at`] = timePath;
  }
  return { allowedFields, fieldAliases };
}

const { allowedFields: noShowAllowedFields, fieldAliases: noShowFieldAliases } =
  buildNoShowAllowedFieldsAndAliases();

function NoShowActionForm({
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
  const feedback = useOperationMutationFeedback(operationsApi, membership, initialService.id);

  const arrivedDateId = useId();
  const arrivedDateErrorId = useId();
  const arrivedTimeId = useId();
  const arrivedTimeErrorId = useId();
  const waitEndedDateId = useId();
  const waitEndedDateErrorId = useId();
  const waitEndedTimeId = useId();
  const waitEndedTimeErrorId = useId();
  const reasonId = useId();
  const reasonErrorId = useId();
  const contactsLegendId = useId();
  const addContactBtnRef = useRef<HTMLButtonElement>(null);

  const controller = useServerValidatedForm<
    NoShowFormValues,
    OperationService,
    Record<string, unknown>
  >({
    defaultValues: {
      arrived_date: "",
      arrived_time: "",
      wait_ended_date: "",
      wait_ended_time: "",
      contact_attempts: [emptyNoShowContactAttempt()],
      reason: "",
    },
    allowedFields: noShowAllowedFields,
    fieldAliases: noShowFieldAliases,
    expectedRevision: baseService.revision,
    prepareCommandPayload: (values) => {
      const check = validateNoShowDraft(values, baseServiceRef.current.scheduled_at);
      if (!check.body) {
        throw new ApiRequestError(422, "validation_failed", es.patterns.form.validationSummary, {
          fieldErrors: check.fieldErrors,
          uncertain: false,
        });
      }
      return {
        expected_revision: baseServiceRef.current.revision,
        ...check.body,
      } as Record<string, unknown>;
    },
    onSubmitCommand: (prepared, operationId) =>
      feedback.wrapCommand(() =>
        operationsApi.recordNoShow(membership, csrfToken, baseServiceRef.current.mission_id, {
          operation_id: operationId,
          ...prepared,
        } as Parameters<OperationsApi["recordNoShow"]>[3]),
      ),
    onSuccess,
  });

  useEffect(() => {
    onPendingChange(controller.pending);
  }, [controller.pending, onPendingChange]);

  const {
    form: {
      control,
      register,
      setValue,
      clearErrors,
      setFocus,
      formState: { errors },
    },
    pending,
  } = controller;

  const { fields, append, remove } = useFieldArray({
    control,
    name: "contact_attempts",
  });

  const watchedArrivedDate = useWatch({ control, name: "arrived_date" });
  const watchedArrivedTime = useWatch({ control, name: "arrived_time" });
  const watchedWaitEndedDate = useWatch({ control, name: "wait_ended_date" });
  const watchedWaitEndedTime = useWatch({ control, name: "wait_ended_time" });

  const waitPreview = computeNoShowWaitMinutes(
    watchedArrivedDate ?? "",
    watchedArrivedTime ?? "",
    watchedWaitEndedDate ?? "",
    watchedWaitEndedTime ?? "",
  );

  const fillNowForPair = useCallback(
    (dateField: Path<NoShowFormValues>, timeField: Path<NoShowFormValues>) => {
      const current = extractSantoDomingoDateTime(new Date().toISOString());
      if (!current) return;
      setValue(dateField, current.date, { shouldDirty: true, shouldValidate: false });
      setValue(timeField, current.time, { shouldDirty: true, shouldValidate: false });
      clearErrors([dateField, timeField]);
    },
    [clearErrors, setValue],
  );

  const handleAddContact = useCallback(() => {
    if (fields.length >= NO_SHOW_MAX_CONTACT_ATTEMPTS) return;
    const nextIndex = fields.length;
    append(emptyNoShowContactAttempt());
    queueMicrotask(() => {
      setFocus(`contact_attempts.${nextIndex}.channel`);
    });
  }, [append, fields.length, setFocus]);

  const handleRemoveContact = useCallback(
    (index: number) => {
      const remainingCount = fields.length - 1;
      remove(index);
      queueMicrotask(() => {
        if (remainingCount <= 0) {
          addContactBtnRef.current?.focus();
          return;
        }
        const focusIndex = Math.min(index, remainingCount - 1);
        setFocus(`contact_attempts.${focusIndex}.channel`);
      });
    },
    [fields.length, remove, setFocus],
  );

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
      <OperationServiceSummary service={baseService} includeAssignment />

      <div className="status lab-notice" role="status">
        <p>{es.operations.noShow.noCancellationNotice}</p>
      </div>

      <fieldset className="rate-options-box story-stack">
        <legend>{es.operations.noShow.arrivedAtLabel} *</legend>
        <div className="no-show-datetime-row">
          <div className="field">
            <label htmlFor={arrivedDateId}>{es.operations.noShow.dateFieldLabel} *</label>
            <input
              id={arrivedDateId}
              type="date"
              className="input"
              disabled={pending}
              aria-invalid={errors.arrived_date ? "true" : undefined}
              aria-describedby={errors.arrived_date ? arrivedDateErrorId : undefined}
              {...register("arrived_date")}
            />
            {errors.arrived_date && (
              <p id={arrivedDateErrorId} className="field-error" role="alert">
                {errors.arrived_date.message}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor={arrivedTimeId}>{es.operations.noShow.timeFieldLabel} *</label>
            <input
              id={arrivedTimeId}
              type="time"
              className="input"
              disabled={pending}
              aria-invalid={errors.arrived_time ? "true" : undefined}
              aria-describedby={errors.arrived_time ? arrivedTimeErrorId : undefined}
              {...register("arrived_time")}
            />
            {errors.arrived_time && (
              <p id={arrivedTimeErrorId} className="field-error" role="alert">
                {errors.arrived_time.message}
              </p>
            )}
          </div>
          <div className="no-show-now-action">
            <Button
              disabled={pending}
              aria-label={es.operations.noShow.nowButtonAria(es.operations.noShow.arrivedAtLabel)}
              onClick={() => fillNowForPair("arrived_date", "arrived_time")}
            >
              <Clock size={14} aria-hidden="true" />
              <span>{es.operations.noShow.nowButton}</span>
            </Button>
          </div>
        </div>
      </fieldset>

      <fieldset className="rate-options-box story-stack">
        <legend>{es.operations.noShow.waitEndedAtLabel} *</legend>
        <div className="no-show-datetime-row">
          <div className="field">
            <label htmlFor={waitEndedDateId}>{es.operations.noShow.dateFieldLabel} *</label>
            <input
              id={waitEndedDateId}
              type="date"
              className="input"
              disabled={pending}
              aria-invalid={errors.wait_ended_date ? "true" : undefined}
              aria-describedby={errors.wait_ended_date ? waitEndedDateErrorId : undefined}
              {...register("wait_ended_date")}
            />
            {errors.wait_ended_date && (
              <p id={waitEndedDateErrorId} className="field-error" role="alert">
                {errors.wait_ended_date.message}
              </p>
            )}
          </div>
          <div className="field">
            <label htmlFor={waitEndedTimeId}>{es.operations.noShow.timeFieldLabel} *</label>
            <input
              id={waitEndedTimeId}
              type="time"
              className="input"
              disabled={pending}
              aria-invalid={errors.wait_ended_time ? "true" : undefined}
              aria-describedby={errors.wait_ended_time ? waitEndedTimeErrorId : undefined}
              {...register("wait_ended_time")}
            />
            {errors.wait_ended_time && (
              <p id={waitEndedTimeErrorId} className="field-error" role="alert">
                {errors.wait_ended_time.message}
              </p>
            )}
          </div>
          <div className="no-show-now-action">
            <Button
              disabled={pending}
              aria-label={es.operations.noShow.nowButtonAria(es.operations.noShow.waitEndedAtLabel)}
              onClick={() => fillNowForPair("wait_ended_date", "wait_ended_time")}
            >
              <Clock size={14} aria-hidden="true" />
              <span>{es.operations.noShow.nowButton}</span>
            </Button>
          </div>
        </div>
        <p className="help" role="status" aria-live="polite">
          {waitPreview.status === "valid" && waitPreview.minutes !== null
            ? es.operations.noShow.expectedMinutesPreview(waitPreview.minutes)
            : waitPreview.status === "invalid_order"
              ? es.operations.noShow.expectedMinutesInvalid
              : es.operations.noShow.expectedMinutesIncomplete}
        </p>
      </fieldset>

      <fieldset className="rate-options-box story-stack" aria-labelledby={contactsLegendId}>
        <legend id={contactsLegendId}>{es.operations.noShow.contactsHeading} *</legend>
        {fields.length === 0 ? (
          <p className="field-error" role="alert">
            {es.operations.validation.contactsAtLeastOne}
          </p>
        ) : null}
        {fields.map((field, index) => {
          const channelId = `${contactsLegendId}-${field.id}-channel`;
          const channelErrId = `${channelId}-err`;
          const resultId = `${contactsLegendId}-${field.id}-result`;
          const resultErrId = `${resultId}-err`;
          const dateId = `${contactsLegendId}-${field.id}-date`;
          const dateErrId = `${dateId}-err`;
          const timeId = `${contactsLegendId}-${field.id}-time`;
          const timeErrId = `${timeId}-err`;
          const rowErrors = errors.contact_attempts?.[index];

          return (
            <fieldset key={field.id} className="rate-options-box no-show-contact-card">
              <legend>{es.operations.noShow.contactLegend(index + 1)}</legend>
              <div className="no-show-contact-grid">
                <div className="field">
                  <label htmlFor={channelId}>{es.operations.noShow.contactChannelLabel} *</label>
                  <select
                    id={channelId}
                    className="input"
                    disabled={pending}
                    aria-required="true"
                    aria-invalid={rowErrors?.channel ? "true" : undefined}
                    aria-describedby={rowErrors?.channel ? channelErrId : undefined}
                    {...register(`contact_attempts.${index}.channel`)}
                  >
                    <option value="">{es.operations.noShow.channelPlaceholder}</option>
                    {NO_SHOW_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {es.operations.noShow.channels[ch]}
                      </option>
                    ))}
                  </select>
                  {rowErrors?.channel && (
                    <p id={channelErrId} className="field-error" role="alert">
                      {rowErrors.channel.message}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label htmlFor={resultId}>{es.operations.noShow.contactResultLabel} *</label>
                  <select
                    id={resultId}
                    className="input"
                    disabled={pending}
                    aria-required="true"
                    aria-invalid={rowErrors?.result ? "true" : undefined}
                    aria-describedby={rowErrors?.result ? resultErrId : undefined}
                    {...register(`contact_attempts.${index}.result`)}
                  >
                    <option value="">{es.operations.noShow.resultPlaceholder}</option>
                    {NO_SHOW_RESULTS.map((res) => (
                      <option key={res} value={res}>
                        {es.operations.noShow.results[res]}
                      </option>
                    ))}
                  </select>
                  {rowErrors?.result && (
                    <p id={resultErrId} className="field-error" role="alert">
                      {rowErrors.result.message}
                    </p>
                  )}
                </div>
              </div>
              <div className="no-show-datetime-row">
                <div className="field">
                  <label htmlFor={dateId}>{es.operations.noShow.dateFieldLabel} *</label>
                  <input
                    id={dateId}
                    type="date"
                    className="input"
                    disabled={pending}
                    aria-invalid={rowErrors?.date ? "true" : undefined}
                    aria-describedby={rowErrors?.date ? dateErrId : undefined}
                    {...register(`contact_attempts.${index}.date`)}
                  />
                  {rowErrors?.date && (
                    <p id={dateErrId} className="field-error" role="alert">
                      {rowErrors.date.message}
                    </p>
                  )}
                </div>
                <div className="field">
                  <label htmlFor={timeId}>{es.operations.noShow.contactTimeLabel} *</label>
                  <input
                    id={timeId}
                    type="time"
                    className="input"
                    disabled={pending}
                    aria-invalid={rowErrors?.time ? "true" : undefined}
                    aria-describedby={rowErrors?.time ? timeErrId : undefined}
                    {...register(`contact_attempts.${index}.time`)}
                  />
                  {rowErrors?.time && (
                    <p id={timeErrId} className="field-error" role="alert">
                      {rowErrors.time.message}
                    </p>
                  )}
                </div>
                <div className="no-show-now-action">
                  <Button
                    disabled={pending}
                    aria-label={es.operations.noShow.nowButtonAria(
                      es.operations.noShow.contactLegend(index + 1),
                    )}
                    onClick={() =>
                      fillNowForPair(
                        `contact_attempts.${index}.date`,
                        `contact_attempts.${index}.time`,
                      )
                    }
                  >
                    <Clock size={14} aria-hidden="true" />
                    <span>{es.operations.noShow.nowButton}</span>
                  </Button>
                </div>
              </div>
              <div className="actions">
                <Button
                  disabled={pending}
                  onClick={() => handleRemoveContact(index)}
                  className="danger"
                >
                  <Trash2 size={14} aria-hidden="true" />
                  <span>{es.operations.noShow.removeContact(index + 1)}</span>
                </Button>
              </div>
            </fieldset>
          );
        })}
        <div className="actions">
          <Button
            ref={addContactBtnRef}
            disabled={pending || fields.length >= NO_SHOW_MAX_CONTACT_ATTEMPTS}
            onClick={handleAddContact}
          >
            <Plus size={14} aria-hidden="true" />
            <span>{es.operations.noShow.addContact}</span>
          </Button>
        </div>
        {fields.length >= NO_SHOW_MAX_CONTACT_ATTEMPTS && (
          <p className="help">{es.operations.noShow.maxContactsHint}</p>
        )}
      </fieldset>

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
          {es.operations.actions.recordNoShow}
        </Button>
      </div>
    </ValidatedForm>
  );
}

function getDialogTitleAndDescription(
  action: OperationActionRequest,
  service?: OperationService,
): { title: string; description: string } {
  const code = service ? formatOperationServiceCode(service) : "…";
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
    case "no_show":
      return {
        title: es.operations.dialogs.noShowTitle(code),
        description: es.operations.dialogs.noShowDescription,
      };
    case "correct_no_show_pending":
      return {
        title: es.operations.dialogs.correctNoShowToPendingTitle(code),
        description: es.operations.dialogs.correctNoShowToPendingDescription,
      };
    case "correct_no_show_in_progress":
      return {
        title: es.operations.dialogs.correctNoShowToInProgressTitle(code),
        description: es.operations.dialogs.correctNoShowToInProgressDescription,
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
      wide={action.kind === "assign" || action.kind === "route_review" || action.kind === "no_show"}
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
              <RouteReviewActionForm
                key={formKey}
                initialService={freshService}
                operationsApi={operationsApi}
                membership={membership}
                csrfToken={csrfToken}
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
          if (action.kind === "no_show") {
            return (
              <NoShowActionForm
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
          const targetStatus: OperationTransitionInput["target_status"] =
            action.kind === "complete"
              ? "completed"
              : action.kind === "return_to_pending" || action.kind === "correct_no_show_pending"
                ? "pending"
                : "in_progress";
          const requireReason = action.kind !== "complete";
          const confirmLabel =
            action.kind === "complete"
              ? es.operations.actions.complete
              : action.kind === "return_to_pending"
                ? es.operations.actions.returnToPending
                : action.kind === "correct_no_show_pending"
                  ? es.operations.actions.correctNoShowToPending
                  : action.kind === "correct_no_show_in_progress"
                    ? es.operations.actions.correctNoShowToInProgress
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
