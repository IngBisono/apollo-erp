import type {
  SupplierRate,
  SupplierRateChange,
  SupplierRateCurrency,
  SupplierRateKind,
  SupplierRateTerms,
  SupplierRateUnit,
} from "../../api/supplier-rates-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import {
  exclusiveEndToInclusiveLastDay,
  inclusiveLastDayToExclusiveEnd,
  isValidCalendarDate,
  todayInSantoDomingo,
} from "../catalog/catalog-format";
import {
  formatRateBooleanValue,
  formatTransferValidityWindow,
  normalizeDecimalAmountInput,
  parsePositivePassengerCount,
  validateRateValidity,
} from "../catalog/rates-helpers";

const copy = es.catalog.supplierRates;
const saleCopy = es.catalog.rates;
const excursionCopy = es.catalog.excursionRates;

export const SUPPLIER_RATE_CURRENCIES = [
  "USD",
  "DOP",
] as const satisfies readonly SupplierRateCurrency[];
export const TRANSFER_UNITS = ["service", "person"] as const satisfies readonly SupplierRateUnit[];
export const EXCURSION_UNITS = [
  "person",
  "group",
  "unit",
] as const satisfies readonly SupplierRateUnit[];
export const AGES = ["child", "infant"] as const;

/** Every field of both kinds as text; only those of the kind and its unit reach the terms. */
export type SupplierRateDraft = {
  supplier_id: string;
  origin_id: string;
  zone_id: string;
  mode: "private" | "shared";
  vehicle: string;
  applies_both_directions: boolean;
  excursion_id: string;
  shift_id: string;
  unit_name: string;
  unit_capacity: string;
  charge_unit: SupplierRateUnit;
  currency: SupplierRateCurrency;
  amount: string;
  /** Empty is "not agreed", never zero. */
  child_amount: string;
  infant_amount: string;
  max_passengers: string;
  starts_on: string;
  last_valid_on: string;
  active: boolean;
};

export function supplierRateDraft(
  kind: SupplierRateKind,
  rate: SupplierRate | null,
  preset: Partial<SupplierRateDraft> = {},
): SupplierRateDraft {
  const blank: SupplierRateDraft = {
    supplier_id: "",
    origin_id: "",
    zone_id: "",
    mode: "private",
    vehicle: "",
    applies_both_directions: false,
    excursion_id: "",
    shift_id: "",
    unit_name: "",
    unit_capacity: "",
    charge_unit: kind === "transfer" ? "service" : "person",
    currency: "USD",
    amount: "",
    child_amount: "",
    infant_amount: "",
    max_passengers: "",
    starts_on: todayInSantoDomingo(),
    last_valid_on: "",
    active: true,
  };
  if (!rate) return { ...blank, ...preset };
  const shared = {
    ...blank,
    supplier_id: rate.supplier_id,
    charge_unit: rate.charge_unit,
    currency: rate.currency,
    amount: rate.amount,
    child_amount: rate.child_amount ?? "",
    infant_amount: rate.infant_amount ?? "",
    max_passengers: rate.max_passengers === null ? "" : String(rate.max_passengers),
    starts_on: rate.starts_on,
    last_valid_on: exclusiveEndToInclusiveLastDay(rate.ends_on) ?? "",
    active: rate.active,
  };
  return rate.kind === "transfer"
    ? {
        ...shared,
        origin_id: rate.origin_id,
        zone_id: rate.zone_id,
        mode: rate.mode,
        vehicle: rate.vehicle,
        applies_both_directions: rate.applies_both_directions,
      }
    : {
        ...shared,
        excursion_id: rate.excursion_id,
        shift_id: rate.shift_id ?? "",
        unit_name: rate.unit_name ?? "",
        unit_capacity: rate.unit_capacity === null ? "" : String(rate.unit_capacity),
      };
}

type AmountResult = { ok: true; value: string | null } | { ok: false; error: string };

/** Zero is a real agreement ("no cobra") only when somebody writes it; empty stays undeclared. */
export function readAgreedAgeAmount(raw: string): AmountResult {
  const text = raw.trim();
  if (text === "") return { ok: true, value: null };
  if (/^0+(?:\.0{1,2})?$/.test(text)) return { ok: true, value: "0.00" };
  return normalizeDecimalAmountInput(text);
}

export type AgeDraft = Pick<SupplierRateDraft, "child_amount" | "infant_amount">;

export function readAgeDraft(draft: AgeDraft): {
  amounts: { child_amount: string | null; infant_amount: string | null };
  errors: { child_amount?: string; infant_amount?: string };
} {
  const child = readAgreedAgeAmount(draft.child_amount);
  const infant = readAgreedAgeAmount(draft.infant_amount);
  return {
    amounts: {
      child_amount: child.ok ? child.value : null,
      infant_amount: infant.ok ? infant.value : null,
    },
    errors: {
      ...(child.ok ? {} : { child_amount: child.error }),
      ...(infant.ok ? {} : { infant_amount: infant.error }),
    },
  };
}

/** Ages whose amount is still empty, in the words the warnings use. */
export function agesWithoutAmount(draft: {
  child_amount: string | null;
  infant_amount: string | null;
}): string | null {
  const child = !draft.child_amount?.trim();
  const infant = !draft.infant_amount?.trim();
  if (child && infant) return copy.age.childrenAndInfants;
  if (child) return copy.age.children;
  return infant ? copy.age.infants : null;
}

const CAPACITY = /^[1-9][0-9]{0,2}$/;

export function buildSupplierRateTerms(
  kind: SupplierRateKind,
  draft: SupplierRateDraft,
):
  | { terms: SupplierRateTerms; errors: Record<string, never> }
  | { terms: null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!draft.supplier_id) errors.supplier_id = copy.supplierRequired;

  const amount = normalizeDecimalAmountInput(draft.amount);
  if (!amount.ok) errors.amount = amount.error;
  const age =
    draft.charge_unit === "person"
      ? readAgeDraft(draft)
      : { amounts: { child_amount: null, infant_amount: null }, errors: {} };
  Object.assign(errors, age.errors, validateRateValidity(draft));

  const shared = {
    supplier_id: draft.supplier_id,
    currency: draft.currency,
    amount: amount.ok ? amount.value : "",
    ...age.amounts,
    starts_on: draft.starts_on,
    ends_on: inclusiveLastDayToExclusiveEnd(draft.last_valid_on),
    active: draft.active,
  };

  let terms: SupplierRateTerms;
  if (kind === "transfer") {
    if (!draft.origin_id) errors.origin_id = saleCopy.originRequired;
    if (!draft.zone_id) errors.zone_id = saleCopy.zoneRequired;
    if (!draft.vehicle.trim()) errors.vehicle = saleCopy.vehicleRequired;
    const passengers = parsePositivePassengerCount(draft.max_passengers);
    if (!passengers.ok) errors.max_passengers = passengers.error;
    terms = {
      kind,
      ...shared,
      origin_id: draft.origin_id,
      zone_id: draft.zone_id,
      mode: draft.mode,
      vehicle: draft.vehicle.trim(),
      max_passengers: passengers.ok ? passengers.value : 0,
      charge_unit: draft.charge_unit === "person" ? "person" : "service",
      applies_both_directions: draft.applies_both_directions,
    };
  } else {
    const unit = draft.charge_unit === "service" ? "person" : draft.charge_unit;
    if (!draft.excursion_id) errors.excursion_id = excursionCopy.excursionRequired;
    const capacityField = unit === "group" ? "max_passengers" : "unit_capacity";
    const capacity = draft[capacityField].trim();
    if (unit !== "person" && !CAPACITY.test(capacity)) {
      errors[capacityField] = excursionCopy.capacityInvalid;
    }
    if (unit === "unit" && !draft.unit_name.trim()) {
      errors.unit_name = excursionCopy.unitNameRequired;
    }
    terms = {
      kind,
      ...shared,
      excursion_id: draft.excursion_id,
      shift_id: draft.shift_id || null,
      charge_unit: unit,
      max_passengers: unit === "group" ? Number(capacity) : null,
      unit_name: unit === "unit" ? draft.unit_name.trim() : null,
      unit_capacity: unit === "unit" ? Number(capacity) : null,
    };
  }
  return Object.keys(errors).length > 0 ? { terms: null, errors } : { terms, errors: {} };
}

export type SupplierRateNames = {
  supplier: (id: string) => string;
  origin: (id: string) => string;
  zone: (id: string) => string;
  excursion: (id: string) => string;
  /** An empty shift stands for every shift of the excursion. */
  shift: (excursionId: string, shiftId: string) => string;
};

export function formatSupplierAmount(rate: {
  amount: string;
  currency: string;
  charge_unit: SupplierRateUnit;
}): string {
  return copy.amount(rate.amount, rate.currency, copy.amountUnits[rate.charge_unit]);
}

export function formatSupplierAgeAmount(amount: string | null, currency: string): string {
  if (amount === null) return copy.age.notAgreed;
  return amount === "0.00" ? copy.age.free(currency) : `${amount} ${currency}`;
}

function capacityText(draft: SupplierRateDraft): string | null {
  if (draft.charge_unit === "group")
    return excursionCopy.groupCapacity(draft.max_passengers || "—");
  if (draft.charge_unit === "unit") {
    return excursionCopy.unitCapacity(draft.unit_name || "—", draft.unit_capacity || "—");
  }
  return null;
}

export function formatSupplierCapacity(rate: SupplierRate): string | null {
  return capacityText(supplierRateDraft(rate.kind, rate));
}

type Fact = { label: string; value: string };

/** Every visible term in one place, for the history, the overlap and the conflict comparison. */
function facts(
  kind: SupplierRateKind,
  draft: SupplierRateDraft,
  names: SupplierRateNames,
): readonly Fact[] {
  const fields = saleCopy.fields;
  const name = (id: string, resolve: (id: string) => string) => (id ? resolve(id) : "—");
  const amount = normalizeDecimalAmountInput(draft.amount);
  const age = (raw: string) => {
    if (draft.charge_unit !== "person") return saleCopy.age.notApplicable;
    const read = readAgreedAgeAmount(raw);
    return read.ok ? formatSupplierAgeAmount(read.value, draft.currency) : raw.trim();
  };
  const lastDay = draft.last_valid_on.trim();
  const datesAreValid =
    isValidCalendarDate(draft.starts_on) && (!lastDay || isValidCalendarDate(lastDay));

  return [
    { label: copy.fields.supplier_id, value: name(draft.supplier_id, names.supplier) },
    ...(kind === "transfer"
      ? [
          { label: fields.origin_id, value: name(draft.origin_id, names.origin) },
          { label: fields.zone_id, value: name(draft.zone_id, names.zone) },
          { label: fields.mode, value: saleCopy.modes[draft.mode] },
          { label: fields.vehicle, value: draft.vehicle.trim() },
          { label: fields.max_passengers, value: draft.max_passengers.trim() },
          {
            label: fields.applies_both_directions,
            value: saleCopy.directionLabel(draft.applies_both_directions),
          },
        ]
      : [
          {
            label: excursionCopy.fields.excursion_id,
            value: name(draft.excursion_id, names.excursion),
          },
          {
            label: excursionCopy.fields.shift_id,
            value: names.shift(draft.excursion_id, draft.shift_id),
          },
        ]),
    {
      label: copy.fields.charge_unit,
      value: [copy.units[draft.charge_unit], capacityText(draft)].filter(Boolean).join(" · "),
    },
    {
      label: copy.fields.amount,
      value: formatSupplierAmount({
        ...draft,
        amount: amount.ok ? amount.value : draft.amount.trim() || "—",
      }),
    },
    { label: copy.age.child, value: age(draft.child_amount) },
    { label: copy.age.infant, value: age(draft.infant_amount) },
    {
      label: fields.validity,
      value: datesAreValid
        ? formatTransferValidityWindow(draft.starts_on, inclusiveLastDayToExclusiveEnd(lastDay))
        : `${draft.starts_on || "—"} – ${lastDay || "—"}`,
    },
    { label: fields.active, value: formatRateBooleanValue(draft.active) },
  ];
}

const rateFacts = (rate: SupplierRate, names: SupplierRateNames) =>
  facts(rate.kind, supplierRateDraft(rate.kind, rate), names);

/** Short name of a rate: who charges and for what. */
export function supplierRateLabel(rate: SupplierRate, names: SupplierRateNames): string {
  const service =
    rate.kind === "transfer"
      ? `${names.origin(rate.origin_id)} → ${names.zone(rate.zone_id)} · ${rate.vehicle}`
      : `${names.excursion(rate.excursion_id)} · ${names.shift(rate.excursion_id, rate.shift_id ?? "")}`;
  return `${names.supplier(rate.supplier_id)} · ${service}`;
}

export function describeSupplierRate(rate: SupplierRate, names: SupplierRateNames): string {
  return [
    supplierRateLabel(rate, names),
    formatSupplierAmount(rate),
    formatSupplierCapacity(rate),
    formatTransferValidityWindow(rate.starts_on, rate.ends_on),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Lines that changed between two versions of the same rate. */
export function supplierRateDifferences(
  before: SupplierRate,
  after: SupplierRate,
  names: SupplierRateNames,
): readonly string[] {
  const previous = rateFacts(before, names);
  return rateFacts(after, names).flatMap((fact, index) =>
    previous[index]?.value === fact.value
      ? []
      : [es.catalog.history.fieldChange(fact.label, previous[index]?.value ?? "", fact.value)],
  );
}

export function summarizeSupplierRateChange(
  entry: SupplierRateChange,
  names: SupplierRateNames,
): readonly string[] {
  if (entry.before === null) {
    return [
      es.catalog.history.createdEntry,
      ...rateFacts(entry.after, names)
        .filter((fact) => fact.value !== saleCopy.age.notApplicable)
        .map((fact) => es.catalog.history.fieldInitial(fact.label, fact.value)),
    ];
  }
  const lines = supplierRateDifferences(entry.before, entry.after, names);
  return lines.length > 0 ? lines : [es.catalog.history.noFieldDiff];
}

/** What differs goes first: the comparison is long and only shows its first rows without scrolling. */
export function compareSupplierRateDraft(
  draft: SupplierRateDraft,
  server: SupplierRate,
  names: SupplierRateNames,
): readonly ConflictFieldComparison[] {
  const mine = facts(server.kind, draft, names);
  const rows = rateFacts(server, names).map((fact, index) => ({
    label: fact.label,
    serverValue: fact.value,
    draftValue: mine[index]?.value ?? "",
  }));
  const differs = (row: ConflictFieldComparison) => row.serverValue !== row.draftValue;
  return [...rows.filter(differs), ...rows.filter((row) => !differs(row))];
}
