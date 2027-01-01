import type { TransferRateOption } from "../../api/rates-api";
import type {
  ExcursionReservation,
  Reservation,
  ReservationChange,
  ReservationCreate,
  ReservationExcursionRevisionInput,
  ReservationFrozenExcursionRate,
  ReservationFrozenRate,
  ReservationRevision,
  ReservationRoute,
  ReservationRouteInput,
  ReservationRouteRevisionInput,
  ReservationSource,
  TransferReservation,
  TransferRouteKind,
} from "../../api/reservations-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { formatExcursionAmount, formatExcursionCapacity } from "../catalog/excursion-rates-helpers";
import {
  formatAgeAmount,
  formatChargeUnitLong,
  formatTransferModeLabel,
} from "../catalog/rates-helpers";
import {
  composeSantoDomingoInstant,
  extractSantoDomingoDateTime,
  formatSantoDomingoDateTime,
} from "./santo-domingo-time";

const PHONE_RE = /^[0-9+(). xX#-]{1,40}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NON_EMPTY_INT_RE = /^(?:0|[1-9][0-9]{0,2})$/;
const LANGUAGE_RE = /^[a-z]{2}$/;

export function reservationRouteScheduleLabel(
  kind: TransferRouteKind | undefined,
  field: "date" | "time" | "dateTime" = "dateTime",
): string {
  const copy = es.reservations.routes.schedule;
  const event =
    kind === "arrival"
      ? copy.arrival
      : kind === "departure" || kind === "local"
        ? copy.pickup
        : copy.service;
  return `${copy[field]} ${event}`;
}

export function formatFlightDeparture(instant: string | null): string {
  return instant ? formatSantoDomingoDateTime(instant) : es.catalog.history.valueEmpty;
}

/** Keeps the seconds of a saved instant that the form shows only to the minute. */
export function draftInstant(
  date: string,
  time: string,
  saved: string | null | undefined,
): string | null {
  const original = saved ? extractSantoDomingoDateTime(saved) : null;
  return saved && original?.date === date && original.time === time
    ? saved
    : composeSantoDomingoInstant(date, time);
}

export type TransferRouteDraft = {
  routeId: string | null;
  consultRates: boolean;
  rateSelection: { signature: string; key: string } | null;
  pendingSignature: string;
  origin_id: string;
  destination_id: string;
  date: string;
  time: string;
  flight: string;
  flightDepartureDate: string;
  flightDepartureTime: string;
  mode: "private" | "shared";
  leadOverride: boolean;
  leadName: string;
  passengerOverride: boolean;
  adults: string;
  children: string;
  infants: string;
};

export type ReservationFormValues = {
  excursion: ExcursionDraft;
  routes: TransferRouteDraft[];
  holder_name: string;
  email: string;
  phone: string;
  language: string;
  adults: string;
  children: string;
  infants: string;
  members: string[];
  source: ReservationSource;
  agency_id: string;
  contact_id: string;
  agency_reference: string;
  representative_user_id: string;
  public_notes: string;
  internal_notes: string;
};

export type ExcursionDraft = {
  excursion_id: string;
  service_date: string;
  shift_id: string;
  lodging_id: string;
  supplier_id: string;
  supplier_reason?: string;
  details: string;
  pickup: { time: string; location: string };
  modifyTime: boolean;
  modifyLocation: boolean;
  consultRates: boolean;
  rateSelection: { signature: string; key: string } | null;
  units: string;
  pendingSignature: string;
};

export function excursionToDraft(reservation?: ExcursionReservation): ExcursionDraft {
  const saved = reservation?.excursion;
  return {
    excursion_id: saved?.excursion_id ?? "",
    service_date: saved?.service_date ?? "",
    shift_id: saved?.shift_id ?? "",
    lodging_id: saved?.lodging_id ?? "",
    supplier_id: saved?.supplier_id ?? "",
    details: saved?.details ?? "",
    pickup: {
      time: saved?.pickup.time_overridden ? (saved.pickup.time ?? "") : "",
      location: saved?.pickup.location_overridden ? (saved.pickup.location ?? "") : "",
    },
    modifyTime: saved?.pickup.time_overridden ?? false,
    modifyLocation: saved?.pickup.location_overridden ?? false,
    consultRates: false,
    rateSelection: null,
    units: "",
    pendingSignature: "",
  };
}

export function savedExcursionRateSignature(reservation: ExcursionReservation): string {
  return excursionRateSignature({
    ...reservation.excursion,
    adults: String(reservation.adults),
    children: String(reservation.children),
    infants: String(reservation.infants),
    agency_id: reservation.agency_id,
  });
}

export function excursionRateSignature(
  input: Pick<ExcursionDraft, "excursion_id" | "service_date" | "shift_id"> &
    Pick<ReservationFormValues, "adults" | "children" | "infants"> & { agency_id: string | null },
) {
  return JSON.stringify([
    input.excursion_id,
    input.service_date,
    input.shift_id,
    input.adults,
    input.children,
    input.infants,
    input.agency_id || null,
  ]);
}

export type ReservationConflictComparisonResolvers = {
  resolvePlaceName: (placeId: string) => string;
  resolveSupplierName?: (supplierId: string) => string;
  resolveAgencyName: (agencyId: string | null) => string;
  resolveContactName?: (contactId: string | null, agencyId: string | null) => string;
  resolveRepresentativeName: (userId: number | null) => string;
};

export type ReservationRateDisplayInput =
  | Pick<ReservationFrozenRate, "vehicle" | "amount" | "currency" | "charge_unit" | "revision">
  | Pick<TransferRateOption, "vehicle" | "amount" | "currency" | "charge_unit" | "revision">;

export function formatReservationRateChoiceLabel(
  rate: ReservationRateDisplayInput | null | undefined,
): string {
  if (!rate) {
    return es.reservations.pricing.ratePendingBadge;
  }
  return `${rate.vehicle} · ${formatReservationRateSummary(rate)} ${es.reservations.pricing.rateRevisionSuffix(rate.revision)}`;
}

export function formatPreSaveOptionDisplay(option: TransferRateOption): string {
  return es.reservations.pricing.optionLabel(
    option.vehicle,
    option.max_passengers,
    `${option.amount} ${option.currency} ${formatChargeUnitLong(option.charge_unit)}`,
  );
}

export function formatReservationRouteTotal(
  route: Pick<ReservationRoute, "total" | "total_status"> & {
    rate: Pick<ReservationFrozenRate, "currency"> | null;
  },
): string {
  if (route.total_status === "calculated" && route.total && route.rate) {
    return `${route.total} ${route.rate.currency}`;
  }
  if (route.total_status === "rule_pending") {
    return es.reservations.pricing.totalRulePending;
  }
  return es.reservations.pricing.ratePendingBadge;
}

export function formatReservationChannelAgency(
  reservation: Pick<Reservation, "source" | "channel" | "agency_name" | "agency_id">,
): string {
  if (reservation.source === "agency") {
    return reservation.agency_name
      ? `${es.reservations.pricing.channelB2B} · ${reservation.agency_name}`
      : es.reservations.channels.b2b;
  }
  if (reservation.source === "representative") {
    return es.reservations.channels.b2cRepresentative;
  }
  return es.reservations.channels.b2cOffice;
}

export function formatPassengersCompact(adults: number, children: number, infants: number): string {
  return es.reservations.pricing.passengersCompact(adults, children, infants);
}

export function parsePassengerField(raw: string): number | null {
  const trimmed = raw.trim();
  if (!NON_EMPTY_INT_RE.test(trimmed)) return null;
  const n = Number.parseInt(trimmed, 10);
  return n >= 0 && n <= 999 ? n : null;
}

export function validateReservationFormDraft(
  values: ReservationFormValues,
  agencyPolicy: "required" | "optional" | "unused" | null,
): {
  fieldErrors: Record<string, string>;
  adults: number;
  children: number;
  infants: number;
  members: string[];
} {
  const fieldErrors: Record<string, string> = {};

  if (!values.holder_name.trim()) {
    fieldErrors.holder_name = es.reservations.form.validation.holderRequired;
  }

  const cleanEmail = values.email.trim();
  if (cleanEmail && (!EMAIL_RE.test(cleanEmail) || cleanEmail.length > 254)) {
    fieldErrors.email = es.reservations.form.validation.emailInvalid;
  }

  const cleanPhone = values.phone.trim();
  if (cleanPhone && !PHONE_RE.test(cleanPhone)) {
    fieldErrors.phone = es.reservations.form.validation.phoneInvalid;
  }

  const cleanLanguage = values.language.trim().toLowerCase();
  if (cleanLanguage && !LANGUAGE_RE.test(cleanLanguage)) {
    fieldErrors.language = es.reservations.form.validation.languageInvalid;
  }

  const adults = parsePassengerField(values.adults) ?? -1;
  const children = parsePassengerField(values.children) ?? -1;
  const infants = parsePassengerField(values.infants) ?? -1;
  if (adults < 0) {
    fieldErrors.adults = es.reservations.form.validation.passengersMinOne;
  }
  if (children < 0) {
    fieldErrors.children = es.reservations.form.validation.passengersMinOne;
  }
  if (infants < 0) {
    fieldErrors.infants = es.reservations.form.validation.passengersMinOne;
  }
  if (adults >= 0 && children >= 0 && infants >= 0 && adults + children + infants < 1) {
    fieldErrors.adults = es.reservations.form.validation.passengersMinOne;
  }

  if (values.source === "agency") {
    if (!values.agency_id.trim()) {
      fieldErrors.agency_id = es.reservations.form.validation.agencyRequired;
    } else if (agencyPolicy === null) {
      fieldErrors.agency_id = es.reservations.form.agencyPolicyError;
    } else if (agencyPolicy === "required" && !values.agency_reference.trim()) {
      fieldErrors.agency_reference = es.reservations.form.validation.agencyReferenceRequired;
    }
  } else if (values.source === "representative") {
    const repId = Number.parseInt(values.representative_user_id.trim(), 10);
    if (!Number.isInteger(repId) || repId < 1) {
      fieldErrors.representative_user_id = es.reservations.form.validation.representativeRequired;
    }
  }

  const members = values.members.map((item) => item.trim()).filter(Boolean);

  return {
    fieldErrors,
    adults: Math.max(0, adults),
    children: Math.max(0, children),
    infants: Math.max(0, infants),
    members,
  };
}

export function buildExcursionCreateBody(
  values: ReservationFormValues,
  header: HeaderPayload,
  excursion: ReservationExcursionRevisionInput,
  policy: "required" | "optional" | "unused" | null,
): ReservationCreateBody {
  const { rate } = excursion;
  if (rate.choice === "keep") throw new Error(es.patterns.form.validationSummary);
  return {
    expected_revision: 0,
    ...buildCommonReservationBody(values, header, policy),
    type: "excursion",
    excursion: { ...excursion, rate },
  };
}

export function buildExcursionRevisionBody(
  values: ReservationFormValues,
  header: HeaderPayload,
  excursion: ReservationExcursionRevisionInput,
  policy: "required" | "optional" | "unused" | null,
  revision: number,
): ReservationRevisionBody {
  return {
    expected_revision: revision,
    ...buildCommonReservationBody(values, header, policy),
    type: "excursion",
    excursion,
  };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type ReservationCreateBody = DistributiveOmit<ReservationCreate, "operation_id">;
export type ReservationRevisionBody = DistributiveOmit<ReservationRevision, "operation_id">;

export function attachOperationIdToCreateBody(
  body: ReservationCreateBody,
  operationId: string,
): ReservationCreate {
  return {
    operation_id: operationId,
    ...body,
  } as ReservationCreate;
}

export function attachOperationIdToRevisionBody(
  body: ReservationRevisionBody,
  operationId: string,
): ReservationRevision {
  return {
    operation_id: operationId,
    ...body,
  } as ReservationRevision;
}

type HeaderPayload = Pick<
  ReturnType<typeof validateReservationFormDraft>,
  "adults" | "children" | "infants" | "members"
>;

function buildCommonReservationBody(
  values: ReservationFormValues,
  header: HeaderPayload,
  agencyPolicy: "required" | "optional" | "unused" | null,
) {
  const common = {
    holder_name: values.holder_name.trim(),
    email: values.email.trim() || null,
    phone: values.phone.trim() || null,
    language: values.language.trim().toLowerCase() || null,
    adults: header.adults,
    children: header.children,
    infants: header.infants,
    members: header.members,
    public_notes: values.public_notes.trim() || null,
    internal_notes: values.internal_notes.trim() || null,
  };
  if (values.source === "agency") {
    return {
      ...common,
      source: "agency" as const,
      agency_id: values.agency_id,
      contact_id: values.contact_id.trim() || null,
      ...(agencyPolicy !== "unused"
        ? { agency_reference: values.agency_reference.trim() || null }
        : {}),
    };
  }
  if (values.source === "representative") {
    return {
      ...common,
      source: "representative" as const,
      representative_user_id: Number.parseInt(values.representative_user_id, 10),
    };
  }
  return { ...common, source: "office" as const };
}

export function buildCreateReservationBody(
  values: ReservationFormValues,
  header: HeaderPayload,
  routes: readonly ReservationRouteInput[],
  agencyPolicy: "required" | "optional" | "unused" | null,
): ReservationCreateBody {
  return {
    expected_revision: 0,
    ...buildCommonReservationBody(values, header, agencyPolicy),
    type: "transfer",
    routes,
  };
}

export function buildReviseReservationBody(
  values: ReservationFormValues,
  header: HeaderPayload,
  routes: readonly ReservationRouteRevisionInput[],
  agencyPolicy: "required" | "optional" | "unused" | null,
  expectedRevision: number,
): ReservationRevisionBody {
  return {
    expected_revision: expectedRevision,
    ...buildCommonReservationBody(values, header, agencyPolicy),
    type: "transfer",
    routes,
  };
}

export function formatReservationRateSummary(
  rate: Pick<ReservationFrozenRate, "amount" | "currency" | "charge_unit">,
): string {
  return `${rate.amount} ${rate.currency} ${formatChargeUnitLong(rate.charge_unit)}`;
}

export function formatReservationChangeSummary(
  entry: ReservationChange,
  resolvers: ReservationConflictComparisonResolvers,
): readonly string[] {
  const { before, after } = entry;
  const fields = es.reservations.form.fields;

  const resolveContact = (contactId: string | null, agencyId: string | null) =>
    !contactId
      ? es.catalog.history.valueEmpty
      : (resolvers.resolveContactName?.(contactId, agencyId) ?? es.reservations.unavailableLabel);

  if (before === null) {
    const initialLines = [
      es.catalog.history.createdEntry,
      es.catalog.history.fieldInitial(fields.holder_name, after.holder_name),
      ...(after.language ? [es.catalog.history.fieldInitial(fields.language, after.language)] : []),
      ...(after.type === "transfer"
        ? after.routes.map((route, index) => summarizeHistoryRoute(route, index, resolvers))
        : excursionSnapshotFields(after.excursion, resolvers)
            .filter(
              ([label]) => label !== es.reservations.excursion.units || after.excursion.rate?.units,
            )
            .map(([label, value]) => es.catalog.history.fieldInitial(label, value))),
      es.catalog.history.fieldInitial(
        es.reservations.columns.passengers,
        formatPassengersCompact(after.adults, after.children, after.infants),
      ),
      es.catalog.history.fieldInitial(
        fields.source,
        after.source === "agency"
          ? `${es.reservations.sources.agency}: ${resolvers.resolveAgencyName(after.agency_id)}`
          : after.source === "representative"
            ? `${es.reservations.sources.representative}: ${resolvers.resolveRepresentativeName(after.representative_user_id)}`
            : es.reservations.sources.office,
      ),
    ];
    if (after.source === "agency" && after.contact_id) {
      initialLines.push(
        es.catalog.history.fieldInitial(
          fields.contact_id,
          resolveContact(after.contact_id, after.agency_id),
        ),
      );
    }
    return initialLines;
  }

  const lines: string[] = [];

  if (entry.restored_from_revision != null) {
    lines.push(es.reservations.restore.historyEntry(entry.restored_from_revision));
    if (entry.reason) {
      lines.push(es.catalog.history.fieldInitial(es.reservations.statusReason, entry.reason));
    }
  }

  if (before.status !== after.status) {
    lines.push(
      es.catalog.history.fieldChange(
        es.reservations.statusLabel,
        es.reservations.statusNames[before.status],
        es.reservations.statusNames[after.status],
      ),
    );
    if (after.status_reason) {
      lines.push(
        es.catalog.history.fieldInitial(es.reservations.statusReason, after.status_reason),
      );
    }
  }
  if (before.holder_name !== after.holder_name) {
    lines.push(
      es.catalog.history.fieldChange(fields.holder_name, before.holder_name, after.holder_name),
    );
  }
  if ((before.email ?? "") !== (after.email ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.email,
        before.email ?? es.catalog.history.valueEmpty,
        after.email ?? es.catalog.history.valueEmpty,
      ),
    );
  }
  if ((before.phone ?? "") !== (after.phone ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.phone,
        before.phone ?? es.catalog.history.valueEmpty,
        after.phone ?? es.catalog.history.valueEmpty,
      ),
    );
  }
  if ((before.language ?? "") !== (after.language ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.language,
        before.language ?? es.catalog.history.valueEmpty,
        after.language ?? es.catalog.history.valueEmpty,
      ),
    );
  }
  if (
    before.adults !== after.adults ||
    before.children !== after.children ||
    before.infants !== after.infants
  ) {
    lines.push(
      es.catalog.history.fieldChange(
        es.reservations.columns.passengers,
        formatPassengersCompact(before.adults, before.children, before.infants),
        formatPassengersCompact(after.adults, after.children, after.infants),
      ),
    );
  }
  if (before.members.join(", ") !== after.members.join(", ")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.members,
        before.members.join(", ") || es.catalog.history.valueEmpty,
        after.members.join(", ") || es.catalog.history.valueEmpty,
      ),
    );
  }
  if (
    before.source !== after.source ||
    before.agency_id !== after.agency_id ||
    before.representative_user_id !== after.representative_user_id
  ) {
    const formatOriginParty = (
      source: ReservationSource,
      agencyId: string | null,
      repId: number | null,
    ) => {
      if (source === "agency") {
        return `${es.reservations.sources.agency}: ${resolvers.resolveAgencyName(agencyId)}`;
      }
      if (source === "representative") {
        return `${es.reservations.sources.representative}: ${resolvers.resolveRepresentativeName(repId)}`;
      }
      return es.reservations.sources.office;
    };
    lines.push(
      es.catalog.history.fieldChange(
        fields.source,
        formatOriginParty(before.source, before.agency_id, before.representative_user_id),
        formatOriginParty(after.source, after.agency_id, after.representative_user_id),
      ),
    );
  }
  if ((before.contact_id ?? "") !== (after.contact_id ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.contact_id,
        resolveContact(before.contact_id, before.agency_id),
        resolveContact(after.contact_id, after.agency_id),
      ),
    );
  }
  if ((before.agency_reference ?? "") !== (after.agency_reference ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.agency_reference,
        before.agency_reference ?? es.catalog.history.valueEmpty,
        after.agency_reference ?? es.catalog.history.valueEmpty,
      ),
    );
  }

  if (before.type === "excursion" && after.type === "excursion") {
    const previous = new Map(excursionSnapshotFields(before.excursion, resolvers));
    for (const [label, value] of excursionSnapshotFields(after.excursion, resolvers)) {
      const original = previous.get(label) ?? es.catalog.history.valueEmpty;
      if (original !== value) lines.push(es.catalog.history.fieldChange(label, original, value));
    }
    for (const key of ["public_notes", "internal_notes"] as const) {
      if (before[key] !== after[key]) {
        lines.push(
          es.catalog.history.fieldChange(
            fields[key],
            before[key] ?? es.catalog.history.valueEmpty,
            after[key] ?? es.catalog.history.valueEmpty,
          ),
        );
      }
    }
    return lines;
  }
  if (before.type !== "transfer" || after.type !== "transfer") return lines;

  const beforeById = new Map(before.routes.map((route) => [route.id, route]));
  const afterIds = new Set(after.routes.map((route) => route.id));
  const sharedBefore = before.routes
    .filter((route) => afterIds.has(route.id))
    .map((route) => route.id);
  const sharedAfter = after.routes
    .filter((route) => beforeById.has(route.id))
    .map((route) => route.id);
  if (sharedBefore.some((id, index) => id !== sharedAfter[index])) {
    lines.push(es.reservations.routes.reordered);
  }
  before.routes.forEach((route, index) => {
    if (!afterIds.has(route.id))
      lines.push(es.reservations.routes.removed(summarizeHistoryRoute(route, index, resolvers)));
  });
  after.routes.forEach((afterRoute, index) => {
    const beforeRoute = beforeById.get(afterRoute.id);
    if (!beforeRoute) {
      lines.push(es.reservations.routes.added(summarizeHistoryRoute(afterRoute, index, resolvers)));
      return;
    }
    const firstChange = lines.length;
    const beforePeople = routeTravelerLabels(beforeRoute);
    const afterPeople = routeTravelerLabels(afterRoute);
    for (const [field, label] of [
      ["lead", es.reservations.routes.lead],
      ["passengers", es.reservations.columns.passengers],
    ] as const) {
      if (beforePeople[field] !== afterPeople[field])
        lines.push(es.catalog.history.fieldChange(label, beforePeople[field], afterPeople[field]));
    }
    if (beforeRoute.kind !== afterRoute.kind)
      lines.push(
        es.catalog.history.fieldChange(
          es.reservations.routes.type,
          es.reservations.routes.kinds[beforeRoute.kind],
          es.reservations.routes.kinds[afterRoute.kind],
        ),
      );
    if (beforeRoute.origin_id !== afterRoute.origin_id) {
      lines.push(
        es.catalog.history.fieldChange(
          fields.origin_id,
          resolvers.resolvePlaceName(beforeRoute.origin_id),
          resolvers.resolvePlaceName(afterRoute.origin_id),
        ),
      );
    }
    if (beforeRoute.destination_id !== afterRoute.destination_id) {
      lines.push(
        es.catalog.history.fieldChange(
          fields.destination_id,
          resolvers.resolvePlaceName(beforeRoute.destination_id),
          resolvers.resolvePlaceName(afterRoute.destination_id),
        ),
      );
    }
    if (beforeRoute.scheduled_at !== afterRoute.scheduled_at) {
      lines.push(
        es.catalog.history.fieldChange(
          reservationRouteScheduleLabel(afterRoute.kind),
          formatSantoDomingoDateTime(beforeRoute.scheduled_at),
          formatSantoDomingoDateTime(afterRoute.scheduled_at),
        ),
      );
    }
    if (beforeRoute.mode !== afterRoute.mode) {
      lines.push(
        es.catalog.history.fieldChange(
          fields.mode,
          formatTransferModeLabel(beforeRoute.mode),
          formatTransferModeLabel(afterRoute.mode),
        ),
      );
    }
    if ((beforeRoute.flight ?? "") !== (afterRoute.flight ?? "")) {
      lines.push(
        es.catalog.history.fieldChange(
          fields.flight,
          beforeRoute.flight ?? es.catalog.history.valueEmpty,
          afterRoute.flight ?? es.catalog.history.valueEmpty,
        ),
      );
    }
    if (beforeRoute.flight_departure_at !== afterRoute.flight_departure_at) {
      lines.push(
        es.catalog.history.fieldChange(
          es.reservations.routes.flightDeparture,
          formatFlightDeparture(beforeRoute.flight_departure_at),
          formatFlightDeparture(afterRoute.flight_departure_at),
        ),
      );
    }
    const beforeRate = beforeRoute.rate;
    const afterRate = afterRoute.rate;
    const rateTermsChanged =
      beforeRate?.id !== afterRate?.id ||
      beforeRate?.revision !== afterRate?.revision ||
      beforeRate?.amount !== afterRate?.amount ||
      beforeRate?.currency !== afterRate?.currency ||
      beforeRate?.charge_unit !== afterRate?.charge_unit ||
      beforeRate?.vehicle !== afterRate?.vehicle;

    if (
      beforeRoute.rate_status !== afterRoute.rate_status ||
      beforeRoute.total !== afterRoute.total ||
      rateTermsChanged
    ) {
      const describeSnapshotPrice = (snap: typeof beforeRoute) => {
        const basePrice =
          snap.total_status === "calculated" && snap.total && snap.rate
            ? `${snap.total} ${snap.rate.currency}`
            : snap.total_status === "rule_pending"
              ? es.reservations.pricing.totalRulePending
              : es.reservations.pricing.ratePendingBadge;
        if (!snap.rate || !rateTermsChanged) {
          return basePrice;
        }
        const includeRevision =
          beforeRate?.id === afterRate?.id && beforeRate?.revision !== afterRate?.revision;
        const rateDetail = `${snap.rate.vehicle} · ${formatReservationRateSummary(snap.rate)}${
          includeRevision
            ? ` ${es.reservations.pricing.rateRevisionSuffix(snap.rate.revision)}`
            : ""
        }`;
        return `${basePrice} (${rateDetail})`;
      };
      lines.push(
        es.catalog.history.fieldChange(
          es.reservations.columns.price,
          describeSnapshotPrice(beforeRoute),
          describeSnapshotPrice(afterRoute),
        ),
      );
    }
    if (before.routes.length > 1 || after.routes.length > 1) {
      for (let line = firstChange; line < lines.length; line++) {
        lines[line] = `${es.reservations.routes.title(index + 1)} · ${lines[line]}`;
      }
    }
  });

  if ((before.public_notes ?? "") !== (after.public_notes ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.public_notes,
        before.public_notes ?? es.catalog.history.valueEmpty,
        after.public_notes ?? es.catalog.history.valueEmpty,
      ),
    );
  }
  if ((before.internal_notes ?? "") !== (after.internal_notes ?? "")) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.internal_notes,
        before.internal_notes ?? es.catalog.history.valueEmpty,
        after.internal_notes ?? es.catalog.history.valueEmpty,
      ),
    );
  }

  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

function formatConflictSourceLabel(
  source: ReservationSource,
  agencyId: string | null,
  agencyName: string | null,
  repId: number | null,
  resolvers: ReservationConflictComparisonResolvers,
): string {
  if (source === "agency") {
    return `${es.reservations.pricing.channelB2B} · ${
      agencyName ?? resolvers.resolveAgencyName(agencyId)
    }`;
  }
  if (source === "representative") {
    return `${es.reservations.channels.b2cRepresentative} · ${resolvers.resolveRepresentativeName(
      repId,
    )}`;
  }
  return es.reservations.channels.b2cOffice;
}

export function buildReservationConflictComparison(
  draft: ReservationFormValues,
  serverRecord: Reservation,
  resolvers: ReservationConflictComparisonResolvers,
  options?: {
    draftRateLabels?: readonly string[];
    excursionFields?: ReadonlyMap<string, string>;
  },
): readonly ConflictFieldComparison[] {
  const fields = es.reservations.form.fields;
  const draftMembers = draft.members.map((m) => m.trim()).filter(Boolean);
  const draftRepId =
    draft.source === "representative" && draft.representative_user_id.trim()
      ? Number.parseInt(draft.representative_user_id.trim(), 10)
      : null;

  return [
    {
      label: fields.holder_name,
      serverValue: serverRecord.holder_name,
      draftValue: draft.holder_name.trim(),
    },
    {
      label: fields.email,
      serverValue: serverRecord.email ?? es.catalog.history.valueEmpty,
      draftValue: draft.email.trim() || es.catalog.history.valueEmpty,
    },
    {
      label: fields.phone,
      serverValue: serverRecord.phone ?? es.catalog.history.valueEmpty,
      draftValue: draft.phone.trim() || es.catalog.history.valueEmpty,
    },
    {
      label: fields.language,
      serverValue: serverRecord.language ?? es.catalog.history.valueEmpty,
      draftValue: draft.language.trim().toLowerCase() || es.catalog.history.valueEmpty,
    },
    {
      label: es.reservations.columns.passengers,
      serverValue: formatPassengersCompact(
        serverRecord.adults,
        serverRecord.children,
        serverRecord.infants,
      ),
      draftValue: formatPassengersCompact(
        parsePassengerField(draft.adults) ?? 0,
        parsePassengerField(draft.children) ?? 0,
        parsePassengerField(draft.infants) ?? 0,
      ),
    },
    {
      label: fields.members,
      serverValue: serverRecord.members.join(", ") || es.catalog.history.valueEmpty,
      draftValue: draftMembers.join(", ") || es.catalog.history.valueEmpty,
    },
    {
      label: fields.source,
      serverValue: formatConflictSourceLabel(
        serverRecord.source,
        serverRecord.agency_id,
        serverRecord.agency_name,
        serverRecord.representative_user_id,
        resolvers,
      ),
      draftValue: formatConflictSourceLabel(
        draft.source,
        draft.source === "agency" ? draft.agency_id || null : null,
        null,
        Number.isInteger(draftRepId) ? draftRepId : null,
        resolvers,
      ),
    },
    {
      label: fields.contact_id,
      serverValue: serverRecord.contact_id
        ? (resolvers.resolveContactName?.(serverRecord.contact_id, serverRecord.agency_id) ??
          es.reservations.unavailableLabel)
        : es.catalog.history.valueEmpty,
      draftValue:
        draft.source === "agency" && draft.contact_id.trim()
          ? (resolvers.resolveContactName?.(draft.contact_id.trim(), draft.agency_id || null) ??
            es.reservations.unavailableLabel)
          : es.catalog.history.valueEmpty,
    },
    {
      label: fields.agency_reference,
      serverValue: serverRecord.agency_reference ?? es.catalog.history.valueEmpty,
      draftValue:
        draft.source === "agency"
          ? draft.agency_reference.trim() || es.catalog.history.valueEmpty
          : es.catalog.history.valueEmpty,
    },
    {
      label: fields.public_notes,
      serverValue: serverRecord.public_notes ?? es.catalog.history.valueEmpty,
      draftValue: draft.public_notes.trim() || es.catalog.history.valueEmpty,
    },
    {
      label: fields.internal_notes,
      serverValue: serverRecord.internal_notes ?? es.catalog.history.valueEmpty,
      draftValue: draft.internal_notes.trim() || es.catalog.history.valueEmpty,
    },
    ...(serverRecord.type === "transfer"
      ? compareReservationRoutes(draft, serverRecord, resolvers, options?.draftRateLabels ?? [])
      : excursionSnapshotFields(serverRecord.excursion, resolvers)
          .filter(([label]) => options?.excursionFields?.has(label))
          .map(([label, serverValue]) => ({
            label,
            serverValue,
            draftValue: options?.excursionFields?.get(label) ?? es.catalog.history.valueEmpty,
          }))),
  ];
}

type ExcursionRateDisplay = Pick<
  ReservationFrozenExcursionRate,
  | "charge_unit"
  | "amount"
  | "currency"
  | "child_amount"
  | "infant_amount"
  | "max_passengers"
  | "unit_name"
  | "unit_capacity"
  | "revision"
>;

/** Declared child and infant prices of a person rate. */
export function formatAgeAmounts(
  rate: Pick<ExcursionRateDisplay, "child_amount" | "infant_amount" | "currency">,
): string {
  const age = es.catalog.rates.age;
  return [
    `${age.childKind}: ${formatAgeAmount(rate.child_amount, rate.currency)}`,
    `${age.infantKind}: ${formatAgeAmount(rate.infant_amount, rate.currency)}`,
  ].join(" · ");
}

export function formatExcursionRateTerms(rate: Omit<ExcursionRateDisplay, "revision">): string {
  return [
    formatExcursionAmount(rate),
    rate.charge_unit === "person" ? formatAgeAmounts(rate) : formatExcursionCapacity(rate),
  ].join(" · ");
}

export function formatExcursionRateLabel(rate: ExcursionRateDisplay | null | undefined): string {
  return rate
    ? `${formatExcursionRateTerms(rate)} ${es.reservations.pricing.rateRevisionSuffix(rate.revision)}`
    : es.reservations.pricing.ratePendingBadge;
}

export function formatExcursionUnits(
  rate: Pick<ExcursionRateDisplay, "unit_name"> | null | undefined,
  units: number | null | undefined,
): string {
  return rate?.unit_name && units ? `${units} × ${rate.unit_name}` : es.catalog.history.valueEmpty;
}

function excursionPriceFields({
  rate,
  ...excursion
}: ExcursionReservation["excursion"]): readonly (readonly [string, string])[] {
  const copy = es.reservations.excursion;
  return [
    [copy.rateHeading, formatExcursionRateLabel(rate)],
    [copy.units, formatExcursionUnits(rate, rate?.units)],
    [copy.total, formatReservationRouteTotal({ ...excursion, rate })],
  ];
}

export function excursionSnapshotFields(
  excursion: ExcursionReservation["excursion"],
  resolvers: Parameters<typeof excursionServiceFields>[1],
): readonly (readonly [string, string])[] {
  return [...excursionServiceFields(excursion, resolvers), ...excursionPriceFields(excursion)];
}

export function excursionServiceFields(
  excursion: ExcursionReservation["excursion"],
  resolvers: Pick<
    ReservationConflictComparisonResolvers,
    "resolvePlaceName" | "resolveSupplierName"
  >,
): readonly (readonly [string, string])[] {
  const copy = es.reservations.excursion;
  const empty = es.catalog.history.valueEmpty;
  const manual = (value: string | null, overridden: boolean) =>
    value ? (overridden ? `${value} · ${copy.manualTag}` : value) : empty;
  return [
    [copy.label, excursion.excursion_name],
    [copy.date, formatCalendarDate(excursion.service_date)],
    [copy.shift, `${excursion.shift_name} · ${excursion.shift_time}`],
    [copy.lodging, excursion.lodging_id ? resolvers.resolvePlaceName(excursion.lodging_id) : empty],
    ...(excursion.supplier_id !== undefined && resolvers.resolveSupplierName
      ? [
          [
            copy.supplier,
            excursion.supplier_id
              ? resolvers.resolveSupplierName(excursion.supplier_id)
              : copy.unassigned,
          ] as const,
        ]
      : []),
    [copy.pickupTime, manual(excursion.pickup.time, excursion.pickup.time_overridden)],
    [copy.pickupLocation, manual(excursion.pickup.location, excursion.pickup.location_overridden)],
    [copy.pickupInstructions, excursion.pickup.instructions ?? empty],
    [copy.details, excursion.details ?? empty],
  ];
}

function compareReservationRoutes(
  draft: ReservationFormValues,
  server: TransferReservation,
  resolvers: ReservationConflictComparisonResolvers,
  rateLabels: readonly string[],
): ConflictFieldComparison[] {
  const draftIds = new Set(draft.routes.map((route) => route.routeId));
  const serverById = new Map(server.routes.map((route, index) => [route.id, { route, index }]));
  const missing = es.reservations.routes.absent;
  const rows = draft.routes.map((route, index) => {
    const stored = route.routeId ? serverById.get(route.routeId) : undefined;
    const origin = stored?.route.origin_id === route.origin_id ? stored.route.origin_name : null;
    const destination =
      stored?.route.destination_id === route.destination_id ? stored.route.destination_name : null;
    const passengerSource = route.passengerOverride ? route : draft;
    const instant = composeSantoDomingoInstant(route.date, route.time);
    return {
      label: es.reservations.routes.title(index + 1),
      serverValue: stored
        ? formatStoredRouteForComparison(stored.route, stored.index, resolvers)
        : missing,
      draftValue: [
        es.reservations.routes.title(index + 1),
        (origin ?? resolvers.resolvePlaceName(route.origin_id)) +
          " → " +
          (destination ?? resolvers.resolvePlaceName(route.destination_id)),
        instant ? formatSantoDomingoDateTime(instant) : `${route.date} ${route.time}`,
        formatTransferModeLabel(route.mode),
        route.flight || es.catalog.history.valueEmpty,
        ...flightDepartureForComparison(
          composeSantoDomingoInstant(route.flightDepartureDate, route.flightDepartureTime),
        ),
        formatRouteTraveler(
          route.leadOverride ? route.leadName : draft.holder_name,
          route.leadOverride,
        ),
        formatRouteTraveler(
          formatPassengersCompact(
            parsePassengerField(passengerSource.adults) ?? 0,
            parsePassengerField(passengerSource.children) ?? 0,
            parsePassengerField(passengerSource.infants) ?? 0,
          ),
          route.passengerOverride,
        ),
        rateLabels[index] ?? es.catalog.history.valueEmpty,
      ].join(" · "),
    };
  });
  for (const [index, route] of server.routes.entries()) {
    if (!draftIds.has(route.id))
      rows.push({
        label: es.reservations.routes.serverOnly(index + 1),
        serverValue: formatStoredRouteForComparison(route, index, resolvers),
        draftValue: missing,
      });
  }
  return rows;
}

function flightDepartureForComparison(instant: string | null): string[] {
  return instant
    ? [`${es.reservations.routes.flightDeparture}: ${formatSantoDomingoDateTime(instant)}`]
    : [];
}

function formatStoredRouteForComparison(
  route: ReservationRoute,
  index: number,
  resolvers: ReservationConflictComparisonResolvers,
): string {
  return [
    es.reservations.routes.title(index + 1),
    (route.origin_name ?? resolvers.resolvePlaceName(route.origin_id)) +
      " → " +
      (route.destination_name ?? resolvers.resolvePlaceName(route.destination_id)),
    formatSantoDomingoDateTime(route.scheduled_at),
    formatTransferModeLabel(route.mode),
    es.reservations.routes.kinds[route.kind],
    route.flight ?? es.catalog.history.valueEmpty,
    ...flightDepartureForComparison(route.flight_departure_at),
    formatRouteTraveler(route.effective.lead_name, route.lead_name !== null),
    formatRouteTraveler(
      formatPassengersCompact(
        route.effective.adults,
        route.effective.children,
        route.effective.infants,
      ),
      route.adults !== null || route.children !== null || route.infants !== null,
    ),
    formatReservationRateChoiceLabel(route.rate),
  ].join(" · ");
}

type RouteSnapshot = Extract<ReservationChange["after"], { type: "transfer" }>["routes"][number];

export function routeTravelerLabels(
  route: Pick<RouteSnapshot, "effective" | "lead_name" | "adults">,
) {
  const { lead_name, adults, children, infants } = route.effective;
  return {
    lead: formatRouteTraveler(lead_name, route.lead_name !== null),
    passengers: formatRouteTraveler(
      formatPassengersCompact(adults, children, infants),
      route.adults !== null,
    ),
  };
}

function summarizeHistoryRoute(
  route: RouteSnapshot,
  index: number,
  resolvers: ReservationConflictComparisonResolvers,
) {
  const people = routeTravelerLabels(route);
  return [
    es.reservations.routes.title(index + 1),
    resolvers.resolvePlaceName(route.origin_id) +
      " → " +
      resolvers.resolvePlaceName(route.destination_id),
    es.reservations.routes.kinds[route.kind],
    `${reservationRouteScheduleLabel(route.kind)}: ${formatSantoDomingoDateTime(route.scheduled_at)}`,
    people.lead,
    people.passengers,
    formatReservationRouteTotal(route),
  ].join(" · ");
}

export function formatReservationTotal(routes: TransferReservation["routes"]): string | null {
  // Anything else would add up wrong: the caller then shows the total of each route instead.
  const twoDecimals = /^\d+\.\d{2}$/;
  const currency = routes[0]?.rate?.currency;
  if (!currency) return null;
  let minorUnits = 0n;
  for (const route of routes) {
    if (
      route.rate?.currency !== currency ||
      route.total_status !== "calculated" ||
      !route.total ||
      !twoDecimals.test(route.total)
    )
      return null;
    minorUnits += BigInt(route.total.replace(".", ""));
  }
  return (
    (minorUnits / 100n).toString() +
    "." +
    (minorUnits % 100n).toString().padStart(2, "0") +
    " " +
    currency
  );
}

/** Mirrors the fields Reservations reports to Operations, which rejects them once under way. */
export function hasOperationalChange(
  base: ReservationRoute,
  route: ReservationRouteRevisionInput,
  header: Pick<ReservationRevision, "holder_name" | "adults" | "children" | "infants">,
): boolean {
  return (
    base.origin_id !== route.origin_id ||
    base.destination_id !== route.destination_id ||
    base.scheduled_at !== route.scheduled_at ||
    base.mode !== route.mode ||
    base.flight !== route.flight ||
    base.effective.lead_name !== (route.lead_name ?? header.holder_name) ||
    base.effective.adults !== (route.adults ?? header.adults) ||
    base.effective.children !== (route.children ?? header.children) ||
    base.effective.infants !== (route.infants ?? header.infants)
  );
}

export function formatRouteTraveler(value: string, own: boolean): string {
  return own ? es.reservations.routes.ownValue(value) : value;
}

export function reservationToFormValues(reservation: Reservation): ReservationFormValues {
  return {
    excursion: excursionToDraft(reservation.type === "excursion" ? reservation : undefined),
    routes:
      reservation.type === "transfer"
        ? reservation.routes.map((route) => {
            const extracted = extractSantoDomingoDateTime(route.scheduled_at);
            const flightDeparture = route.flight_departure_at
              ? extractSantoDomingoDateTime(route.flight_departure_at)
              : null;
            return {
              routeId: route.id,
              consultRates: false,
              rateSelection: null,
              pendingSignature: "",
              origin_id: route.origin_id,
              destination_id: route.destination_id,
              date: extracted?.date ?? route.business_date,
              time: extracted?.time ?? "12:00",
              flight: route.flight ?? "",
              flightDepartureDate: flightDeparture?.date ?? "",
              flightDepartureTime: flightDeparture?.time ?? "",
              mode: route.mode,
              leadOverride: route.lead_name != null,
              leadName: route.lead_name ?? "",
              passengerOverride:
                route.adults != null || route.children != null || route.infants != null,
              adults: route.adults == null ? "" : String(route.adults),
              children: route.children == null ? "" : String(route.children),
              infants: route.infants == null ? "" : String(route.infants),
            };
          })
        : [],
    holder_name: reservation.holder_name,
    email: reservation.email ?? "",
    phone: reservation.phone ?? "",
    language: reservation.language ?? "",
    adults: String(reservation.adults),
    children: String(reservation.children),
    infants: String(reservation.infants),
    members: [...reservation.members],
    source: reservation.source,
    agency_id: reservation.agency_id ?? "",
    contact_id: reservation.contact_id ?? "",
    agency_reference: reservation.agency_reference ?? "",
    representative_user_id:
      reservation.representative_user_id !== null ? String(reservation.representative_user_id) : "",
    public_notes: reservation.public_notes ?? "",
    internal_notes: reservation.internal_notes ?? "",
  };
}
