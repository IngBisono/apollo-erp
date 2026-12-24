import type {
  ExcursionChargeUnit,
  ExcursionRate,
  ExcursionRateChange,
  ExcursionRateCreate,
  ExcursionRateCurrency,
} from "../../api/excursion-rates-api";
import type { ExcursionDirectory } from "../../api/excursions-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import {
  exclusiveEndToInclusiveLastDay,
  inclusiveLastDayToExclusiveEnd,
  isValidCalendarDate,
  todayInSantoDomingo,
} from "./catalog-format";
import {
  type AgeAmountsDraft,
  ageAmountsDraft,
  formatAgeAmount,
  formatAgeAmountDraft,
  formatRateBooleanValue,
  formatTransferValidityWindow,
  normalizeDecimalAmountInput,
  readAgeAmounts,
  validateRateValidity,
} from "./rates-helpers";

const copy = es.catalog.excursionRates;

export type ExcursionRateTerms = Omit<ExcursionRateCreate, "operation_id" | "expected_revision">;

/** Exactly the terms a write accepts, whatever else the source carries. */
export function pickExcursionRateTerms(source: ExcursionRateTerms): ExcursionRateTerms {
  return {
    excursion_id: source.excursion_id,
    shift_id: source.shift_id,
    agency_id: source.agency_id,
    charge_unit: source.charge_unit,
    currency: source.currency,
    amount: source.amount,
    child_amount: source.child_amount,
    infant_amount: source.infant_amount,
    max_passengers: source.max_passengers,
    unit_name: source.unit_name,
    unit_capacity: source.unit_capacity,
    starts_on: source.starts_on,
    ends_on: source.ends_on,
    active: source.active,
  };
}

/** Fields whose meaning depends on the charge unit. */
type ExcursionUnitValues = AgeAmountsDraft & {
  amount: string;
  max_passengers: string;
  unit_name: string;
  unit_capacity: string;
};

export type ExcursionRateFormValues = ExcursionUnitValues & {
  excursion_id: string;
  shift_id: string;
  agency_id: string;
  charge_unit: ExcursionChargeUnit;
  currency: ExcursionRateCurrency;
  starts_on: string;
  last_valid_on: string;
  active: boolean;
};

/** A price means something else in another unit, so it starts empty unless that unit is the saved one. */
export function excursionUnitValues(
  rate: ExcursionRate | null,
  unit: ExcursionChargeUnit,
): ExcursionUnitValues {
  const saved = rate?.charge_unit === unit ? rate : null;
  return {
    amount: saved?.amount ?? "",
    ...ageAmountsDraft(saved),
    max_passengers: saved?.max_passengers ? String(saved.max_passengers) : "",
    unit_name: saved?.unit_name ?? "",
    unit_capacity: saved?.unit_capacity ? String(saved.unit_capacity) : "",
  };
}

export function excursionRateFormValues(rate: ExcursionRate | null): ExcursionRateFormValues {
  const charge_unit = rate?.charge_unit ?? "person";
  return {
    excursion_id: rate?.excursion_id ?? "",
    shift_id: rate?.shift_id ?? "",
    agency_id: rate?.agency_id ?? "",
    charge_unit,
    currency: rate?.currency ?? "USD",
    ...excursionUnitValues(rate, charge_unit),
    starts_on: rate?.starts_on ?? todayInSantoDomingo(),
    last_valid_on: exclusiveEndToInclusiveLastDay(rate?.ends_on ?? null) ?? "",
    active: rate?.active ?? true,
  };
}

function readCapacity(raw: string): number | null {
  const text = raw.trim();
  return /^[1-9][0-9]{0,2}$/.test(text) ? Number.parseInt(text, 10) : null;
}

/** Only the fields of the chosen charge unit reach the terms; every other one is null. */
export function buildExcursionRateTerms(
  values: ExcursionRateFormValues,
):
  | { terms: ExcursionRateTerms; errors: Record<string, never> }
  | { terms: null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!values.excursion_id) errors.excursion_id = copy.excursionRequired;

  const amount = normalizeDecimalAmountInput(values.amount);
  if (!amount.ok) errors.amount = amount.error;

  const age =
    values.charge_unit === "person"
      ? readAgeAmounts(values)
      : { amounts: { child_amount: null, infant_amount: null }, errors: {} };
  Object.assign(errors, age.errors);

  const max_passengers =
    values.charge_unit === "group" ? readCapacity(values.max_passengers) : null;
  if (values.charge_unit === "group" && max_passengers === null) {
    errors.max_passengers = copy.capacityInvalid;
  }
  const unit_name = values.charge_unit === "unit" ? values.unit_name.trim() : null;
  if (unit_name === "") errors.unit_name = copy.unitNameRequired;
  const unit_capacity = values.charge_unit === "unit" ? readCapacity(values.unit_capacity) : null;
  if (values.charge_unit === "unit" && unit_capacity === null) {
    errors.unit_capacity = copy.capacityInvalid;
  }
  Object.assign(errors, validateRateValidity(values));

  if (!amount.ok || Object.keys(errors).length > 0) return { terms: null, errors };
  return {
    errors: {},
    terms: pickExcursionRateTerms({
      excursion_id: values.excursion_id,
      shift_id: values.shift_id || null,
      agency_id: values.agency_id || null,
      charge_unit: values.charge_unit,
      currency: values.currency,
      amount: amount.value,
      ...age.amounts,
      max_passengers,
      unit_name,
      unit_capacity,
      starts_on: values.starts_on,
      ends_on: inclusiveLastDayToExclusiveEnd(values.last_valid_on),
      active: values.active,
    }),
  };
}

export type ExcursionRateNameResolvers = {
  resolveExcursionName: (excursionId: string) => string;
  /** A null shift stands for every shift of the excursion. */
  resolveShiftName: (excursionId: string, shiftId: string | null) => string;
  resolveAgencyName: (agencyId: string | null) => string;
};

export function createExcursionNameResolvers(
  directory: ExcursionDirectory | undefined,
  loading: boolean,
): Pick<ExcursionRateNameResolvers, "resolveExcursionName" | "resolveShiftName"> {
  const missing = loading
    ? es.catalog.rates.directoryLoadingLabel
    : es.catalog.rates.directoryUnavailableName;
  return {
    resolveExcursionName(excursionId) {
      const excursion = directory?.byId.get(excursionId);
      if (!excursion) return missing;
      return excursion.active ? excursion.name : copy.inactiveExcursion(excursion.name);
    },
    resolveShiftName(excursionId, shiftId) {
      if (shiftId === null) return copy.allShifts;
      const shift = directory?.byId.get(excursionId)?.shifts.find((item) => item.id === shiftId);
      return shift ? copy.shiftLabel(shift.name, shift.departure_time, shift.active) : missing;
    },
  };
}

export function formatExcursionAmount(
  rate: Pick<ExcursionRate, "amount" | "currency" | "charge_unit">,
): string {
  return `${rate.amount} ${rate.currency} ${copy.amountUnits[rate.charge_unit]}`;
}

/** Group maximum or unit name and capacity; null for person rates. */
export function formatExcursionCapacity(
  rate: Pick<ExcursionRate, "charge_unit" | "unit_name"> & {
    max_passengers: number | string | null;
    unit_capacity: number | string | null;
  },
): string | null {
  if (rate.charge_unit === "group") return copy.groupCapacity(rate.max_passengers ?? "—");
  if (rate.charge_unit === "unit") {
    return copy.unitCapacity(rate.unit_name || "—", rate.unit_capacity ?? "—");
  }
  return null;
}

type RateFact = { key: string; label: string; value: string };

type RateFactSource = Pick<
  ExcursionRate,
  "charge_unit" | "currency" | "amount" | "unit_name" | "shift_id" | "agency_id" | "active"
> & {
  excursion: string;
  max_passengers: number | string | null;
  unit_capacity: number | string | null;
  child: string;
  infant: string;
  validity: string;
};

/** Every visible term of a rate, in one place, for the history and the conflict comparison. */
function listRateFacts(
  source: RateFactSource,
  excursionId: string,
  resolvers: ExcursionRateNameResolvers,
): readonly RateFact[] {
  const fields = es.catalog.rates.fields;
  const age = es.catalog.rates.age;
  const priced = source.charge_unit === "person";
  const capacity = formatExcursionCapacity(source);
  return [
    { key: "excursion", label: copy.fields.excursion_id, value: source.excursion },
    {
      key: "shift",
      label: copy.fields.shift_id,
      value: resolvers.resolveShiftName(excursionId, source.shift_id),
    },
    {
      key: "buyer",
      label: copy.fields.buyer,
      value: resolvers.resolveAgencyName(source.agency_id),
    },
    {
      key: "unit",
      label: copy.fields.charge_unit,
      value: [copy.units[source.charge_unit], capacity].filter(Boolean).join(" · "),
    },
    { key: "amount", label: fields.amount, value: formatExcursionAmount(source) },
    { key: "child", label: age.childKind, value: priced ? source.child : age.notApplicable },
    { key: "infant", label: age.infantKind, value: priced ? source.infant : age.notApplicable },
    { key: "validity", label: fields.validity, value: source.validity },
    { key: "active", label: fields.active, value: formatRateBooleanValue(source.active) },
  ];
}

function rateFacts(rate: ExcursionRate, resolvers: ExcursionRateNameResolvers) {
  return listRateFacts(
    {
      ...rate,
      excursion: resolvers.resolveExcursionName(rate.excursion_id),
      child: formatAgeAmount(rate.child_amount, rate.currency),
      infant: formatAgeAmount(rate.infant_amount, rate.currency),
      validity: formatTransferValidityWindow(rate.starts_on, rate.ends_on),
    },
    rate.excursion_id,
    resolvers,
  );
}

function draftFacts(draft: ExcursionRateFormValues, resolvers: ExcursionRateNameResolvers) {
  const amount = normalizeDecimalAmountInput(draft.amount);
  const lastDay = draft.last_valid_on.trim();
  const datesAreValid =
    isValidCalendarDate(draft.starts_on) && (!lastDay || isValidCalendarDate(lastDay));
  return listRateFacts(
    {
      ...draft,
      shift_id: draft.shift_id || null,
      agency_id: draft.agency_id || null,
      amount: amount.ok ? amount.value : draft.amount.trim(),
      max_passengers: draft.max_passengers.trim() || null,
      unit_name: draft.unit_name.trim(),
      unit_capacity: draft.unit_capacity.trim() || null,
      excursion: draft.excursion_id
        ? resolvers.resolveExcursionName(draft.excursion_id)
        : copy.excursionEmptyOption,
      child: formatAgeAmountDraft(draft, "child", draft.currency),
      infant: formatAgeAmountDraft(draft, "infant", draft.currency),
      validity: datesAreValid
        ? formatTransferValidityWindow(draft.starts_on, inclusiveLastDayToExclusiveEnd(lastDay))
        : `${draft.starts_on || "—"} – ${lastDay || "—"}`,
    },
    draft.excursion_id,
    resolvers,
  );
}

export function formatExcursionRateChangeSummary(
  entry: ExcursionRateChange,
  resolvers: ExcursionRateNameResolvers,
): readonly string[] {
  const after = rateFacts(entry.after, resolvers);
  if (entry.before === null) {
    return [
      es.catalog.history.createdEntry,
      ...after
        .filter((fact) => fact.value !== es.catalog.rates.age.notApplicable)
        .map((fact) => es.catalog.history.fieldInitial(fact.label, fact.value)),
    ];
  }
  const before = new Map(rateFacts(entry.before, resolvers).map((fact) => [fact.key, fact.value]));
  const lines = after
    .filter((fact) => before.get(fact.key) !== fact.value)
    .map((fact) =>
      es.catalog.history.fieldChange(fact.label, before.get(fact.key) ?? "", fact.value),
    );
  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

export function buildExcursionRateConflictComparison(
  draft: ExcursionRateFormValues,
  serverRecord: ExcursionRate,
  resolvers: ExcursionRateNameResolvers,
): readonly ConflictFieldComparison[] {
  const mine = draftFacts(draft, resolvers);
  return rateFacts(serverRecord, resolvers).map((fact, index) => ({
    label: fact.label,
    serverValue: fact.value,
    draftValue: mine[index]?.value ?? "",
  }));
}
