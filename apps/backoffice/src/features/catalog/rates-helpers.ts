import type {
  TransferChargeUnit,
  TransferCurrency,
  TransferMode,
  TransferRate,
  TransferRateChange,
} from "../../api/rates-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import {
  exclusiveEndToInclusiveLastDay,
  formatCalendarDate,
  isValidCalendarDate,
} from "./catalog-format";

const INTEGER_AND_FRAC_RE = /^([0-9]+)(?:\.([0-9]+))?$/;
const POSITIVE_INT_RE = /^[1-9][0-9]{0,9}$/;
const SERVER_AMOUNT_RE = /^(?:0\.(?:0[1-9]|[1-9][0-9])|[1-9][0-9]{0,9}\.[0-9]{2})$/;
const MAX_SAFE_PASSENGERS_TEXT = "2147483647";

export function normalizeRateVehicle(vehicle: string): string {
  return vehicle.trim().replace(/\s+/g, " ").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/**
 * Checks loaded rates before Step 1 of "Nueva vigencia" so a visibly overlapping
 * active rate stops execution before Step 1 closes the source rate.
 */
export function findVisibleOverlappingRate(
  sourceRate: TransferRate,
  newStartsOn: string,
  newEndsOn: string | null,
  loadedRates: readonly TransferRate[],
): TransferRate | null {
  const sourceVehicle = normalizeRateVehicle(sourceRate.vehicle);
  const sourceAgency = sourceRate.agency_id ?? null;

  for (const candidate of loadedRates) {
    if (candidate.id === sourceRate.id || !candidate.active) continue;
    if (
      candidate.origin_id !== sourceRate.origin_id ||
      candidate.zone_id !== sourceRate.zone_id ||
      candidate.mode !== sourceRate.mode ||
      candidate.currency !== sourceRate.currency ||
      (candidate.agency_id ?? null) !== sourceAgency
    ) {
      continue;
    }
    if (normalizeRateVehicle(candidate.vehicle) !== sourceVehicle) continue;

    const endsBeforeOtherStarts = newEndsOn !== null && candidate.starts_on >= newEndsOn;
    const otherEndsBeforeStart = candidate.ends_on !== null && newStartsOn >= candidate.ends_on;
    if (!endsBeforeOtherStarts && !otherEndsBeforeStart) {
      return candidate;
    }
  }

  return null;
}

/**
 * Identifies referenced entities that are explicitly known to be inactive/unavailable
 * before closing a rate in Step 1 of "Nueva vigencia".
 */
export function findNewValidityInactiveReasons(
  sourceRate: TransferRate,
  refs: {
    originActive?: boolean;
    zoneActive?: boolean;
    agencyActive?: boolean;
    agencyAvailable?: boolean;
  },
): string[] {
  const reasons: string[] = [];
  if (refs.originActive === false) {
    reasons.push(es.catalog.rates.newValidityInactiveOrigin);
  }
  if (refs.zoneActive === false) {
    reasons.push(es.catalog.rates.newValidityInactiveZone);
  }
  if (
    sourceRate.agency_id !== null &&
    (refs.agencyActive === false || refs.agencyAvailable === false)
  ) {
    reasons.push(es.catalog.rates.newValidityInactiveAgency);
  }
  return reasons;
}

/**
 * Validates and normalizes decimal currency strings without ever converting to a
 * JS float (`Number`, `parseFloat`, `Intl`). Accepts `"45"` -> `"45.00"` and
 * `"45.5"` -> `"45.50"`, while rejecting commas and thousands separators.
 */
export function normalizeDecimalAmountInput(
  raw: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: es.catalog.rates.amountRequired };
  }
  if (trimmed.includes(",")) {
    return { ok: false, error: es.catalog.rates.amountNoComma };
  }
  if (/\s/.test(trimmed)) {
    return { ok: false, error: es.catalog.rates.amountNoSpaces };
  }
  if (trimmed.startsWith("-")) {
    return { ok: false, error: es.catalog.rates.amountPositive };
  }

  const normalizedLeading = trimmed.startsWith("+") ? trimmed.slice(1) : trimmed;
  const dotParts = normalizedLeading.split(".");
  if (dotParts.length > 2) {
    return { ok: false, error: es.catalog.rates.amountInvalidFormat };
  }

  const match = INTEGER_AND_FRAC_RE.exec(normalizedLeading);
  if (!match) {
    return { ok: false, error: es.catalog.rates.amountInvalidFormat };
  }

  const rawInt = match[1];
  const rawFrac = match[2] ?? "";
  if (rawFrac.length > 2) {
    return { ok: false, error: es.catalog.rates.amountTooManyDecimals };
  }

  const intPart = rawInt.replace(/^0+(?=[0-9])/, "");
  const fracPart = rawFrac.padEnd(2, "0");

  if (intPart === "0" && fracPart === "00") {
    return { ok: false, error: es.catalog.rates.amountPositive };
  }
  if (intPart.length > 10) {
    return { ok: false, error: es.catalog.rates.amountTooLarge };
  }

  const canonical = `${intPart}.${fracPart}`;
  if (!SERVER_AMOUNT_RE.test(canonical)) {
    return { ok: false, error: es.catalog.rates.amountInvalidFormat };
  }
  return { ok: true, value: canonical };
}

/** Last day is inclusive in the forms; the API stores the exclusive end. */
export function validateRateValidity(values: { starts_on: string; last_valid_on: string }): {
  starts_on?: string;
  last_valid_on?: string;
} {
  const errors: { starts_on?: string; last_valid_on?: string } = {};
  const start = values.starts_on.trim();
  const lastDay = values.last_valid_on.trim();
  if (!isValidCalendarDate(start)) errors.starts_on = es.catalog.rates.startsOnRequired;
  if (lastDay && (!isValidCalendarDate(lastDay) || (start && lastDay < start))) {
    errors.last_valid_on = es.catalog.rates.lastValidBeforeStart;
  }
  return errors;
}

export type AgeAmountKind = "undeclared" | "free" | "amount";

/** What the user chose for each age: the text only counts when the kind is `amount`. */
export type AgeAmountsDraft = {
  child_kind: AgeAmountKind;
  child_amount: string;
  infant_kind: AgeAmountKind;
  infant_amount: string;
};

export type AgeAmounts = { child_amount: string | null; infant_amount: string | null };

const FREE_AMOUNT = "0.00";

export function ageAmountsDraft(rate?: Partial<AgeAmounts> | null): AgeAmountsDraft {
  const kind = (amount: string | null | undefined): AgeAmountKind =>
    amount == null ? "undeclared" : amount === FREE_AMOUNT ? "free" : "amount";
  const text = (amount: string | null | undefined) =>
    kind(amount) === "amount" ? (amount ?? "") : "";
  return {
    child_kind: kind(rate?.child_amount),
    child_amount: text(rate?.child_amount),
    infant_kind: kind(rate?.infant_amount),
    infant_amount: text(rate?.infant_amount),
  };
}

export function readAgeAmounts(draft: AgeAmountsDraft): {
  amounts: AgeAmounts;
  errors: { child_amount?: string; infant_amount?: string };
} {
  const amounts: AgeAmounts = { child_amount: null, infant_amount: null };
  const errors: { child_amount?: string; infant_amount?: string } = {};
  for (const age of ["child", "infant"] as const) {
    const kind = draft[`${age}_kind`];
    const field = `${age}_amount` as const;
    if (kind === "free") {
      amounts[field] = FREE_AMOUNT;
    } else if (kind === "amount") {
      const text = draft[field].trim();
      const parsed = normalizeDecimalAmountInput(text);
      if (parsed.ok) {
        amounts[field] = parsed.value;
      } else {
        errors[field] = /^0+(?:\.0*)?$/.test(text) ? es.catalog.rates.age.zeroAmount : parsed.error;
      }
    }
  }
  return { amounts, errors };
}

export function formatAgeAmount(amount: string | null | undefined, currency: string): string {
  if (amount == null) return es.catalog.rates.age.kinds.undeclared;
  return amount === FREE_AMOUNT ? es.catalog.rates.age.kinds.free : `${amount} ${currency}`;
}

/** Text of a draft that may still hold an invalid amount, for the conflict comparison. */
export function formatAgeAmountDraft(
  draft: AgeAmountsDraft,
  age: "child" | "infant",
  currency: string,
): string {
  const kind = draft[`${age}_kind`];
  if (kind !== "amount") return es.catalog.rates.age.kinds[kind];
  const text = draft[`${age}_amount`].trim();
  const parsed = normalizeDecimalAmountInput(text);
  return `${parsed.ok ? parsed.value : text} ${currency}`;
}

function formatTransferAgeAmount(rate: TransferRate, age: "child" | "infant"): string {
  return rate.charge_unit === "person"
    ? formatAgeAmount(rate[`${age}_amount`], rate.currency)
    : es.catalog.rates.age.notApplicable;
}

/**
 * Validates positive integer text (`1..2147483647`) strictly via digits.
 */
export function parsePositivePassengerCount(
  raw: string,
): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!POSITIVE_INT_RE.test(trimmed)) {
    return { ok: false, error: es.catalog.rates.maxPassengersInvalid };
  }
  if (
    trimmed.length > MAX_SAFE_PASSENGERS_TEXT.length ||
    (trimmed.length === MAX_SAFE_PASSENGERS_TEXT.length && trimmed > MAX_SAFE_PASSENGERS_TEXT)
  ) {
    return { ok: false, error: es.catalog.rates.maxPassengersInvalid };
  }
  return { ok: true, value: Number.parseInt(trimmed, 10) };
}

export function formatTransferModeLabel(mode: TransferMode): string {
  return es.catalog.rates.modes[mode];
}

export function formatChargeUnitLong(unit: TransferChargeUnit): string {
  return unit === "service"
    ? es.catalog.rates.units.serviceLong
    : es.catalog.rates.units.personLong;
}

export function formatChargeUnitShort(unit: TransferChargeUnit): string {
  return unit === "service"
    ? es.catalog.rates.units.serviceShort
    : es.catalog.rates.units.personShort;
}

export function formatTransferAmountDisplay(
  rate: Pick<TransferRate, "amount" | "currency" | "charge_unit">,
): string {
  return `${rate.amount} ${rate.currency} ${formatChargeUnitLong(rate.charge_unit)}`;
}

export function formatTransferValidityWindow(startsOn: string, endsOn: string | null): string {
  const startLabel = formatCalendarDate(startsOn);
  const inclusiveLastDay = exclusiveEndToInclusiveLastDay(endsOn);
  if (inclusiveLastDay === null) {
    return es.catalog.rates.validityFromOnly(startLabel);
  }
  return es.catalog.rates.validityFromUntil(startLabel, formatCalendarDate(inclusiveLastDay));
}

export function formatRateBooleanValue(value: boolean): string {
  return value ? es.catalog.rates.statusActive : es.catalog.rates.statusInactive;
}

export type TransferRateNameResolvers = {
  resolveOriginName: (originId: string) => string;
  resolveZoneName: (zoneId: string) => string;
  resolveAgencyName: (agencyId: string | null) => string;
};

export function formatTransferRateChangeSummary(
  entry: TransferRateChange,
  resolvers: TransferRateNameResolvers,
): readonly string[] {
  const { before, after } = entry;
  const fields = es.catalog.rates.fields;

  if (before === null) {
    return [
      es.catalog.history.createdEntry,
      es.catalog.history.fieldInitial(
        fields.origin_id,
        resolvers.resolveOriginName(after.origin_id),
      ),
      es.catalog.history.fieldInitial(fields.zone_id, resolvers.resolveZoneName(after.zone_id)),
      es.catalog.history.fieldInitial(fields.mode, formatTransferModeLabel(after.mode)),
      es.catalog.history.fieldInitial(fields.vehicle, after.vehicle),
      es.catalog.history.fieldInitial(fields.max_passengers, String(after.max_passengers)),
      es.catalog.history.fieldInitial(fields.amount, formatTransferAmountDisplay(after)),
      ...(after.charge_unit === "person"
        ? [
            es.catalog.history.fieldInitial(
              es.catalog.rates.age.childKind,
              formatTransferAgeAmount(after, "child"),
            ),
            es.catalog.history.fieldInitial(
              es.catalog.rates.age.infantKind,
              formatTransferAgeAmount(after, "infant"),
            ),
          ]
        : []),
      es.catalog.history.fieldInitial(
        fields.validity,
        formatTransferValidityWindow(after.starts_on, after.ends_on),
      ),
      es.catalog.history.fieldInitial(
        fields.agency_id,
        after.agency_id
          ? resolvers.resolveAgencyName(after.agency_id)
          : es.catalog.rates.generalAgency,
      ),
      es.catalog.history.fieldInitial(fields.active, formatRateBooleanValue(after.active)),
      es.catalog.history.fieldInitial(
        es.catalog.rates.fields.applies_both_directions,
        es.catalog.rates.directionLabel(after.applies_both_directions),
      ),
    ];
  }

  const lines: string[] = [];
  if (before.origin_id !== after.origin_id) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.origin_id,
        resolvers.resolveOriginName(before.origin_id),
        resolvers.resolveOriginName(after.origin_id),
      ),
    );
  }
  if (before.zone_id !== after.zone_id) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.zone_id,
        resolvers.resolveZoneName(before.zone_id),
        resolvers.resolveZoneName(after.zone_id),
      ),
    );
  }
  if (before.mode !== after.mode) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.mode,
        formatTransferModeLabel(before.mode),
        formatTransferModeLabel(after.mode),
      ),
    );
  }
  if (before.vehicle !== after.vehicle) {
    lines.push(es.catalog.history.fieldChange(fields.vehicle, before.vehicle, after.vehicle));
  }
  if (before.max_passengers !== after.max_passengers) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.max_passengers,
        String(before.max_passengers),
        String(after.max_passengers),
      ),
    );
  }
  if (
    before.amount !== after.amount ||
    before.currency !== after.currency ||
    before.charge_unit !== after.charge_unit
  ) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.amount,
        formatTransferAmountDisplay(before),
        formatTransferAmountDisplay(after),
      ),
    );
  }
  for (const age of ["child", "infant"] as const) {
    const previous = formatTransferAgeAmount(before, age);
    const next = formatTransferAgeAmount(after, age);
    if (previous !== next) {
      lines.push(
        es.catalog.history.fieldChange(es.catalog.rates.age[`${age}Kind`], previous, next),
      );
    }
  }
  if (before.starts_on !== after.starts_on || before.ends_on !== after.ends_on) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.validity,
        formatTransferValidityWindow(before.starts_on, before.ends_on),
        formatTransferValidityWindow(after.starts_on, after.ends_on),
      ),
    );
  }
  if (before.agency_id !== after.agency_id) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.agency_id,
        before.agency_id
          ? resolvers.resolveAgencyName(before.agency_id)
          : es.catalog.rates.generalAgency,
        after.agency_id
          ? resolvers.resolveAgencyName(after.agency_id)
          : es.catalog.rates.generalAgency,
      ),
    );
  }
  if (before.applies_both_directions !== after.applies_both_directions) {
    lines.push(
      es.catalog.history.fieldChange(
        es.catalog.rates.fields.applies_both_directions,
        es.catalog.rates.directionLabel(before.applies_both_directions),
        es.catalog.rates.directionLabel(after.applies_both_directions),
      ),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(
        fields.active,
        formatRateBooleanValue(before.active),
        formatRateBooleanValue(after.active),
      ),
    );
  }

  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

export type TransferRateFormDraftSnapshot = AgeAmountsDraft & {
  origin_id: string;
  zone_id: string;
  mode: TransferMode;
  vehicle: string;
  max_passengers: string;
  charge_unit: TransferChargeUnit;
  currency: TransferCurrency;
  amount: string;
  starts_on: string;
  last_valid_on: string;
  agency_id: string;
  active: boolean;
  applies_both_directions?: boolean;
};

export function buildTransferRateConflictComparison(
  draft: TransferRateFormDraftSnapshot,
  serverRecord: TransferRate,
  resolvers: TransferRateNameResolvers,
): readonly ConflictFieldComparison[] {
  const fields = es.catalog.rates.fields;
  const serverLastDay = exclusiveEndToInclusiveLastDay(serverRecord.ends_on);
  const draftLastDay = draft.last_valid_on.trim();

  const normalizedDraftAmount = normalizeDecimalAmountInput(draft.amount);
  const draftAmountText = normalizedDraftAmount.ok
    ? `${normalizedDraftAmount.value} ${draft.currency} ${formatChargeUnitLong(draft.charge_unit)}`
    : `${draft.amount.trim()} ${draft.currency} ${formatChargeUnitLong(draft.charge_unit)}`;

  return [
    {
      label: fields.origin_id,
      serverValue: resolvers.resolveOriginName(serverRecord.origin_id),
      draftValue: draft.origin_id
        ? resolvers.resolveOriginName(draft.origin_id)
        : es.catalog.rates.originPickerEmptyOption,
    },
    {
      label: fields.zone_id,
      serverValue: resolvers.resolveZoneName(serverRecord.zone_id),
      draftValue: draft.zone_id
        ? resolvers.resolveZoneName(draft.zone_id)
        : es.catalog.places.zonePickerEmptyOption,
    },
    {
      label: fields.mode,
      serverValue: formatTransferModeLabel(serverRecord.mode),
      draftValue: formatTransferModeLabel(draft.mode),
    },
    {
      label: fields.vehicle,
      serverValue: serverRecord.vehicle,
      draftValue: draft.vehicle.trim(),
    },
    {
      label: fields.max_passengers,
      serverValue: String(serverRecord.max_passengers),
      draftValue: draft.max_passengers.trim(),
    },
    {
      label: fields.amount,
      serverValue: formatTransferAmountDisplay(serverRecord),
      draftValue: draftAmountText,
    },
    ...(serverRecord.charge_unit === "person" || draft.charge_unit === "person"
      ? (["child", "infant"] as const).map((age) => ({
          label: es.catalog.rates.age[`${age}Kind`],
          serverValue: formatTransferAgeAmount(serverRecord, age),
          draftValue:
            draft.charge_unit === "person"
              ? formatAgeAmountDraft(draft, age, draft.currency)
              : es.catalog.rates.age.notApplicable,
        }))
      : []),
    {
      label: fields.starts_on,
      serverValue: formatCalendarDate(serverRecord.starts_on),
      draftValue: isValidCalendarDate(draft.starts_on)
        ? formatCalendarDate(draft.starts_on)
        : draft.starts_on,
    },
    {
      label: fields.last_valid_on,
      serverValue: serverLastDay ? formatCalendarDate(serverLastDay) : es.catalog.rates.noEndDate,
      draftValue:
        draftLastDay === ""
          ? es.catalog.rates.noEndDate
          : isValidCalendarDate(draftLastDay)
            ? formatCalendarDate(draftLastDay)
            : draftLastDay,
    },
    {
      label: fields.agency_id,
      serverValue: serverRecord.agency_id
        ? resolvers.resolveAgencyName(serverRecord.agency_id)
        : es.catalog.rates.generalAgency,
      draftValue: draft.agency_id
        ? resolvers.resolveAgencyName(draft.agency_id)
        : es.catalog.rates.generalAgency,
    },
    {
      label: fields.applies_both_directions,
      serverValue: es.catalog.rates.directionLabel(serverRecord.applies_both_directions),
      draftValue: es.catalog.rates.directionLabel(draft.applies_both_directions ?? false),
    },
    {
      label: fields.active,
      serverValue: formatRateBooleanValue(serverRecord.active),
      draftValue: formatRateBooleanValue(draft.active),
    },
  ];
}
