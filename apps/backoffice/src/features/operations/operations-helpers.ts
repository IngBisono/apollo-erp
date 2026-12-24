import {
  NO_SHOW_CHANNELS,
  NO_SHOW_MAX_CONTACT_ATTEMPTS,
  NO_SHOW_RESULTS,
  type OperationAssignInput,
  type OperationAssignment,
  type OperationAttentionFlag,
  type OperationChangedField,
  type OperationEventAssignment,
  type OperationExcursionPickup,
  type OperationExecutionStatus,
  type OperationIndicator,
  type OperationMissionEvent,
  type OperationNoShowChannel,
  type OperationNoShowContactAttemptInput,
  type OperationNoShowInput,
  type OperationNoShowResult,
  type OperationPlanningStatus,
  type OperationRouteReviewInput,
  type OperationService,
  type OperationServiceType,
  type OperationTransitionInput,
} from "../../api/operations-api";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../catalog/catalog-format";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import {
  composeSantoDomingoInstant,
  extractSantoDomingoDateTime,
  formatSantoDomingoDateTime,
} from "../reservations/santo-domingo-time";

const spanishLanguageNames =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["es"], { type: "language" })
    : null;

export function formatOperationLanguage(code: string | null): string {
  if (!code?.trim()) {
    return es.operations.detail.emptyValue;
  }
  const normalized = code.trim().toLowerCase();
  try {
    return spanishLanguageNames?.of(normalized) ?? normalized;
  } catch {
    return normalized;
  }
}

export function formatOperationTime(isoInstant: string): string {
  return extractSantoDomingoDateTime(isoInstant)?.time ?? isoInstant;
}

export function formatOperationDateTime(isoInstant: string): string {
  return formatSantoDomingoDateTime(isoInstant);
}

export function formatOperationDateHeading(isoDate: string): string {
  return formatCalendarDate(isoDate);
}

export function formatOperationAsOf(isoInstant: string): string {
  const time = extractSantoDomingoDateTime(isoInstant)?.time ?? "--:--";
  return es.operations.refresh.updatedAt(time);
}

export function formatOperationPlanningStatus(status: OperationPlanningStatus): string {
  return es.operations.planningStatuses[status];
}

export function formatOperationExecutionStatus(status: OperationExecutionStatus): string {
  return es.operations.executionStatuses[status];
}

export function formatOperationWithdrawal(cause: OperationService["closed_cause"]): string {
  return cause ? es.operations.withdrawn.causes[cause] : es.operations.retired;
}

/** An unplanned service has no code until a reservation regularizes it. */
export function formatOperationServiceCode(service: Pick<OperationService, "code">): string {
  return service.code ?? es.operations.noReservation;
}

export function formatOperationAttentionLabel(flag: OperationAttentionFlag): string {
  return es.operations.attention[flag];
}

/** An indicator that is also a notice of the row reads the same in both places. */
export function formatOperationIndicatorLabel(indicator: OperationIndicator): string {
  return indicator === "no_show" || indicator === "unplanned"
    ? es.operations.indicators.labels[indicator]
    : formatOperationAttentionLabel(indicator);
}

export function formatOperationExcursionPickupSummary(pickup: OperationExcursionPickup): string {
  const parts = [pickup.lodging_name, pickup.time, pickup.location].filter(Boolean);
  if (pickup.pending) {
    return parts.length > 0
      ? `${es.operations.excursion.pickupPendingCompact} · ${parts.join(" · ")}`
      : es.operations.excursion.pickupPendingCompact;
  }
  return parts.length > 0 ? parts.join(" · ") : es.operations.detail.emptyValue;
}

export function formatOperationAssignmentSummary(assignment: OperationAssignment): string {
  if (!assignment) {
    return es.operations.assignment.unassigned;
  }
  if (assignment.kind === "own") {
    return `${es.operations.assignment.ownKind} · ${assignment.driver_name} · ${assignment.vehicle_label}`;
  }
  const supplierName = assignment.supplier_name ?? es.operations.assignment.unavailableName;
  const extras = [assignment.driver_name, assignment.vehicle_label].filter(Boolean);
  return extras.length > 0 ? `${supplierName} · ${extras.join(" · ")}` : supplierName;
}

function formatOperationEventAssignment(
  assignment: OperationEventAssignment,
  serviceType: OperationServiceType = "transfer",
): string {
  if (!assignment) {
    return es.operations.assignment.unassigned;
  }
  if (assignment.kind === "own") {
    return `${es.operations.assignment.ownKind} (${assignment.driver_name} · ${assignment.vehicle_label})`;
  }
  const supplierLabel =
    assignment.supplier_name?.trim() ||
    (serviceType === "excursion"
      ? es.operations.assignment.excursionSupplierKind
      : es.operations.assignment.supplierKind);
  const extras = [assignment.driver_name, assignment.vehicle_label].filter(Boolean);
  return extras.length > 0 ? `${supplierLabel} · ${extras.join(" · ")}` : supplierLabel;
}

export function formatOperationChangedFields(
  changedFields: readonly OperationChangedField[] | undefined,
  serviceType: OperationServiceType = "transfer",
): string {
  if (!changedFields || changedFields.length === 0) {
    return serviceType === "excursion"
      ? es.operations.detail.history.routeChangedFallbackExcursion
      : es.operations.detail.history.routeChangedFallback;
  }
  const labels = changedFields.map(
    (field) => es.operations.detail.history.changedFieldNames[field],
  );
  if (labels.length === 1) {
    return `${es.operations.detail.history.changedPrefix} ${labels[0]}`;
  }
  const head = labels.slice(0, -1).join(", ");
  const tail = labels[labels.length - 1];
  return `${es.operations.detail.history.changedPrefix} ${head} y ${tail}`;
}

export interface PendingRouteChangeSummary {
  readonly changed_fields: readonly OperationChangedField[];
  readonly complete: boolean;
}

export function findPendingRouteChangeEvent(
  events: readonly OperationMissionEvent[] | undefined,
  hasMore = false,
): PendingRouteChangeSummary | null {
  if (!events) return null;

  const pendingEvents: OperationMissionEvent[] = [];
  let foundCleanState = false;

  for (const event of events) {
    if (!event.after.route_changed) {
      foundCleanState = true;
      break;
    }
    if (event.event_type === "route_changed") {
      pendingEvents.push(event);
    }
  }

  const changedFields: OperationChangedField[] = [];
  const seen = new Set<OperationChangedField>();
  for (const event of [...pendingEvents].reverse()) {
    for (const field of event.changed_fields) {
      if (!seen.has(field)) {
        seen.add(field);
        changedFields.push(field);
      }
    }
  }

  const complete = foundCleanState || !hasMore;
  if (pendingEvents.length === 0 && complete) {
    return null;
  }

  return {
    changed_fields: changedFields,
    complete,
  };
}

export function formatOperationEventLines(
  event: OperationMissionEvent,
  serviceType: OperationServiceType = "transfer",
): readonly string[] {
  const copy = es.operations.detail.history;
  const before = event.before;
  const after = event.after;

  if (event.event_type === "mission_created") {
    return [copy.missionCreated];
  }

  if (event.event_type === "route_changed") {
    const lines = [formatOperationChangedFields(event.changed_fields, serviceType)];
    if (after.route_changed) {
      lines.push(es.operations.routeChangedBadge);
    }
    return lines;
  }

  if (event.event_type === "route_removed") {
    return [serviceType === "excursion" ? copy.routeRemovedExcursion : copy.routeRemoved];
  }

  if (event.event_type === "reservation_suspended") {
    return [copy.reservationSuspended];
  }

  if (event.event_type === "reservation_cancelled") {
    return [copy.reservationCancelled];
  }

  if (event.event_type === "reservation_reactivated") {
    return [copy.reservationReactivated];
  }

  if (event.event_type === "unplanned_linked") {
    return [copy.unplannedLinked];
  }

  if (event.event_type === "unplanned_unlinked") {
    return [copy.unplannedUnlinked];
  }

  if (event.event_type === "unplanned_rejected") {
    return [copy.unplannedRejected];
  }

  if (event.event_type === "unplanned_reopened") {
    return [copy.unplannedReopened];
  }

  if (event.event_type === "route_reviewed") {
    const lines: string[] = [
      serviceType === "excursion" ? copy.routeReviewedExcursion : copy.routeReviewed,
    ];
    if (after.overlap_accepted) {
      lines.push(copy.overlapAccepted);
    }
    return lines;
  }

  if (event.event_type === "unassigned") {
    const base = serviceType === "excursion" ? copy.unassignedExcursion : copy.unassigned;
    if (before?.assignment) {
      return [`${base} (${formatOperationEventAssignment(before.assignment, serviceType)})`];
    }
    return [base];
  }

  if (event.event_type === "assigned") {
    const nextLabel = formatOperationEventAssignment(after.assignment, serviceType);
    const lines = [
      before?.assignment
        ? `${formatOperationEventAssignment(before.assignment, serviceType)} → ${nextLabel}`
        : `${serviceType === "excursion" ? es.operations.actions.assignSupplier : es.operations.actions.assign}: ${nextLabel}`,
    ];
    if (after.overlap_accepted) {
      lines.push(copy.overlapAccepted);
    }
    return lines;
  }

  if (event.event_type === "no_show_recorded") {
    const prevStatus = before?.execution_status;
    const heading =
      prevStatus === "pending"
        ? copy.executionTransitions.noShowFromPending
        : prevStatus === "in_progress"
          ? copy.executionTransitions.noShowFromInProgress
          : copy.executionTransitions.noShowRecorded;
    const lines: string[] = [heading];
    if (event.evidence) {
      lines.push(
        es.operations.noShow.waitHistorySummary(
          formatOperationDateTime(event.evidence.arrived_at),
          formatOperationDateTime(event.evidence.wait_ended_at),
          event.evidence.wait_minutes,
        ),
      );
      event.evidence.contact_attempts.forEach((attempt, index) => {
        lines.push(
          es.operations.noShow.contactSummary(
            index + 1,
            formatNoShowChannel(attempt.channel),
            formatOperationDateTime(attempt.attempted_at),
            formatNoShowResult(attempt.result),
          ),
        );
      });
    }
    return lines;
  }

  // execution_transition
  const prevStatus = before?.execution_status;
  const nextStatus = after.execution_status;
  if (prevStatus === "pending" && nextStatus === "in_progress") {
    return [copy.executionTransitions.started];
  }
  if (prevStatus === "in_progress" && nextStatus === "completed") {
    return [copy.executionTransitions.completed];
  }
  if (prevStatus === "in_progress" && nextStatus === "pending") {
    return [copy.executionTransitions.returnedToPending];
  }
  if (prevStatus === "completed" && nextStatus === "in_progress") {
    return [copy.executionTransitions.reopened];
  }
  if (prevStatus === "no_show" && nextStatus === "pending") {
    return [copy.executionTransitions.correctedNoShowToPending];
  }
  if (prevStatus === "no_show" && nextStatus === "in_progress") {
    return [copy.executionTransitions.correctedNoShowToInProgress];
  }
  return [
    `${prevStatus ? formatOperationExecutionStatus(prevStatus) : "—"} → ${formatOperationExecutionStatus(nextStatus)}`,
  ];
}

export function formatNoShowChannel(channel: OperationNoShowChannel): string {
  return es.operations.noShow.channels[channel];
}

export function formatNoShowResult(result: OperationNoShowResult): string {
  return es.operations.noShow.results[result];
}

export function formatOperationModeSummary(mode: "private" | "shared"): string {
  return formatTransferModeLabel(mode);
}

export type AssignFormValues = {
  kind: "own" | "supplier";
  driver_id: string;
  vehicle_id: string;
  accept_overlap: boolean;
  driver_name: string;
  vehicle_label: string;
  supplier_id: string;
  reason: string;
};

export type RouteReviewFormValues = {
  accept_overlap: boolean;
  reason: string;
};

export type ReasonFormValues = {
  reason: string;
};

export function validateAssignDraft(
  values: AssignFormValues,
  requireReason: boolean,
  serviceType: OperationServiceType = "transfer",
  requireOverlapAcceptance = false,
): {
  fieldErrors: Partial<Record<keyof AssignFormValues, string>>;
  driverId: string;
  vehicleId: string;
  acceptOverlap: boolean;
  driverName: string;
  vehicleLabel: string;
  supplierId: string;
  reason: string | null;
} {
  const fieldErrors: Partial<Record<keyof AssignFormValues, string>> = {};
  const driverId = values.driver_id.trim();
  const vehicleId = values.vehicle_id.trim();
  const driverName = values.driver_name.trim();
  const vehicleLabel = values.vehicle_label.trim();
  const supplierId = values.supplier_id.trim();
  const cleanReason = values.reason.trim();
  const isOwnTransfer = serviceType === "transfer" && values.kind === "own";
  const acceptOverlap = Boolean(isOwnTransfer && requireOverlapAcceptance && values.accept_overlap);

  if (isOwnTransfer) {
    if (!driverId) {
      fieldErrors.driver_id = es.operations.validation.ownDriverRequired;
    }
    if (!vehicleId) {
      fieldErrors.vehicle_id = es.operations.validation.ownVehicleRequired;
    }
    if (requireOverlapAcceptance && !values.accept_overlap) {
      fieldErrors.accept_overlap = es.operations.validation.acceptOverlapRequired;
    }
  } else {
    if (!supplierId) {
      fieldErrors.supplier_id =
        serviceType === "excursion"
          ? es.operations.validation.excursionSupplierRequired
          : es.operations.validation.supplierRequired;
    }
    if (serviceType === "transfer") {
      if (driverName.length > 80) {
        fieldErrors.driver_name = es.operations.validation.driverRequired;
      }
      if (vehicleLabel.length > 80) {
        fieldErrors.vehicle_label = es.operations.validation.vehicleRequired;
      }
    }
  }

  if ((requireReason || (isOwnTransfer && requireOverlapAcceptance)) && !cleanReason) {
    fieldErrors.reason = es.operations.validation.reasonRequired;
  } else if (cleanReason.length > 500) {
    fieldErrors.reason = es.operations.validation.reasonMaxLength;
  }

  return {
    fieldErrors,
    driverId,
    vehicleId,
    acceptOverlap,
    driverName,
    vehicleLabel,
    supplierId,
    reason: cleanReason || null,
  };
}

export function validateRouteReviewDraft(
  values: RouteReviewFormValues,
  requireOverlapAcceptance: boolean,
): {
  fieldErrors: Partial<Record<keyof RouteReviewFormValues, string>>;
  acceptOverlap: boolean;
  reason: string | null;
} {
  const fieldErrors: Partial<Record<keyof RouteReviewFormValues, string>> = {};
  const cleanReason = values.reason.trim();
  const acceptOverlap = Boolean(requireOverlapAcceptance && values.accept_overlap);

  if (requireOverlapAcceptance && !values.accept_overlap) {
    fieldErrors.accept_overlap = es.operations.validation.acceptOverlapRequired;
  }
  if (requireOverlapAcceptance && !cleanReason) {
    fieldErrors.reason = es.operations.validation.reasonRequired;
  } else if (cleanReason.length > 500) {
    fieldErrors.reason = es.operations.validation.reasonMaxLength;
  }

  return {
    fieldErrors,
    acceptOverlap,
    reason: cleanReason || null,
  };
}

export function validateReasonDraft(
  rawReason: string,
  required: boolean,
): { error?: string; reason: string | null } {
  const clean = rawReason.trim();
  if (required && !clean) {
    return { error: es.operations.validation.reasonRequired, reason: null };
  }
  if (clean.length > 500) {
    return { error: es.operations.validation.reasonMaxLength, reason: null };
  }
  return { reason: clean || null };
}

export type AssignCommandBody = Omit<OperationAssignInput, "operation_id">;
export type TransitionCommandBody = Omit<OperationTransitionInput, "operation_id">;
export type RouteReviewCommandBody = Omit<OperationRouteReviewInput, "operation_id">;

export function buildAssignCommandBody(options: {
  expectedRevision: number;
  serviceType?: OperationServiceType;
  kind: "own" | "supplier";
  driverId: string;
  vehicleId: string;
  acceptOverlap?: boolean;
  driverName: string;
  vehicleLabel: string;
  supplierId: string;
  reason: string | null;
}): AssignCommandBody {
  const {
    expectedRevision,
    serviceType = "transfer",
    kind,
    driverId,
    vehicleId,
    acceptOverlap = false,
    driverName,
    vehicleLabel,
    supplierId,
    reason,
  } = options;
  if (serviceType === "transfer" && kind === "own") {
    return {
      expected_revision: expectedRevision,
      assignment: {
        kind: "own",
        driver_id: driverId,
        vehicle_id: vehicleId,
      },
      ...(acceptOverlap ? { accept_overlap: true } : {}),
      ...(reason ? { reason } : {}),
    };
  }
  if (serviceType === "excursion") {
    return {
      expected_revision: expectedRevision,
      assignment: {
        kind: "supplier",
        supplier_id: supplierId,
      },
      ...(reason ? { reason } : {}),
    };
  }
  return {
    expected_revision: expectedRevision,
    assignment: {
      kind: "supplier",
      supplier_id: supplierId,
      driver_name: driverName || null,
      vehicle_label: vehicleLabel || null,
    },
    ...(reason ? { reason } : {}),
  };
}

export function buildUnassignCommandBody(
  expectedRevision: number,
  reason: string | null,
): AssignCommandBody {
  return {
    expected_revision: expectedRevision,
    assignment: null,
    ...(reason ? { reason } : {}),
  };
}

export function buildTransitionCommandBody(
  expectedRevision: number,
  targetStatus: TransitionCommandBody["target_status"],
  reason: string | null,
): TransitionCommandBody {
  return {
    expected_revision: expectedRevision,
    target_status: targetStatus,
    ...(reason ? { reason } : {}),
  };
}

export function buildRouteReviewCommandBody(
  expectedRevision: number,
  reason: string | null,
  acceptOverlap = false,
): RouteReviewCommandBody {
  return {
    expected_revision: expectedRevision,
    ...(acceptOverlap ? { accept_overlap: true } : {}),
    ...(reason ? { reason } : {}),
  };
}

export type NoShowContactAttemptDraft = {
  channel: "" | OperationNoShowChannel;
  date: string;
  time: string;
  result: "" | OperationNoShowResult;
};

export type NoShowFormValues = {
  arrived_date: string;
  arrived_time: string;
  wait_ended_date: string;
  wait_ended_time: string;
  contact_attempts: NoShowContactAttemptDraft[];
  reason: string;
};

export type NoShowCommandBody = Omit<OperationNoShowInput, "operation_id">;

const NO_SHOW_EARLY_WINDOW_MS = 6 * 3600 * 1000;
const NO_SHOW_LATE_WINDOW_MS = 24 * 3600 * 1000;
const NO_SHOW_MAX_WAIT_MS = 24 * 3600 * 1000;

export function emptyNoShowContactAttempt(): NoShowContactAttemptDraft {
  return { channel: "", date: "", time: "", result: "" };
}

export function computeNoShowWaitMinutes(
  arrivedDate: string,
  arrivedTime: string,
  waitEndedDate: string,
  waitEndedTime: string,
): { status: "incomplete" | "invalid_order" | "valid"; minutes: number | null } {
  const arrivedIso = composeSantoDomingoInstant(arrivedDate, arrivedTime);
  const waitEndedIso = composeSantoDomingoInstant(waitEndedDate, waitEndedTime);
  if (!arrivedIso || !waitEndedIso) {
    return { status: "incomplete", minutes: null };
  }
  const diffMs = Date.parse(waitEndedIso) - Date.parse(arrivedIso);
  if (diffMs < 0) {
    return { status: "invalid_order", minutes: null };
  }
  return { status: "valid", minutes: Math.floor(diffMs / 60_000) };
}

export function validateNoShowDraft(
  values: NoShowFormValues,
  scheduledAtIso: string,
  nowMs: number = Date.now(),
): {
  fieldErrors: Record<string, string>;
  body: Omit<NoShowCommandBody, "expected_revision"> | null;
} {
  const fieldErrors: Record<string, string> = {};
  const v = es.operations.validation;

  const arrivedDate = values.arrived_date.trim();
  const arrivedTime = values.arrived_time.trim();
  const waitEndedDate = values.wait_ended_date.trim();
  const waitEndedTime = values.wait_ended_time.trim();

  const arrivedIso = composeSantoDomingoInstant(arrivedDate, arrivedTime);
  if (!arrivedDate) {
    fieldErrors.arrived_date = v.arrivedDateRequired;
  } else if (!arrivedIso) {
    if (!arrivedTime) {
      fieldErrors.arrived_time = v.arrivedTimeRequired;
    } else {
      fieldErrors.arrived_date = v.arrivedDateRequired;
    }
  }

  const waitEndedIso = composeSantoDomingoInstant(waitEndedDate, waitEndedTime);
  if (!waitEndedDate) {
    fieldErrors.wait_ended_date = v.waitEndDateRequired;
  } else if (!waitEndedIso) {
    if (!waitEndedTime) {
      fieldErrors.wait_ended_time = v.waitEndTimeRequired;
    } else {
      fieldErrors.wait_ended_date = v.waitEndDateRequired;
    }
  }

  const arrivedMs = arrivedIso ? Date.parse(arrivedIso) : Number.NaN;
  const waitEndedMs = waitEndedIso ? Date.parse(waitEndedIso) : Number.NaN;
  const scheduledMs = Date.parse(scheduledAtIso);

  if (Number.isFinite(arrivedMs)) {
    if (arrivedMs > nowMs) {
      fieldErrors.arrived_time ??= v.arrivedFuture;
    } else if (
      Number.isFinite(scheduledMs) &&
      (arrivedMs < scheduledMs - NO_SHOW_EARLY_WINDOW_MS ||
        arrivedMs > scheduledMs + NO_SHOW_LATE_WINDOW_MS)
    ) {
      fieldErrors.arrived_time ??= v.arrivedOutOfWindow;
    }
  }

  if (Number.isFinite(waitEndedMs)) {
    if (waitEndedMs > nowMs) {
      fieldErrors.wait_ended_time ??= v.waitEndFuture;
    } else if (Number.isFinite(scheduledMs) && waitEndedMs > scheduledMs + NO_SHOW_LATE_WINDOW_MS) {
      fieldErrors.wait_ended_time ??= v.waitEndOutOfWindow;
    }
  }

  if (Number.isFinite(arrivedMs) && Number.isFinite(waitEndedMs)) {
    if (waitEndedMs < arrivedMs) {
      fieldErrors.wait_ended_time ??= v.waitBeforeArrival;
    } else if (waitEndedMs - arrivedMs > NO_SHOW_MAX_WAIT_MS) {
      fieldErrors.wait_ended_time ??= v.waitExceeds24h;
    }
  }

  const attempts = values.contact_attempts ?? [];
  if (attempts.length === 0) {
    fieldErrors.contact_attempts = v.contactsAtLeastOne;
  } else if (attempts.length > NO_SHOW_MAX_CONTACT_ATTEMPTS) {
    fieldErrors.contact_attempts = v.contactsMax;
  }

  const normalizedAttempts: OperationNoShowContactAttemptInput[] = [];
  attempts.forEach((attempt, index) => {
    const channel = attempt.channel;
    const result = attempt.result;
    const cDate = attempt.date.trim();
    const cTime = attempt.time.trim();
    const cIso = composeSantoDomingoInstant(cDate, cTime);

    if (!channel || !(NO_SHOW_CHANNELS as readonly string[]).includes(channel)) {
      fieldErrors[`contact_attempts.${index}.channel`] = v.contactChannelRequired;
    }
    if (!result || !(NO_SHOW_RESULTS as readonly string[]).includes(result)) {
      fieldErrors[`contact_attempts.${index}.result`] = v.contactResultRequired;
    }
    if (!cDate) {
      fieldErrors[`contact_attempts.${index}.date`] = v.contactDateRequired;
    } else if (!cIso) {
      if (!cTime) {
        fieldErrors[`contact_attempts.${index}.time`] = v.contactTimeRequired;
      } else {
        fieldErrors[`contact_attempts.${index}.date`] = v.contactDateRequired;
      }
    } else {
      const cMs = Date.parse(cIso);
      if (cMs > nowMs) {
        fieldErrors[`contact_attempts.${index}.time`] = v.contactFuture;
      } else if (
        Number.isFinite(scheduledMs) &&
        (cMs < scheduledMs - NO_SHOW_EARLY_WINDOW_MS || cMs > scheduledMs + NO_SHOW_LATE_WINDOW_MS)
      ) {
        fieldErrors[`contact_attempts.${index}.time`] = v.contactOutOfWindow;
      }
    }

    if (
      channel &&
      (NO_SHOW_CHANNELS as readonly string[]).includes(channel) &&
      result &&
      (NO_SHOW_RESULTS as readonly string[]).includes(result) &&
      cIso
    ) {
      normalizedAttempts.push({
        channel: channel as OperationNoShowChannel,
        attempted_at: cIso,
        result: result as OperationNoShowResult,
      });
    }
  });

  const cleanReason = values.reason.trim();
  if (!cleanReason) {
    fieldErrors.reason = v.reasonRequired;
  } else if (cleanReason.length > 500) {
    fieldErrors.reason = v.reasonMaxLength;
  }

  if (
    Object.keys(fieldErrors).length > 0 ||
    !arrivedIso ||
    !waitEndedIso ||
    normalizedAttempts.length === 0
  ) {
    return { fieldErrors, body: null };
  }

  return {
    fieldErrors: {},
    body: {
      arrived_at: arrivedIso,
      wait_ended_at: waitEndedIso,
      contact_attempts: normalizedAttempts,
      reason: cleanReason,
    },
  };
}
