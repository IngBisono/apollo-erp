const SANTO_DOMINGO_TIMEZONE = "America/Santo_Domingo";

const dateInputFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: SANTO_DOMINGO_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const SPANISH_MONTHS_SHORT = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;

export function todayInSantoDomingo(now = new Date()): string {
  return dateInputFormatter.format(now);
}

export function isValidCalendarDate(isoDate: string): boolean {
  const match = /^(?!0000)([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
}

/**
 * Single calendar-date arithmetic point (no browser local-timezone offset).
 */
export function addCalendarDays(isoDate: string, deltaDays: number): string {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utc = Date.UTC(year, month - 1, day + deltaDays);
  const target = new Date(utc);
  const y = String(target.getUTCFullYear()).padStart(4, "0");
  const m = String(target.getUTCMonth() + 1).padStart(2, "0");
  const d = String(target.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats a calendar `YYYY-MM-DD` date directly without timezone conversion so
 * business dates never shift by a day in browsers outside UTC-4.
 */
export function formatCalendarDate(isoDate: string): string {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(isoDate);
  if (!match) return isoDate;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const month = SPANISH_MONTHS_SHORT[monthIndex];
  if (!month || day < 1 || day > 31) return isoDate;
  return `${day} ${month} ${year}`;
}

export function previousCalendarDay(isoDate: string): string {
  return addCalendarDays(isoDate, -1);
}

/**
 * Converts an API exclusive `ends_on` date into the inclusive last valid day
 * shown and edited in rate screens. Returns `null` when open-ended.
 */
export function exclusiveEndToInclusiveLastDay(endsOn: string | null): string | null {
  if (endsOn === null) return null;
  return addCalendarDays(endsOn, -1);
}

/**
 * Converts an inclusive last valid day from rate screens into the exclusive
 * `ends_on` date expected by the transfer rates API. Blank becomes `null`.
 */
export function inclusiveLastDayToExclusiveEnd(lastDay: string): string | null {
  const trimmed = lastDay.trim();
  if (!trimmed) return null;
  return addCalendarDays(trimmed, 1);
}
