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

const longDateFormatter = new Intl.DateTimeFormat("es", {
  timeZone: "UTC",
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
});

const monthFormatter = new Intl.DateTimeFormat("es", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

const toUtc = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`);

/** `miércoles, 23 de diciembre de 2026`, free of the browser time zone. */
export function formatLongCalendarDate(isoDate: string): string {
  return isValidCalendarDate(isoDate) ? longDateFormatter.format(toUtc(isoDate)) : isoDate;
}

/** `diciembre de 2026` for a `YYYY-MM` month. */
export function formatCalendarMonth(month: string): string {
  return isValidCalendarMonth(month) ? monthFormatter.format(toUtc(`${month}-01`)) : month;
}

/** Months the business calendar can show, matching the dates a reservation accepts. */
export function isValidCalendarMonth(month: string): boolean {
  return /^20[0-9]{2}-(?:0[1-9]|1[0-2])$/.test(month);
}

/** Moves a date by whole months, keeping the day or the last one of a shorter month. */
export function addCalendarMonths(isoDate: string, deltaMonths: number): string {
  if (!isValidCalendarDate(isoDate)) return isoDate;
  const [year, month, day] = isoDate.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + deltaMonths, 1)).toISOString().slice(0, 10);
  const lastDay = Number(addCalendarDays(nextMonthStart(first), -1).slice(8));
  return `${first.slice(0, 8)}${String(Math.min(day, lastDay)).padStart(2, "0")}`;
}

function nextMonthStart(firstDay: string): string {
  return `${addCalendarDays(firstDay, 31).slice(0, 8)}01`;
}

/** Days since the Monday of the same week. */
export function calendarWeekday(isoDate: string): number {
  return (toUtc(isoDate).getUTCDay() + 6) % 7;
}

/** Full Monday-first weeks covering a `YYYY-MM` month: four to six rows of dates. */
export function calendarMonthWeeks(month: string): string[][] {
  const first = `${month}-01`;
  const end = nextMonthStart(first);
  const weeks: string[][] = [];
  for (
    let monday = addCalendarDays(first, -calendarWeekday(first));
    monday < end;
    monday = addCalendarDays(monday, 7)
  ) {
    weeks.push(Array.from({ length: 7 }, (_, index) => addCalendarDays(monday, index)));
  }
  return weeks;
}
