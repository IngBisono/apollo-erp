import type {
  Excursion,
  ExcursionChange,
  ExcursionPickup,
  ExcursionPickupChange,
  ExcursionShift,
} from "../../api/excursions-api";
import type { ConflictFieldComparison } from "../../components/RevisionConflictBanner";
import { es } from "../../i18n/es";
import {
  formatCalendarDate,
  inclusiveLastDayToExclusiveEnd,
  previousCalendarDay,
} from "./catalog-format";

export const EXCURSION_MIN_DATE = "2000-01-01";
export const EXCURSION_MAX_DATE = "2099-12-31";
export const EXCURSION_MAX_SEASON_END_INCLUSIVE = "2099-12-30";
export const MAX_EXCURSION_SEASONS = 50;
export const MAX_EXCURSION_CLOSED_DATES = 366;
export const MAX_EXCURSION_SHIFTS = 20;

const RD_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HH_MM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const ISO_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export type IsoWeekday = (typeof ISO_WEEKDAYS)[number];

export function isValidRdDate(raw: string): boolean {
  const value = raw.trim();
  const match = RD_DATE_RE.exec(value);
  if (!match) return false;
  if (value < EXCURSION_MIN_DATE || value > EXCURSION_MAX_DATE) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;

  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

export function isValidTimeHhMm(raw: string): boolean {
  return HH_MM_RE.test(raw.trim());
}

export function splitDurationMinutes(total: number | null): { hours: string; minutes: string } {
  if (total === null || !Number.isInteger(total) || total <= 0) {
    return { hours: "", minutes: "" };
  }
  return {
    hours: String(Math.floor(total / 60)),
    minutes: String(total % 60),
  };
}

export function parseDurationInputs(
  hoursRaw: string,
  minutesRaw: string,
): { value: number | null; error?: string } {
  const hTrim = hoursRaw.trim();
  const mTrim = minutesRaw.trim();
  if (!hTrim && !mTrim) {
    return { value: null };
  }
  if ((hTrim && !/^\d+$/.test(hTrim)) || (mTrim && !/^\d+$/.test(mTrim))) {
    return { value: null, error: es.catalog.excursions.form.validation.durationPartial };
  }
  const hours = hTrim ? Number(hTrim) : 0;
  const minutes = mTrim ? Number(mTrim) : 0;
  const total = hours * 60 + minutes;
  if (!Number.isSafeInteger(total) || total < 1 || total > 10080) {
    return { value: null, error: es.catalog.excursions.form.validation.durationRange };
  }
  return { value: total };
}

export function formatDurationSummary(minutes: number | null): string {
  if (minutes === null || !Number.isInteger(minutes) || minutes <= 0) {
    return es.catalog.excursions.durationEmpty;
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h > 0 && m > 0) return `${h} h ${m} min`;
  if (h > 0) return `${h} h`;
  return `${m} min`;
}

export function formatWeekdaysCompact(weekdays: readonly number[]): string {
  const valid = Array.from(
    new Set(weekdays.filter((day): day is IsoWeekday => day >= 1 && day <= 7)),
  ).sort((a, b) => a - b);
  if (valid.length === 0) return "—";

  const labels = es.catalog.excursions.weekdaysShort;
  const chunks: string[] = [];
  let start = valid[0];
  let prev = valid[0];

  for (let idx = 1; idx < valid.length; idx += 1) {
    const current = valid[idx];
    if (current === prev + 1) {
      prev = current;
      continue;
    }
    if (prev - start >= 2) {
      chunks.push(`${labels[start]}–${labels[prev]}`);
    } else if (prev > start) {
      chunks.push(`${labels[start]}, ${labels[prev]}`);
    } else {
      chunks.push(labels[start]);
    }
    start = current;
    prev = current;
  }

  if (prev - start >= 2) {
    chunks.push(`${labels[start]}–${labels[prev]}`);
  } else if (prev > start) {
    chunks.push(`${labels[start]}, ${labels[prev]}`);
  } else {
    chunks.push(labels[start]);
  }

  return chunks.join(", ");
}

export function formatActiveShiftsSummary(shifts: readonly ExcursionShift[]): string {
  const active = shifts.filter((shift) => shift.active);
  if (active.length === 0) {
    return es.catalog.excursions.noActiveShifts;
  }
  return active.map((shift) => `${shift.departure_time} · ${shift.name}`).join(", ");
}

export function formatRestrictionsSummary(excursion: {
  readonly children_allowed: boolean;
  readonly infants_allowed: boolean;
  readonly min_passengers: number | null;
  readonly max_passengers: number | null;
}): string {
  const parts: string[] = [];
  const r = es.catalog.excursions.restrictions;
  if (!excursion.children_allowed) {
    parts.push(r.noChildren);
  }
  if (!excursion.infants_allowed) {
    parts.push(r.noInfants);
  }
  if (excursion.min_passengers !== null && excursion.max_passengers !== null) {
    parts.push(r.minMaxPax(excursion.min_passengers, excursion.max_passengers));
  } else if (excursion.min_passengers !== null) {
    parts.push(r.minPax(excursion.min_passengers));
  } else if (excursion.max_passengers !== null) {
    parts.push(r.maxPax(excursion.max_passengers));
  }
  return parts.length > 0 ? parts.join(" · ") : r.none;
}

export function hasExcursionSupplierVisibility(
  record: { readonly suppliers?: unknown; readonly supplier_ids?: unknown } | null | undefined,
): boolean {
  return Boolean(record && ("suppliers" in record || "supplier_ids" in record));
}

export function hasPickupSupplierVisibility(
  pickup: { readonly supplier_id?: unknown; readonly supplier_name?: unknown } | null | undefined,
): boolean {
  return Boolean(pickup && ("supplier_id" in pickup || "supplier_name" in pickup));
}

export function formatSuppliersSummary(excursion: Excursion): string {
  const refs = excursion.suppliers ?? [];
  if (refs.length === 0) {
    return es.catalog.excursions.noSuppliers;
  }
  return refs.map((item) => item.name).join(", ");
}

export function formatExcursionSeasonRange(
  startsOn: string,
  exclusiveEndsOn: string | null,
): string {
  const start = startsOn.trim();
  if (!start) return "—";
  const formattedStart = formatCalendarDate(start);
  if (!exclusiveEndsOn) {
    return `desde ${formattedStart}`;
  }
  const lastDay = previousCalendarDay(exclusiveEndsOn);
  const formattedEnd = formatCalendarDate(lastDay);
  if (start.slice(0, 4) === lastDay.slice(0, 4)) {
    const startWithoutYear = formattedStart.replace(/\s+\d{4}$/, "");
    return `${startWithoutYear} – ${formattedEnd}`;
  }
  return `${formattedStart} – ${formattedEnd}`;
}

export function detectOverlappingSeasons(
  seasons: ReadonlyArray<{ readonly starts_on: string; readonly ends_on: string }>,
): boolean {
  const normalized: Array<{ start: string; end: string }> = [];
  for (const row of seasons) {
    const start = row.starts_on.trim();
    const endRaw = row.ends_on.trim();
    if (!isValidRdDate(start)) continue;
    if (endRaw && (!isValidRdDate(endRaw) || start > endRaw)) continue;
    normalized.push({ start, end: endRaw || "9999-12-31" });
  }
  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      if (normalized[i].start <= normalized[j].end && normalized[j].start <= normalized[i].end) {
        return true;
      }
    }
  }
  return false;
}

export type PickupPriorityKey = "shiftSupplier" | "supplier" | "shift" | "general";

export function resolvePickupPriority(
  shiftId: string | null | undefined,
  supplierId: string | null | undefined,
): { key: PickupPriorityKey; label: string; hint: string } {
  const hasShift = Boolean(shiftId?.trim());
  const hasSupplier = Boolean(supplierId?.trim());
  const p = es.catalog.excursions.pickups;

  if (hasShift && hasSupplier) {
    return {
      key: "shiftSupplier",
      label: p.priorities.shiftSupplier,
      hint: p.priorityHints.shiftSupplier,
    };
  }
  if (!hasShift && hasSupplier) {
    return {
      key: "supplier",
      label: p.priorities.supplier,
      hint: p.priorityHints.supplier,
    };
  }
  if (hasShift && !hasSupplier) {
    return {
      key: "shift",
      label: p.priorities.shift,
      hint: p.priorityHints.shift,
    };
  }
  return {
    key: "general",
    label: p.priorities.general,
    hint: p.priorityHints.general,
  };
}

export function formatUnavailabilityReason(reason: string): string {
  const reasons = es.catalog.excursions.checker.reasons;
  switch (reason) {
    case "inactive":
      return reasons.inactive;
    case "weekday":
      return reasons.weekday;
    case "out_of_season":
      return reasons.out_of_season;
    case "closed_date":
      return reasons.closed_date;
    case "children_not_allowed":
      return reasons.children_not_allowed;
    case "infants_not_allowed":
      return reasons.infants_not_allowed;
    case "below_minimum":
      return reasons.below_minimum;
    case "above_maximum":
      return reasons.above_maximum;
    case "no_active_shift":
      return reasons.no_active_shift;
    default:
      return reasons.unknown(reason);
  }
}

export function buildExcursionConflictComparison(
  local: {
    name: string;
    active: boolean;
    description: string;
    durationMinutes: number | null;
    transport_included: boolean;
    children_allowed: boolean;
    infants_allowed: boolean;
    min_passengers: string;
    max_passengers: string;
    weekdays: readonly number[];
    seasons: ReadonlyArray<{ starts_on: string; ends_on: string }>;
    closed_dates: readonly string[];
    shifts: ReadonlyArray<{ name: string; departure_time: string; active: boolean }>;
    supplier_ids: readonly string[];
  },
  server: Excursion,
  resolveSupplierNames: (ids: readonly string[]) => string,
): readonly ConflictFieldComparison[] {
  const c = es.catalog.excursions.comparison;
  const formatPassengers = (min: number | null, max: number | null) =>
    min === null && max === null ? "—" : `${min ?? "—"} / ${max ?? "—"}`;
  const parseNullableInt = (raw: string): number | null => {
    const trimmed = raw.trim();
    return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
  };
  const localSeasonsSummary =
    local.seasons.length === 0
      ? es.catalog.excursions.seasonsOpen
      : local.seasons
          .map((item) => {
            const start = item.starts_on.trim();
            const inclusiveEnd = item.ends_on.trim();
            if (!start) return "—";
            return formatExcursionSeasonRange(
              start,
              inclusiveEnd ? inclusiveLastDayToExclusiveEnd(inclusiveEnd) : null,
            );
          })
          .join("; ");
  const serverSeasonsSummary =
    server.seasons.length === 0
      ? es.catalog.excursions.seasonsOpen
      : server.seasons
          .map((item) => formatExcursionSeasonRange(item.starts_on, item.ends_on))
          .join("; ");
  const formatShiftList = (
    list: ReadonlyArray<{ name: string; departure_time: string; active: boolean }>,
  ) =>
    list.map((s) => `${s.departure_time} · ${s.name}${s.active ? "" : " (inactivo)"}`).join(", ") ||
    "—";

  const rows: ConflictFieldComparison[] = [
    {
      label: c.name,
      draftValue: local.name.trim() || "—",
      serverValue: server.name,
    },
    {
      label: c.active,
      draftValue: local.active
        ? es.catalog.excursions.statusActive
        : es.catalog.excursions.statusInactive,
      serverValue: server.active
        ? es.catalog.excursions.statusActive
        : es.catalog.excursions.statusInactive,
    },
    {
      label: c.duration,
      draftValue: formatDurationSummary(local.durationMinutes),
      serverValue: formatDurationSummary(server.duration_minutes),
    },
    {
      label: c.transportIncluded,
      draftValue: local.transport_included
        ? es.catalog.excursions.yesLabel
        : es.catalog.excursions.noLabel,
      serverValue: server.transport_included
        ? es.catalog.excursions.yesLabel
        : es.catalog.excursions.noLabel,
    },
    {
      label: c.childrenAllowed,
      draftValue: local.children_allowed
        ? es.catalog.excursions.yesLabel
        : es.catalog.excursions.noLabel,
      serverValue: server.children_allowed
        ? es.catalog.excursions.yesLabel
        : es.catalog.excursions.noLabel,
    },
    {
      label: c.infantsAllowed,
      draftValue: local.infants_allowed
        ? es.catalog.excursions.yesLabel
        : es.catalog.excursions.noLabel,
      serverValue: server.infants_allowed
        ? es.catalog.excursions.yesLabel
        : es.catalog.excursions.noLabel,
    },
    {
      label: c.passengers,
      draftValue: formatPassengers(
        parseNullableInt(local.min_passengers),
        parseNullableInt(local.max_passengers),
      ),
      serverValue: formatPassengers(server.min_passengers, server.max_passengers),
    },
    {
      label: c.weekdays,
      draftValue: formatWeekdaysCompact(local.weekdays),
      serverValue: formatWeekdaysCompact(server.weekdays),
    },
    {
      label: c.seasons,
      draftValue: localSeasonsSummary,
      serverValue: serverSeasonsSummary,
    },
    {
      label: c.closedDates,
      draftValue:
        local.closed_dates.length > 0
          ? local.closed_dates.map((d) => formatCalendarDate(d)).join(", ")
          : es.catalog.excursions.closedDatesNone,
      serverValue:
        server.closed_dates.length > 0
          ? server.closed_dates.map((d) => formatCalendarDate(d)).join(", ")
          : es.catalog.excursions.closedDatesNone,
    },
    {
      label: c.shifts,
      draftValue: formatShiftList(local.shifts),
      serverValue: formatShiftList(server.shifts),
    },
    {
      label: c.description,
      draftValue: local.description.trim() || "—",
      serverValue: server.description || "—",
    },
  ];

  if (hasExcursionSupplierVisibility(server)) {
    rows.push({
      label: c.suppliers,
      draftValue: resolveSupplierNames(local.supplier_ids) || es.catalog.excursions.noSuppliers,
      serverValue: formatSuppliersSummary(server),
    });
  }

  return rows;
}

export function buildPickupConflictComparison(
  local: {
    place_id: string;
    shift_id: string;
    supplier_id: string;
    pickup_time: string;
    location: string;
    instructions: string;
    active: boolean;
  },
  server: ExcursionPickup,
  resolvers: {
    resolvePlaceName: (placeId: string) => string;
    resolveShiftLabel: (shiftId: string | null | undefined) => string;
    resolveSupplierName: (supplierId: string | null | undefined) => string;
  },
): readonly ConflictFieldComparison[] {
  const c = es.catalog.excursions.pickups.comparison;
  const rows: ConflictFieldComparison[] = [
    {
      label: c.place,
      draftValue: local.place_id ? resolvers.resolvePlaceName(local.place_id) : "—",
      serverValue: server.place_name || resolvers.resolvePlaceName(server.place_id),
    },
    {
      label: c.shift,
      draftValue: resolvers.resolveShiftLabel(local.shift_id || null),
      serverValue: server.shift_name
        ? server.shift_departure_time
          ? `${server.shift_departure_time} · ${server.shift_name}`
          : server.shift_name
        : resolvers.resolveShiftLabel(server.shift_id),
    },
  ];

  if (hasPickupSupplierVisibility(server)) {
    rows.push({
      label: c.supplier,
      draftValue: resolvers.resolveSupplierName(local.supplier_id || null),
      serverValue: server.supplier_name || resolvers.resolveSupplierName(server.supplier_id),
    });
  }

  rows.push(
    {
      label: c.pickupTime,
      draftValue: local.pickup_time.trim() || "—",
      serverValue: server.pickup_time,
    },
    {
      label: c.location,
      draftValue: local.location.trim() || "—",
      serverValue: server.location,
    },
    {
      label: c.instructions,
      draftValue: local.instructions.trim() || "—",
      serverValue: server.instructions || "—",
    },
    {
      label: c.active,
      draftValue: local.active
        ? es.catalog.excursions.pickups.statusActive
        : es.catalog.excursions.pickups.statusInactive,
      serverValue: server.active
        ? es.catalog.excursions.pickups.statusActive
        : es.catalog.excursions.pickups.statusInactive,
    },
  );

  return rows;
}

export function formatExcursionChangeSummary(entry: ExcursionChange): readonly string[] {
  const h = es.catalog.excursions.history;
  if (!entry.before) {
    return [h.created];
  }
  const before = entry.before;
  const after = entry.after;
  const changed: string[] = [];

  const scalarKeys = [
    "name",
    "description",
    "active",
    "duration_minutes",
    "transport_included",
    "children_allowed",
    "infants_allowed",
    "min_passengers",
    "max_passengers",
  ] as const;
  for (const key of scalarKeys) {
    if (before[key] !== after[key]) {
      changed.push(h.fieldNames[key] ?? key);
    }
  }
  const arrayKeys = ["weekdays", "seasons", "closed_dates", "shifts", "supplier_ids"] as const;
  for (const key of arrayKeys) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(after[key] ?? null)) {
      changed.push(h.fieldNames[key] ?? key);
    }
  }
  const items = [h.updated(changed)];
  if (JSON.stringify(before.seasons ?? null) !== JSON.stringify(after.seasons ?? null)) {
    const formatted =
      after.seasons.length === 0
        ? es.catalog.excursions.seasonsOpen
        : after.seasons
            .map((season) => formatExcursionSeasonRange(season.starts_on, season.ends_on))
            .join(", ");
    items.push(`${es.catalog.excursions.detail.seasonsLabel}: ${formatted}`);
  }
  if (JSON.stringify(before.closed_dates ?? null) !== JSON.stringify(after.closed_dates ?? null)) {
    const formatted =
      after.closed_dates.length === 0
        ? es.catalog.excursions.closedDatesNone
        : after.closed_dates.map((date) => formatCalendarDate(date)).join(", ");
    items.push(`${es.catalog.excursions.detail.closedDatesLabel}: ${formatted}`);
  }
  return items;
}

export function formatExcursionPickupChangeSummary(
  entry: ExcursionPickupChange,
): readonly string[] {
  const h = es.catalog.excursions.history;
  if (!entry.before) {
    return [h.pickupCreated];
  }
  const before = entry.before;
  const after = entry.after;
  const changed: string[] = [];
  const keys = [
    "place_id",
    "shift_id",
    "supplier_id",
    "pickup_time",
    "location",
    "instructions",
    "active",
  ] as const;
  for (const key of keys) {
    if (before[key] !== after[key]) {
      changed.push(h.fieldNames[key] ?? key);
    }
  }
  return [h.pickupUpdated(changed)];
}
