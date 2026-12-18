import type { CatalogAssignment } from "../../api/catalog-api";
import {
  formatCalendarDate,
  isValidCalendarDate,
  todayInSantoDomingo,
} from "../catalog/catalog-format";

export const SANTO_DOMINGO_TIMEZONE = "America/Santo_Domingo";
export const SANTO_DOMINGO_OFFSET = "-04:00";

const TIME_HH_MM_RE = /^([01][0-9]|2[0-3]):([0-5][0-9])$/;

const rdDateTimePartsFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: SANTO_DOMINGO_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const rdReadableDateFormatter = new Intl.DateTimeFormat("es-DO", {
  timeZone: SANTO_DOMINGO_TIMEZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});

const rdReadableTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: SANTO_DOMINGO_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export { todayInSantoDomingo };

/**
 * Returns milliseconds remaining from `nowMs` until the next midnight in America/Santo_Domingo (-04:00),
 * with a tiny 50ms cushion so timers never fire 1ms before midnight rolls over.
 */
export function msUntilNextSantoDomingoMidnight(businessDate: string, nowMs = Date.now()): number {
  if (!isValidCalendarDate(businessDate)) {
    return 60_000;
  }
  const nextMidnightMs = Date.parse(`${businessDate}T23:59:59${SANTO_DOMINGO_OFFSET}`) + 1000;
  return Math.max(50, nextMidnightMs - nowMs + 50);
}

export function isValidBusinessTime(time: string): boolean {
  return TIME_HH_MM_RE.test(time.trim());
}

/**
 * Single business-timezone converter: builds an RFC 3339 instant in America/Santo_Domingo (-04:00)
 * strictly from calendar date + 24h time strings without touching the browser's local timezone.
 */
export function composeSantoDomingoInstant(date: string, time: string): string | null {
  const cleanDate = date.trim();
  const cleanTime = time.trim();
  if (!isValidCalendarDate(cleanDate) || !isValidBusinessTime(cleanTime)) {
    return null;
  }
  return `${cleanDate}T${cleanTime}:00${SANTO_DOMINGO_OFFSET}`;
}

/**
 * Extracts calendar date (YYYY-MM-DD) and 24h time (HH:mm) in America/Santo_Domingo
 * from any RFC 3339 instant, independent of the browser's local timezone.
 */
export function extractSantoDomingoDateTime(
  isoInstant: string,
): { date: string; time: string } | null {
  const parsed = Date.parse(isoInstant);
  if (Number.isNaN(parsed)) {
    return null;
  }
  const parts = rdDateTimePartsFormatter.formatToParts(new Date(parsed));
  const map = new Map<string, string>();
  for (const part of parts) {
    map.set(part.type, part.value);
  }
  const year = map.get("year");
  const month = map.get("month");
  const day = map.get("day");
  const hour = map.get("hour");
  const minute = map.get("minute");
  if (!year || !month || !day || !hour || !minute) {
    return null;
  }
  const normalizedHour = hour === "24" ? "00" : hour;
  return {
    date: `${year}-${month}-${day}`,
    time: `${normalizedHour}:${minute}`,
  };
}

/**
 * Formats an instant strictly in America/Santo_Domingo regardless of the viewer's browser timezone.
 */
export function formatSantoDomingoDateTime(isoInstant: string): string {
  const extracted = extractSantoDomingoDateTime(isoInstant);
  if (!extracted) {
    return isoInstant;
  }
  const parsed = Date.parse(isoInstant);
  const dateText = Number.isNaN(parsed)
    ? formatCalendarDate(extracted.date)
    : rdReadableDateFormatter.format(new Date(parsed));
  const timeText = Number.isNaN(parsed)
    ? extracted.time
    : rdReadableTimeFormatter.format(new Date(parsed));
  return `${dateText} · ${timeText}`;
}

/**
 * Resolves the operative zone assigned to a lodging on a given business date (`[starts_on, ends_on)`).
 */
export function resolvePlaceZoneOnDate(
  zoneAssignments: readonly CatalogAssignment[],
  businessDate: string,
): string | null {
  if (!isValidCalendarDate(businessDate)) {
    return null;
  }
  for (const assignment of zoneAssignments) {
    if (
      assignment.starts_on <= businessDate &&
      (assignment.ends_on === null || businessDate < assignment.ends_on)
    ) {
      return assignment.zone_id;
    }
  }
  return null;
}
