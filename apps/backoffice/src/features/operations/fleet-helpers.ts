import type {
  OperationDriver,
  OperationDriverChange,
  OperationDriverCreate,
  OperationDriverOption,
  OperationDriverRevision,
  OperationResourceReason,
  OperationUnavailability,
  OperationUnavailabilityInput,
  OperationVehicle,
  OperationVehicleChange,
  OperationVehicleCreate,
  OperationVehicleOption,
  OperationVehicleRevision,
} from "../../api/operations-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import {
  formatCalendarDate,
  isValidCalendarDate,
  todayInSantoDomingo,
} from "../catalog/catalog-format";
import {
  composeSantoDomingoInstant,
  extractSantoDomingoDateTime,
  formatSantoDomingoDateTime,
} from "../reservations/santo-domingo-time";
import { formatOperationLanguage } from "./operations-helpers";

export const FLEET_MAX_UNAVAILABILITY_PERIODS = 100;
export const FLEET_MAX_REASON_LENGTH = 160;
export const DRIVER_MAX_LANGUAGES = 10;

const DRIVER_LANGUAGE_CODE_RE = /^[a-z]{2}$/;
const DRIVER_PHONE_RE = /^[0-9+(). xX#-]{1,40}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: Matches server-side single-line validation rejecting ASCII control characters.
const SINGLE_LINE_CTRL_RE = /[\u0000-\u001f\u007f-\u009f]/;
const NONBLANK_RE = /[^\s\p{Z}\p{M}]/u;

export type DriverLanguageOption = {
  readonly code: string;
  readonly label: string;
};

export const DRIVER_BASE_LANGUAGES: readonly DriverLanguageOption[] = [
  { code: "es", label: "Español" },
  { code: "en", label: "Inglés" },
  { code: "fr", label: "Francés" },
  { code: "de", label: "Alemán" },
  { code: "it", label: "Italiano" },
  { code: "pt", label: "Portugués" },
  { code: "ru", label: "Ruso" },
  { code: "ht", label: "Criollo haitiano" },
];

const BASE_LANGUAGE_LABEL_MAP = new Map<string, string>(
  DRIVER_BASE_LANGUAGES.map((item) => [item.code, item.label]),
);

function capitalizeSpanishWord(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Formats a two-letter language code in Spanish, using the curated label first
 * and `Intl.DisplayNames(["es"])` as fallback so unknown server codes stay readable.
 */
export function formatDriverLanguageLabel(code: string): string {
  const normalized = code.trim().toLowerCase();
  const baseLabel = BASE_LANGUAGE_LABEL_MAP.get(normalized);
  if (baseLabel) {
    return baseLabel;
  }
  const resolved = formatOperationLanguage(normalized);
  if (resolved === normalized) {
    return `${normalized.toUpperCase()}`;
  }
  return capitalizeSpanishWord(resolved);
}

/**
 * Preserves any two-letter language codes returned by the server that are not
 * part of the predefined list so editing never silently drops them.
 */
export function resolveDriverLanguageOptions(
  selectedCodes: readonly string[],
): readonly DriverLanguageOption[] {
  const options: DriverLanguageOption[] = [...DRIVER_BASE_LANGUAGES];
  const seen = new Set(options.map((item) => item.code));
  for (const raw of selectedCodes) {
    const code = raw.trim().toLowerCase();
    if (DRIVER_LANGUAGE_CODE_RE.test(code) && !seen.has(code)) {
      seen.add(code);
      options.push({
        code,
        label: formatDriverLanguageLabel(code),
      });
    }
  }
  return options;
}

export function formatDriverLanguagesList(codes: readonly string[]): string {
  if (codes.length === 0) {
    return es.operations.drivers.fields.languagesSelectedEmpty;
  }
  return [...codes]
    .map((code) => code.trim().toLowerCase())
    .filter(Boolean)
    .map(formatDriverLanguageLabel)
    .join(", ");
}

function parseUtcCalendarDayMs(isoDate: string): number | null {
  if (!isValidCalendarDate(isoDate)) return null;
  const [y, m, d] = isoDate.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

export type DriverLicenseEvaluation = {
  readonly kind: "missing" | "expired" | "expiring_soon" | "valid";
  readonly daysRemaining: number | null;
  readonly label: string;
};

/**
 * Evaluates license expiration against the current business date in America/Santo_Domingo.
 * Missing license dates are treated as a non-blocking warning (`missing`), not an error.
 */
export function evaluateDriverLicenseStatus(
  licenseExpiresOn: string | null,
  today = todayInSantoDomingo(),
): DriverLicenseEvaluation {
  if (!licenseExpiresOn) {
    return {
      kind: "missing",
      daysRemaining: null,
      label: es.operations.drivers.license.missing,
    };
  }
  const expiryMs = parseUtcCalendarDayMs(licenseExpiresOn);
  const todayMs = parseUtcCalendarDayMs(today);
  if (expiryMs === null || todayMs === null) {
    return {
      kind: "valid",
      daysRemaining: null,
      label: licenseExpiresOn,
    };
  }
  const daysRemaining = Math.round((expiryMs - todayMs) / 86_400_000);
  const dateText = formatCalendarDate(licenseExpiresOn);
  if (daysRemaining < 0) {
    return {
      kind: "expired",
      daysRemaining,
      label: es.operations.drivers.license.expired(dateText),
    };
  }
  if (daysRemaining === 0) {
    return {
      kind: "expiring_soon",
      daysRemaining: 0,
      label: es.operations.drivers.license.expiresToday(dateText),
    };
  }
  if (daysRemaining <= 30) {
    return {
      kind: "expiring_soon",
      daysRemaining,
      label: es.operations.drivers.license.expiringSoon(daysRemaining, dateText),
    };
  }
  return {
    kind: "valid",
    daysRemaining,
    label: es.operations.drivers.license.valid(dateText),
  };
}

export type UnavailabilityPeriodDraft = {
  start_date: string;
  start_time: string;
  end_date: string;
  end_time: string;
  reason: string;
};

export function emptyUnavailabilityPeriodDraft(): UnavailabilityPeriodDraft {
  return {
    start_date: "",
    start_time: "",
    end_date: "",
    end_time: "",
    reason: "",
  };
}

export function periodToDraft(period: OperationUnavailability): UnavailabilityPeriodDraft {
  const start = extractSantoDomingoDateTime(period.starts_at);
  const end = extractSantoDomingoDateTime(period.ends_at);
  return {
    start_date: start?.date ?? "",
    start_time: start?.time ?? "",
    end_date: end?.date ?? "",
    end_time: end?.time ?? "",
    reason: period.reason,
  };
}

/** Formats only the start and end period in Santo Domingo time for fleet list cells. */
export function formatUnavailabilityPeriodRange(
  period: Pick<OperationUnavailability, "starts_at" | "ends_at">,
): string {
  return es.operations.fleet.unavailability.periodRange(
    formatSantoDomingoDateTime(period.starts_at),
    formatSantoDomingoDateTime(period.ends_at),
  );
}

export function formatUnavailabilityPeriodSummary(
  period: Pick<OperationUnavailability, "starts_at" | "ends_at" | "reason">,
): string {
  return es.operations.fleet.unavailability.summaryRange(
    formatSantoDomingoDateTime(period.starts_at),
    formatSantoDomingoDateTime(period.ends_at),
    period.reason,
  );
}

export function formatUnavailabilityList(
  periods: readonly Pick<OperationUnavailability, "starts_at" | "ends_at" | "reason">[],
): string {
  if (periods.length === 0) {
    return es.operations.fleet.unavailability.noneLabel;
  }
  return periods.map(formatUnavailabilityPeriodSummary).join("; ");
}

function isSupportedBusinessCalendarYear(date: string): boolean {
  if (!isValidCalendarDate(date)) return false;
  const year = Number(date.slice(0, 4));
  return year >= 2000 && year <= 2099;
}

function normalizeVisibleLineText(raw: string): string {
  return raw.replace(/[ \p{Z}]+/gu, " ").trim();
}

export function validateUnavailabilityDrafts(periods: readonly UnavailabilityPeriodDraft[]): {
  fieldErrors: Record<string, string>;
  normalized: OperationUnavailabilityInput[];
} {
  const fieldErrors: Record<string, string> = {};
  const v = es.operations.fleet.unavailability.validation;

  if (periods.length > FLEET_MAX_UNAVAILABILITY_PERIODS) {
    fieldErrors.unavailability = v.maxPeriods;
    return { fieldErrors, normalized: [] };
  }

  const normalized: OperationUnavailabilityInput[] = [];
  periods.forEach((period, index) => {
    const startDate = period.start_date.trim();
    const startTime = period.start_time.trim();
    const endDate = period.end_date.trim();
    const endTime = period.end_time.trim();
    const reason = normalizeVisibleLineText(period.reason);

    const startInstant = isSupportedBusinessCalendarYear(startDate)
      ? composeSantoDomingoInstant(startDate, startTime)
      : null;
    if (!startDate || !isSupportedBusinessCalendarYear(startDate)) {
      fieldErrors[`unavailability.${index}.start_date`] = v.startDateRequired;
    } else if (!startInstant) {
      fieldErrors[`unavailability.${index}.start_time`] = v.startTimeRequired;
    }

    const endInstant = isSupportedBusinessCalendarYear(endDate)
      ? composeSantoDomingoInstant(endDate, endTime)
      : null;
    if (!endDate || !isSupportedBusinessCalendarYear(endDate)) {
      fieldErrors[`unavailability.${index}.end_date`] = v.endDateRequired;
    } else if (!endInstant) {
      fieldErrors[`unavailability.${index}.end_time`] = v.endTimeRequired;
    }

    if (startInstant && endInstant) {
      if (Date.parse(endInstant) <= Date.parse(startInstant)) {
        fieldErrors[`unavailability.${index}.end_time`] = v.endMustBeAfterStart;
      }
    }

    if (!reason || !NONBLANK_RE.test(reason)) {
      fieldErrors[`unavailability.${index}.reason`] = v.reasonRequired;
    } else if (SINGLE_LINE_CTRL_RE.test(reason)) {
      fieldErrors[`unavailability.${index}.reason`] = v.reasonSingleLine;
    } else if (reason.length > FLEET_MAX_REASON_LENGTH) {
      fieldErrors[`unavailability.${index}.reason`] = v.reasonMaxLength;
    }

    if (
      startInstant &&
      endInstant &&
      Date.parse(endInstant) > Date.parse(startInstant) &&
      reason &&
      NONBLANK_RE.test(reason) &&
      !SINGLE_LINE_CTRL_RE.test(reason) &&
      reason.length <= FLEET_MAX_REASON_LENGTH
    ) {
      normalized.push({
        starts_at: startInstant,
        ends_at: endInstant,
        reason,
      });
    }
  });

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors, normalized: [] };
  }

  normalized.sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  return { fieldErrors: {}, normalized };
}

export type DriverFormValues = {
  name: string;
  phone: string;
  languages: string[];
  license_expires_on: string;
  active: boolean;
  unavailability: UnavailabilityPeriodDraft[];
};

export function validateDriverForm(values: DriverFormValues): {
  fieldErrors: Record<string, string>;
  payload: Omit<OperationDriverCreate, "operation_id" | "expected_revision"> | null;
} {
  const fieldErrors: Record<string, string> = {};
  const v = es.operations.drivers.validation;

  const cleanName = normalizeVisibleLineText(values.name);
  if (!cleanName || !NONBLANK_RE.test(cleanName) || SINGLE_LINE_CTRL_RE.test(cleanName)) {
    fieldErrors.name = v.nameRequired;
  } else if (cleanName.length > 80) {
    fieldErrors.name = v.nameMaxLength;
  }

  const cleanPhone = values.phone.trim();
  if (cleanPhone && (!DRIVER_PHONE_RE.test(cleanPhone) || !/[0-9]/.test(cleanPhone))) {
    fieldErrors.phone = v.phoneInvalid;
  }

  const cleanLanguages = [
    ...new Set(
      (values.languages ?? [])
        .map((code) => code.trim().toLowerCase())
        .filter((code) => DRIVER_LANGUAGE_CODE_RE.test(code)),
    ),
  ].sort();
  if (cleanLanguages.length > DRIVER_MAX_LANGUAGES) {
    fieldErrors.languages = v.languagesMax;
  }

  const cleanLicense = values.license_expires_on.trim();
  if (cleanLicense && !isValidCalendarDate(cleanLicense)) {
    fieldErrors.license_expires_on = v.licenseDateInvalid;
  }

  const periodCheck = validateUnavailabilityDrafts(values.unavailability ?? []);
  Object.assign(fieldErrors, periodCheck.fieldErrors);

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors, payload: null };
  }

  return {
    fieldErrors: {},
    payload: {
      name: cleanName,
      phone: cleanPhone || null,
      languages: cleanLanguages,
      license_expires_on: cleanLicense || null,
      active: values.active,
      unavailability: periodCheck.normalized,
    },
  };
}

export function buildDriverPayload(
  values: DriverFormValues,
  operationId: string,
  expectedRevision: number,
): OperationDriverCreate | OperationDriverRevision {
  const validated = validateDriverForm(values);
  if (!validated.payload) {
    throw new Error("Driver form payload requested before validation.");
  }
  if (expectedRevision === 0) {
    return {
      operation_id: operationId,
      expected_revision: 0,
      ...validated.payload,
    };
  }
  return {
    operation_id: operationId,
    expected_revision: expectedRevision,
    ...validated.payload,
  };
}

export type VehicleFormValues = {
  name: string;
  plate: string;
  vehicle_type: string;
  passenger_capacity: string;
  luggage_capacity: string;
  active: boolean;
  unavailability: UnavailabilityPeriodDraft[];
};

export function validateVehicleForm(values: VehicleFormValues): {
  fieldErrors: Record<string, string>;
  payload: Omit<OperationVehicleCreate, "operation_id" | "expected_revision"> | null;
} {
  const fieldErrors: Record<string, string> = {};
  const v = es.operations.vehicles.validation;

  const cleanName = normalizeVisibleLineText(values.name);
  if (!cleanName || !NONBLANK_RE.test(cleanName) || SINGLE_LINE_CTRL_RE.test(cleanName)) {
    fieldErrors.name = v.nameRequired;
  } else if (cleanName.length > 80) {
    fieldErrors.name = v.nameMaxLength;
  }

  const cleanPlate = normalizeVisibleLineText(values.plate);
  if (cleanPlate) {
    if (!NONBLANK_RE.test(cleanPlate) || SINGLE_LINE_CTRL_RE.test(cleanPlate)) {
      fieldErrors.plate = v.plateMaxLength;
    } else if (cleanPlate.length > 20) {
      fieldErrors.plate = v.plateMaxLength;
    }
  }

  const cleanType = normalizeVisibleLineText(values.vehicle_type);
  if (!cleanType || !NONBLANK_RE.test(cleanType) || SINGLE_LINE_CTRL_RE.test(cleanType)) {
    fieldErrors.vehicle_type = v.vehicleTypeRequired;
  } else if (cleanType.length > 80) {
    fieldErrors.vehicle_type = v.vehicleTypeMaxLength;
  }

  const paxRaw = values.passenger_capacity.trim();
  const paxNum = /^\d+$/.test(paxRaw) ? Number(paxRaw) : Number.NaN;
  if (!Number.isInteger(paxNum) || paxNum < 1 || paxNum > 999) {
    fieldErrors.passenger_capacity = v.passengerCapacityInvalid;
  }

  const luggageRaw = values.luggage_capacity.trim();
  let luggageNum: number | null = null;
  if (luggageRaw !== "") {
    const parsedLuggage = /^\d+$/.test(luggageRaw) ? Number(luggageRaw) : Number.NaN;
    if (!Number.isInteger(parsedLuggage) || parsedLuggage < 0 || parsedLuggage > 999) {
      fieldErrors.luggage_capacity = v.luggageCapacityInvalid;
    } else {
      luggageNum = parsedLuggage;
    }
  }

  const periodCheck = validateUnavailabilityDrafts(values.unavailability ?? []);
  Object.assign(fieldErrors, periodCheck.fieldErrors);

  if (Object.keys(fieldErrors).length > 0) {
    return { fieldErrors, payload: null };
  }

  return {
    fieldErrors: {},
    payload: {
      name: cleanName,
      plate: cleanPlate || null,
      vehicle_type: cleanType,
      passenger_capacity: paxNum,
      luggage_capacity: luggageNum,
      active: values.active,
      unavailability: periodCheck.normalized,
    },
  };
}

export function buildVehiclePayload(
  values: VehicleFormValues,
  operationId: string,
  expectedRevision: number,
): OperationVehicleCreate | OperationVehicleRevision {
  const validated = validateVehicleForm(values);
  if (!validated.payload) {
    throw new Error("Vehicle form payload requested before validation.");
  }
  if (expectedRevision === 0) {
    return {
      operation_id: operationId,
      expected_revision: 0,
      ...validated.payload,
    };
  }
  return {
    operation_id: operationId,
    expected_revision: expectedRevision,
    ...validated.payload,
  };
}

function draftPeriodsSummary(drafts: readonly UnavailabilityPeriodDraft[]): string {
  if (drafts.length === 0) {
    return es.operations.fleet.unavailability.noneLabel;
  }
  return drafts
    .map((item) => {
      const startIso = composeSantoDomingoInstant(item.start_date, item.start_time);
      const endIso = composeSantoDomingoInstant(item.end_date, item.end_time);
      const startLabel = startIso
        ? formatSantoDomingoDateTime(startIso)
        : `${item.start_date || "—"} ${item.start_time || "—"}`.trim();
      const endLabel = endIso
        ? formatSantoDomingoDateTime(endIso)
        : `${item.end_date || "—"} ${item.end_time || "—"}`.trim();
      return es.operations.fleet.unavailability.summaryRange(
        startLabel,
        endLabel,
        item.reason.trim() || es.operations.fleet.historyFieldEmpty,
      );
    })
    .join("; ");
}

export function buildDriverConflictComparison(
  serverRecord: OperationDriver,
  draft: DriverFormValues,
): readonly ConflictFieldComparison[] {
  const f = es.operations.drivers.fields;
  const empty = es.operations.fleet.historyFieldEmpty;
  return [
    {
      label: f.name,
      serverValue: serverRecord.name,
      draftValue: normalizeVisibleLineText(draft.name) || empty,
    },
    {
      label: f.phone,
      serverValue: serverRecord.phone ?? empty,
      draftValue: draft.phone.trim() || empty,
    },
    {
      label: f.languages,
      serverValue: formatDriverLanguagesList(serverRecord.languages),
      draftValue: formatDriverLanguagesList(draft.languages ?? []),
    },
    {
      label: f.licenseExpiresOn,
      serverValue: serverRecord.license_expires_on
        ? formatCalendarDate(serverRecord.license_expires_on)
        : empty,
      draftValue: draft.license_expires_on.trim()
        ? formatCalendarDate(draft.license_expires_on.trim())
        : empty,
    },
    {
      label: f.active,
      serverValue: serverRecord.active
        ? es.operations.fleet.statusActive
        : es.operations.fleet.statusInactive,
      draftValue: draft.active
        ? es.operations.fleet.statusActive
        : es.operations.fleet.statusInactive,
    },
    {
      label: f.unavailability,
      serverValue: formatUnavailabilityList(serverRecord.unavailability),
      draftValue: draftPeriodsSummary(draft.unavailability ?? []),
    },
  ];
}

export function buildVehicleConflictComparison(
  serverRecord: OperationVehicle,
  draft: VehicleFormValues,
): readonly ConflictFieldComparison[] {
  const f = es.operations.vehicles.fields;
  const empty = es.operations.fleet.historyFieldEmpty;
  return [
    {
      label: f.name,
      serverValue: serverRecord.name,
      draftValue: normalizeVisibleLineText(draft.name) || empty,
    },
    {
      label: f.plate,
      serverValue: serverRecord.plate ?? empty,
      draftValue: normalizeVisibleLineText(draft.plate) || empty,
    },
    {
      label: f.vehicleType,
      serverValue: serverRecord.vehicle_type,
      draftValue: normalizeVisibleLineText(draft.vehicle_type) || empty,
    },
    {
      label: f.passengerCapacity,
      serverValue: String(serverRecord.passenger_capacity),
      draftValue: draft.passenger_capacity.trim() || empty,
    },
    {
      label: f.luggageCapacity,
      serverValue:
        serverRecord.luggage_capacity !== null ? String(serverRecord.luggage_capacity) : empty,
      draftValue: draft.luggage_capacity.trim() || empty,
    },
    {
      label: f.active,
      serverValue: serverRecord.active
        ? es.operations.fleet.statusActive
        : es.operations.fleet.statusInactive,
      draftValue: draft.active
        ? es.operations.fleet.statusActive
        : es.operations.fleet.statusInactive,
    },
    {
      label: f.unavailability,
      serverValue: formatUnavailabilityList(serverRecord.unavailability),
      draftValue: draftPeriodsSummary(draft.unavailability ?? []),
    },
  ];
}

function appendUnavailabilityDiffLines(
  lines: string[],
  before: readonly OperationUnavailability[],
  after: readonly OperationUnavailability[],
): void {
  const beforeSummaries = before.map(formatUnavailabilityPeriodSummary);
  const afterSummaries = after.map(formatUnavailabilityPeriodSummary);
  const beforeSet = new Set(beforeSummaries);
  const afterSet = new Set(afterSummaries);
  for (const summary of afterSummaries) {
    if (!beforeSet.has(summary)) {
      lines.push(es.operations.fleet.historyPeriodAdded(summary));
    }
  }
  for (const summary of beforeSummaries) {
    if (!afterSet.has(summary)) {
      lines.push(es.operations.fleet.historyPeriodRemoved(summary));
    }
  }
}

export function formatDriverChangeSummary(entry: OperationDriverChange): readonly string[] {
  const before = entry.before;
  const after = entry.after;
  const f = es.operations.drivers.fields;
  const empty = es.operations.fleet.historyFieldEmpty;
  const statusText = (active: boolean) =>
    active ? es.operations.fleet.statusActive : es.operations.fleet.statusInactive;
  const licenseText = (date: string | null) => (date ? formatCalendarDate(date) : empty);

  if (before === null) {
    const lines = [
      es.operations.fleet.historyInitialEntry,
      es.catalog.history.fieldInitial(f.name, after.name),
      es.catalog.history.fieldInitial(f.phone, after.phone ?? empty),
      es.catalog.history.fieldInitial(f.languages, formatDriverLanguagesList(after.languages)),
      es.catalog.history.fieldInitial(f.licenseExpiresOn, licenseText(after.license_expires_on)),
      es.catalog.history.fieldInitial(f.active, statusText(after.active)),
    ];
    if (after.unavailability.length > 0) {
      lines.push(
        es.catalog.history.fieldInitial(
          f.unavailability,
          formatUnavailabilityList(after.unavailability),
        ),
      );
    }
    return lines;
  }

  const lines: string[] = [];
  if (before.name !== after.name) {
    lines.push(es.catalog.history.fieldChange(f.name, before.name, after.name));
  }
  if (before.phone !== after.phone) {
    lines.push(
      es.catalog.history.fieldChange(f.phone, before.phone ?? empty, after.phone ?? empty),
    );
  }
  if (
    before.languages.length !== after.languages.length ||
    before.languages.some((code, idx) => code !== after.languages[idx])
  ) {
    lines.push(
      es.catalog.history.fieldChange(
        f.languages,
        formatDriverLanguagesList(before.languages),
        formatDriverLanguagesList(after.languages),
      ),
    );
  }
  if (before.license_expires_on !== after.license_expires_on) {
    lines.push(
      es.catalog.history.fieldChange(
        f.licenseExpiresOn,
        licenseText(before.license_expires_on),
        licenseText(after.license_expires_on),
      ),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(f.active, statusText(before.active), statusText(after.active)),
    );
  }
  appendUnavailabilityDiffLines(lines, before.unavailability, after.unavailability);

  return lines.length > 0 ? lines : [es.operations.fleet.historyUpdatedEntry];
}

export function formatVehicleChangeSummary(entry: OperationVehicleChange): readonly string[] {
  const before = entry.before;
  const after = entry.after;
  const f = es.operations.vehicles.fields;
  const empty = es.operations.fleet.historyFieldEmpty;
  const statusText = (active: boolean) =>
    active ? es.operations.fleet.statusActive : es.operations.fleet.statusInactive;
  const luggageText = (cap: number | null) =>
    cap !== null ? es.operations.vehicles.capacityLuggage(cap) : empty;

  if (before === null) {
    const lines = [
      es.operations.fleet.historyInitialEntry,
      es.catalog.history.fieldInitial(f.name, after.name),
      es.catalog.history.fieldInitial(f.plate, after.plate ?? empty),
      es.catalog.history.fieldInitial(f.vehicleType, after.vehicle_type),
      es.catalog.history.fieldInitial(
        f.passengerCapacity,
        es.operations.vehicles.capacityPax(after.passenger_capacity),
      ),
      es.catalog.history.fieldInitial(f.luggageCapacity, luggageText(after.luggage_capacity)),
      es.catalog.history.fieldInitial(f.active, statusText(after.active)),
    ];
    if (after.unavailability.length > 0) {
      lines.push(
        es.catalog.history.fieldInitial(
          f.unavailability,
          formatUnavailabilityList(after.unavailability),
        ),
      );
    }
    return lines;
  }

  const lines: string[] = [];
  if (before.name !== after.name) {
    lines.push(es.catalog.history.fieldChange(f.name, before.name, after.name));
  }
  if (before.plate !== after.plate) {
    lines.push(
      es.catalog.history.fieldChange(f.plate, before.plate ?? empty, after.plate ?? empty),
    );
  }
  if (before.vehicle_type !== after.vehicle_type) {
    lines.push(
      es.catalog.history.fieldChange(f.vehicleType, before.vehicle_type, after.vehicle_type),
    );
  }
  if (before.passenger_capacity !== after.passenger_capacity) {
    lines.push(
      es.catalog.history.fieldChange(
        f.passengerCapacity,
        es.operations.vehicles.capacityPax(before.passenger_capacity),
        es.operations.vehicles.capacityPax(after.passenger_capacity),
      ),
    );
  }
  if (before.luggage_capacity !== after.luggage_capacity) {
    lines.push(
      es.catalog.history.fieldChange(
        f.luggageCapacity,
        luggageText(before.luggage_capacity),
        luggageText(after.luggage_capacity),
      ),
    );
  }
  if (before.active !== after.active) {
    lines.push(
      es.catalog.history.fieldChange(f.active, statusText(before.active), statusText(after.active)),
    );
  }
  appendUnavailabilityDiffLines(lines, before.unavailability, after.unavailability);

  return lines.length > 0 ? lines : [es.operations.fleet.historyUpdatedEntry];
}

const ELIGIBILITY_CONFLICT_CODES: ReadonlySet<string> = new Set([
  "resource_inactive",
  "resource_unavailable",
  "license_expired",
  "capacity_exceeded",
  "resource_overlap",
]);

export function isEligibilityConflictCode(code: string): boolean {
  return ELIGIBILITY_CONFLICT_CODES.has(code);
}

export function normalizeResourceSearchText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("es")
    .trim();
}

export function formatResourceReason(
  reason: OperationResourceReason,
  overlapMinutes?: number,
  vehicleCapacity?: number,
  servicePassengers?: number,
): string {
  const r = es.operations.assignment.reasons;
  switch (reason) {
    case "resource_inactive":
      return r.resource_inactive;
    case "resource_unavailable":
      return r.resource_unavailable;
    case "license_expired":
      return r.license_expired;
    case "capacity_exceeded":
      return vehicleCapacity !== undefined && servicePassengers !== undefined
        ? r.capacity_exceeded(vehicleCapacity, servicePassengers)
        : r.capacity_exceeded_generic;
    case "resource_overlap":
      return overlapMinutes !== undefined
        ? r.resource_overlap(overlapMinutes)
        : r.resource_overlap_generic;
  }
}

export function formatResourceReasonsList(
  reasons: readonly OperationResourceReason[],
  overlapMinutes?: number,
  vehicleCapacity?: number,
  servicePassengers?: number,
): string {
  return reasons
    .map((reason) =>
      formatResourceReason(reason, overlapMinutes, vehicleCapacity, servicePassengers),
    )
    .join(" · ");
}

export function formatDriverWarningsList(
  warnings: readonly OperationDriverOption["warnings"][number][],
): string {
  return warnings.map((warning) => es.operations.assignment.warnings[warning]).join(" · ");
}

/**
 * Orders selectable options first (`eligible`, then `reason_required`) and blocked options last.
 */
export function partitionResourceOptions<
  TOption extends Pick<OperationDriverOption | OperationVehicleOption, "eligibility">,
>(options: readonly TOption[]): readonly TOption[] {
  const eligible: TOption[] = [];
  const reasonRequired: TOption[] = [];
  const blocked: TOption[] = [];
  for (const option of options) {
    if (option.eligibility === "eligible") {
      eligible.push(option);
    } else if (option.eligibility === "reason_required") {
      reasonRequired.push(option);
    } else {
      blocked.push(option);
    }
  }
  return [...eligible, ...reasonRequired, ...blocked];
}
