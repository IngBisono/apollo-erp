import type {
  OperationRegularizationEvent,
  OperationRegularizationStatus,
  OperationService,
  OperationUnplannedDetails,
  OperationUnplannedService,
  OperationUnplannedServiceInput,
} from "../../api/operations-api";
import { es } from "../../i18n/es";
import { parsePassengerField } from "../reservations/reservation-helpers";
import { composeSantoDomingoInstant } from "../reservations/santo-domingo-time";

const copy = es.operations.unplanned;

export const EVIDENCE_KINDS = ["voucher", "email", "message", "document", "verbal"] as const;
export type EvidenceKind = OperationUnplannedDetails["evidence"]["kinds"][number];
export type UnplannedOrigin = OperationUnplannedService["origin"];

/** Same provisional window the contract documents; the server has the last word. */
const PAST_HOURS = 168;
const FUTURE_HOURS: Record<UnplannedOrigin, number> = { go_show: 24, agency_urgent: 168 };
const PHONE_RE = /^[0-9+(). xX#-]{1,40}$/;

export function formatOperationOrigin(service: Pick<OperationService, "origin">): string {
  return service.origin === "reservation"
    ? es.operations.noReservation
    : copy.origins[service.origin];
}

export function formatEvidence(evidence: OperationUnplannedDetails["evidence"]): string {
  return evidence.available
    ? evidence.kinds.map((kind) => copy.evidenceKinds[kind]).join(", ")
    : copy.detail.noEvidence;
}

export type UnplannedFormValues = {
  origin: "" | UnplannedOrigin;
  lead_name: string;
  adults: string;
  children: string;
  infants: string;
  origin_id: string;
  destination_id: string;
  date: string;
  time: string;
  mode: "private" | "shared";
  flight: string;
  phone: string;
  language: string;
  claimed_agency_name: string;
  internal_note: string;
  authorized_by: string;
  authorization_reason: string;
  evidence: "" | "available" | "none";
  evidence_kinds: EvidenceKind[];
  evidence_note: string;
};

export const emptyUnplannedForm: UnplannedFormValues = {
  origin: "",
  lead_name: "",
  adults: "",
  children: "0",
  infants: "0",
  origin_id: "",
  destination_id: "",
  date: "",
  time: "",
  mode: "private",
  flight: "",
  phone: "",
  language: "",
  claimed_agency_name: "",
  internal_note: "",
  authorized_by: "",
  authorization_reason: "",
  evidence: "",
  evidence_kinds: [],
  evidence_note: "",
};

export type UnplannedCommandBody = Omit<OperationUnplannedServiceInput, "operation_id">;

export function buildUnplannedCommand(
  values: UnplannedFormValues,
  nowMs = Date.now(),
):
  | { errors: Partial<Record<keyof UnplannedFormValues, string>>; body: null }
  | { errors: null; body: UnplannedCommandBody } {
  const errors: Partial<Record<keyof UnplannedFormValues, string>> = {};
  const invalid = copy.register.validation;
  const shared = es.reservations.form.validation;
  const optional = (value: string) => value.trim() || null;

  if (!values.origin) errors.origin = invalid.origin;
  const leadName = values.lead_name.trim();
  if (!leadName || leadName.length > 160) errors.lead_name = invalid.leadName;

  const [adults, children, infants] = [values.adults, values.children, values.infants].map(
    parsePassengerField,
  );
  if (adults === null) errors.adults = es.catalog.excursionRates.checker.passengersInvalid;
  if (children === null) errors.children = es.catalog.excursionRates.checker.passengersInvalid;
  if (infants === null) errors.infants = es.catalog.excursionRates.checker.passengersInvalid;
  if (adults === 0 && children === 0 && infants === 0) errors.adults = shared.passengersMinOne;

  if (!values.origin_id) errors.origin_id = shared.originRequired;
  if (!values.destination_id) errors.destination_id = shared.destinationRequired;
  else if (values.destination_id === values.origin_id) {
    errors.destination_id = es.reservations.routes.samePlace;
  }

  const scheduledAt = composeSantoDomingoInstant(values.date, values.time);
  if (!values.date) errors.date = shared.dateRequired;
  if (!values.time) errors.time = shared.timeRequired;
  if (scheduledAt && values.origin) {
    const hours = (Date.parse(scheduledAt) - nowMs) / 3_600_000;
    if (hours < -PAST_HOURS || hours > FUTURE_HOURS[values.origin]) {
      errors.date = invalid.windows[values.origin];
    }
  } else if (!scheduledAt && values.date && values.time) {
    errors.date = shared.dateRequired;
  }

  const flight = optional(values.flight);
  const phone = optional(values.phone);
  const language = optional(values.language)?.toLowerCase() ?? null;
  const agency = optional(values.claimed_agency_name);
  const internalNote = optional(values.internal_note);
  if (flight && flight.length > 20) errors.flight = invalid.flight;
  if (phone && !PHONE_RE.test(phone)) errors.phone = shared.phoneInvalid;
  if (language && !/^[a-z]{2}$/.test(language)) errors.language = shared.languageInvalid;
  if (agency && agency.length > 160) errors.claimed_agency_name = invalid.claimedAgency;
  if (internalNote && internalNote.length > 2000) errors.internal_note = invalid.internalNote;

  const authorizedBy = values.authorized_by.trim();
  const authorizationReason = values.authorization_reason.trim();
  if (!authorizedBy || authorizedBy.length > 160) errors.authorized_by = invalid.authorizedBy;
  if (!authorizationReason || authorizationReason.length > 500) {
    errors.authorization_reason = invalid.authorizationReason;
  }

  const evidenceNote = optional(values.evidence_note);
  if (!values.evidence) errors.evidence = invalid.evidence;
  if (values.evidence === "available" && values.evidence_kinds.length === 0) {
    errors.evidence_kinds = invalid.evidenceKinds;
  }
  if (evidenceNote && evidenceNote.length > 500) errors.evidence_note = invalid.evidenceNote;

  if (
    Object.keys(errors).length > 0 ||
    !values.origin ||
    !scheduledAt ||
    adults === null ||
    children === null ||
    infants === null
  ) {
    return { errors, body: null };
  }
  return {
    errors: null,
    body: {
      expected_revision: 0,
      origin: values.origin,
      lead_name: leadName,
      adults,
      children,
      infants,
      origin_id: values.origin_id,
      destination_id: values.destination_id,
      scheduled_at: scheduledAt,
      mode: values.mode,
      flight,
      phone,
      language,
      claimed_agency_name: agency,
      internal_note: internalNote,
      authorized_by: authorizedBy,
      authorization_reason: authorizationReason,
      evidence:
        values.evidence === "available"
          ? { available: true, kinds: values.evidence_kinds, note: evidenceNote }
          : { available: false, kinds: [], note: evidenceNote },
    },
  };
}

export type RegularizationAction = "investigate" | "link" | "reject" | "reopen" | "undo";

const ACTIONS_BY_STATUS: Record<OperationRegularizationStatus, readonly RegularizationAction[]> = {
  pending: ["investigate", "link", "reject"],
  investigating: ["link", "reject"],
  regularized: ["undo"],
  rejected: ["reopen"],
};

/** Once the reservation withdrew the service, its link can no longer be undone. */
export function regularizationActions(
  service: OperationUnplannedService,
): readonly RegularizationAction[] {
  const { status } = service.unplanned.regularization;
  return status === "regularized" && service.closed ? [] : ACTIONS_BY_STATUS[status];
}

export function formatRegularizationEventLines(
  event: Pick<OperationRegularizationEvent, "before" | "after">,
): readonly string[] {
  const { before, after } = event;
  if (!before) return [copy.history.registered];
  if (after.status === "regularized") return [copy.history.linked];
  if (after.status === "rejected") {
    return [
      copy.history.rejected,
      ...(after.resolution ? [copy.history.resolution(after.resolution)] : []),
    ];
  }
  if (before.status === "regularized") return [copy.history.unlinked];
  return [before.status === "rejected" ? copy.history.reopened : copy.history.investigating];
}
