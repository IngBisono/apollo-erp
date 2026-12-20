import type { TransferRateOption } from "../../api/rates-api";
import type {
  Reservation,
  ReservationChange,
  ReservationFrozenRate,
  ReservationRateChoiceCreate,
  ReservationRateChoiceRevision,
  ReservationRoute,
  ReservationSource,
  TransferReservation,
  TransferReservationCreate,
  TransferReservationRevision,
} from "../../api/reservations-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import { formatChargeUnitLong, formatTransferModeLabel } from "../catalog/rates-helpers";
import {
  composeSantoDomingoInstant,
  extractSantoDomingoDateTime,
  formatSantoDomingoDateTime,
} from "./santo-domingo-time";

const PHONE_RE = /^[0-9+(). xX#-]{1,40}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NON_EMPTY_INT_RE = /^(?:0|[1-9][0-9]{0,2})$/;
const LANGUAGE_RE = /^[a-z]{2}$/;

export type ReservationFormValues = {
  origin_id: string;
  destination_id: string;
  date: string;
  time: string;
  flight: string;
  mode: "private" | "shared";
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

export type ReservationConflictComparisonResolvers = {
  resolvePlaceName: (placeId: string) => string;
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
  route: Pick<ReservationRoute, "rate" | "total" | "total_status">,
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
  originalSchedule?: { date: string; time: string; scheduledAt: string } | null,
): {
  fieldErrors: Record<string, string>;
  adults: number;
  children: number;
  infants: number;
  scheduledAt: string | null;
  members: string[];
} {
  const fieldErrors: Record<string, string> = {};

  if (!values.origin_id.trim()) {
    fieldErrors.origin_id = es.reservations.form.validation.originRequired;
  }
  if (!values.destination_id.trim()) {
    fieldErrors.destination_id = es.reservations.form.validation.destinationRequired;
  }

  const unchangedSchedule =
    originalSchedule &&
    values.date === originalSchedule.date &&
    values.time === originalSchedule.time;
  const scheduledAt = unchangedSchedule
    ? originalSchedule.scheduledAt
    : composeSantoDomingoInstant(values.date, values.time);
  if (!scheduledAt) {
    if (!values.date.trim()) {
      fieldErrors.date = es.reservations.form.validation.dateRequired;
    } else {
      fieldErrors.time = es.reservations.form.validation.timeRequired;
    }
  }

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
    scheduledAt,
    members,
  };
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type ReservationCreateBody = DistributiveOmit<TransferReservationCreate, "operation_id">;
export type ReservationRevisionBody = DistributiveOmit<TransferReservationRevision, "operation_id">;

export function attachOperationIdToCreateBody(
  body: ReservationCreateBody,
  operationId: string,
): TransferReservationCreate {
  return {
    operation_id: operationId,
    ...body,
  } as TransferReservationCreate;
}

export function attachOperationIdToRevisionBody(
  body: ReservationRevisionBody,
  operationId: string,
): TransferReservationRevision {
  return {
    operation_id: operationId,
    ...body,
  } as TransferReservationRevision;
}

function buildCommonReservationBody(options: {
  values: ReservationFormValues;
  scheduledAt: string;
  adults: number;
  children: number;
  infants: number;
  members: string[];
  rateChoice: ReservationRateChoiceCreate | ReservationRateChoiceRevision;
}) {
  const { values, scheduledAt, adults, children, infants, members, rateChoice } = options;
  return {
    holder_name: values.holder_name.trim(),
    email: values.email.trim() || null,
    phone: values.phone.trim() || null,
    language: values.language.trim().toLowerCase() || null,
    adults,
    children,
    infants,
    members,
    public_notes: values.public_notes.trim() || null,
    internal_notes: values.internal_notes.trim() || null,
    type: "transfer" as const,
    routes: [
      {
        origin_id: values.origin_id,
        destination_id: values.destination_id,
        scheduled_at: scheduledAt,
        mode: values.mode,
        flight: values.flight.trim() || null,
        rate: rateChoice,
      },
    ],
  };
}

export function buildCreateReservationBody(options: {
  values: ReservationFormValues;
  scheduledAt: string;
  adults: number;
  children: number;
  infants: number;
  members: string[];
  rateChoice: ReservationRateChoiceCreate;
  agencyPolicy: "required" | "optional" | "unused" | null;
}): ReservationCreateBody {
  const { values, agencyPolicy } = options;
  const common = {
    expected_revision: 0 as const,
    ...buildCommonReservationBody(options),
  };

  if (values.source === "agency") {
    return {
      ...common,
      source: "agency",
      agency_id: values.agency_id,
      contact_id: values.contact_id.trim() || null,
      ...(agencyPolicy !== "unused"
        ? { agency_reference: values.agency_reference.trim() || null }
        : {}),
    } as ReservationCreateBody;
  }

  if (values.source === "representative") {
    return {
      ...common,
      source: "representative",
      representative_user_id: Number.parseInt(values.representative_user_id, 10),
    } as ReservationCreateBody;
  }

  return {
    ...common,
    source: "office",
  } as ReservationCreateBody;
}

export function buildReviseReservationBody(options: {
  expectedRevision: number;
  route: Pick<ReservationRoute, "id" | "lead_name" | "adults" | "children" | "infants">;
  values: ReservationFormValues;
  scheduledAt: string;
  adults: number;
  children: number;
  infants: number;
  members: string[];
  rateChoice: ReservationRateChoiceRevision;
  agencyPolicy: "required" | "optional" | "unused" | null;
}): ReservationRevisionBody {
  const { expectedRevision, values, agencyPolicy, route } = options;
  const body = buildCommonReservationBody(options);
  const common = {
    expected_revision: expectedRevision,
    ...body,
    type: "transfer" as const,
    routes: [
      {
        ...body.routes[0],
        id: route.id,
        lead_name: route.lead_name,
        adults: route.adults,
        children: route.children,
        infants: route.infants,
      },
    ],
  };

  if (values.source === "agency") {
    return {
      ...common,
      source: "agency",
      agency_id: values.agency_id,
      contact_id: values.contact_id.trim() || null,
      // When policy is "unused", omit agency_reference completely so server preserves or rejects unused changes per contract.
      ...(agencyPolicy !== "unused"
        ? { agency_reference: values.agency_reference.trim() || null }
        : {}),
    } as ReservationRevisionBody;
  }

  if (values.source === "representative") {
    return {
      ...common,
      source: "representative",
      representative_user_id: Number.parseInt(values.representative_user_id, 10),
    } as ReservationRevisionBody;
  }

  return {
    ...common,
    source: "office",
  } as ReservationRevisionBody;
}

export function formatReservationRateSummary(
  rate: Pick<ReservationFrozenRate, "amount" | "currency" | "charge_unit">,
): string {
  return `${rate.amount} ${rate.currency} ${formatChargeUnitLong(rate.charge_unit)}`;
}

export function haveReservationPricingInputsChanged(
  existing: TransferReservation,
  values: Pick<
    ReservationFormValues,
    | "origin_id"
    | "destination_id"
    | "date"
    | "mode"
    | "adults"
    | "children"
    | "infants"
    | "source"
    | "agency_id"
  >,
): boolean {
  const route = existing.routes[0];
  if (!route) return true;
  const draftAgencyId = values.source === "agency" ? values.agency_id || null : null;
  const adults = parsePassengerField(values.adults);
  const children = parsePassengerField(values.children);
  const infants = parsePassengerField(values.infants);
  return (
    route.origin_id !== values.origin_id ||
    route.destination_id !== values.destination_id ||
    route.business_date !== values.date ||
    route.mode !== values.mode ||
    existing.adults !== adults ||
    existing.children !== children ||
    existing.infants !== infants ||
    existing.agency_id !== draftAgencyId
  );
}

export function formatReservationChangeSummary(
  entry: ReservationChange,
  resolvers: ReservationConflictComparisonResolvers,
): readonly string[] {
  const { before, after } = entry;
  const fields = es.reservations.form.fields;
  const afterRoute = after.type === "transfer" ? after.routes[0] : undefined;

  const resolveContact = (contactId: string | null, agencyId: string | null) =>
    !contactId
      ? es.catalog.history.valueEmpty
      : (resolvers.resolveContactName?.(contactId, agencyId) ?? es.reservations.unavailableLabel);

  if (before === null) {
    const initialLines = [
      es.catalog.history.createdEntry,
      es.catalog.history.fieldInitial(fields.holder_name, after.holder_name),
      ...(after.language ? [es.catalog.history.fieldInitial(fields.language, after.language)] : []),
      es.catalog.history.fieldInitial(
        es.reservations.columns.scheduledAt,
        afterRoute ? formatSantoDomingoDateTime(afterRoute.scheduled_at) : "—",
      ),
      es.catalog.history.fieldInitial(
        es.reservations.columns.route,
        afterRoute
          ? `${resolvers.resolvePlaceName(afterRoute.origin_id)} → ${resolvers.resolvePlaceName(afterRoute.destination_id)}`
          : "—",
      ),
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
  const beforeRoute = before.type === "transfer" ? before.routes[0] : undefined;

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

  if (beforeRoute && afterRoute) {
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
          es.reservations.columns.scheduledAt,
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
  }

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
    draftRateLabel?: string;
  },
): readonly ConflictFieldComparison[] {
  const fields = es.reservations.form.fields;
  const serverRoute = serverRecord.type === "transfer" ? serverRecord.routes[0] : undefined;
  const draftInstant = composeSantoDomingoInstant(draft.date, draft.time);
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
      label: fields.origin_id,
      serverValue: serverRoute
        ? (serverRoute.origin_name ?? resolvers.resolvePlaceName(serverRoute.origin_id))
        : "—",
      draftValue: draft.origin_id ? resolvers.resolvePlaceName(draft.origin_id) : "—",
    },
    {
      label: fields.destination_id,
      serverValue: serverRoute
        ? (serverRoute.destination_name ?? resolvers.resolvePlaceName(serverRoute.destination_id))
        : "—",
      draftValue: draft.destination_id ? resolvers.resolvePlaceName(draft.destination_id) : "—",
    },
    {
      label: es.reservations.columns.scheduledAt,
      serverValue: serverRoute ? formatSantoDomingoDateTime(serverRoute.scheduled_at) : "—",
      draftValue: draftInstant
        ? formatSantoDomingoDateTime(draftInstant)
        : `${draft.date} ${draft.time}`,
    },
    {
      label: fields.flight,
      serverValue: serverRoute?.flight ?? es.catalog.history.valueEmpty,
      draftValue: draft.flight.trim() || es.catalog.history.valueEmpty,
    },
    {
      label: fields.mode,
      serverValue: serverRoute ? formatTransferModeLabel(serverRoute.mode) : "—",
      draftValue: formatTransferModeLabel(draft.mode),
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
      label: es.reservations.detail.appliedRateLabel,
      serverValue: formatReservationRateChoiceLabel(
        serverRoute?.rate_status === "authorized" ? serverRoute.rate : null,
      ),
      draftValue: options?.draftRateLabel ?? "—",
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
  ];
}

export function reservationToFormValues(reservation: TransferReservation): ReservationFormValues {
  const route = reservation.routes[0];
  const extracted = route ? extractSantoDomingoDateTime(route.scheduled_at) : null;
  return {
    origin_id: route?.origin_id ?? "",
    destination_id: route?.destination_id ?? "",
    date: extracted?.date ?? route?.business_date ?? "",
    time: extracted?.time ?? "12:00",
    flight: route?.flight ?? "",
    mode: route?.mode ?? "private",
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
