import { Bus, CirclePause, TreePalm } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { ReservationCalendarDay } from "../../api/reservations-api";
import { es } from "../../i18n/es";
import {
  addCalendarDays,
  addCalendarMonths,
  calendarMonthWeeks,
  calendarWeekday,
  formatLongCalendarDate,
  isValidCalendarMonth,
} from "../../lib/calendar-date";

const copy = es.reservations.calendar;

const COUNTERS = [
  { key: "transfers", Icon: Bus },
  { key: "excursions", Icon: TreePalm },
  { key: "suspended", Icon: CirclePause },
] as const;

export function ReservationMonthLegend() {
  return (
    <ul className="calendar-legend" aria-label={copy.legend}>
      {COUNTERS.map(({ key, Icon }) => (
        <li key={key}>
          <Icon aria-hidden="true" />
          {copy.legendNames[key]}
        </li>
      ))}
    </ul>
  );
}

function keyboardTarget(event: KeyboardEvent, date: string): string | null {
  switch (event.key) {
    case "ArrowLeft":
      return addCalendarDays(date, -1);
    case "ArrowRight":
      return addCalendarDays(date, 1);
    case "ArrowUp":
      return addCalendarDays(date, -7);
    case "ArrowDown":
      return addCalendarDays(date, 7);
    case "Home":
      return addCalendarDays(date, -calendarWeekday(date));
    case "End":
      return addCalendarDays(date, 6 - calendarWeekday(date));
    case "PageUp":
      return addCalendarMonths(date, event.shiftKey ? -12 : -1);
    case "PageDown":
      return addCalendarMonths(date, event.shiftKey ? 12 : 1);
    default:
      return null;
  }
}

/** Month grid following the WAI-ARIA date grid pattern, with a single tab stop. */
export function ReservationMonthGrid({
  month,
  today,
  selectedDay,
  days,
  busy,
  labelledBy,
  onMonthChange,
  onSelectDay,
}: {
  month: string;
  today: string;
  selectedDay: string;
  /** Undefined until the counts are known, so no day claims to be empty. */
  days: ReadonlyMap<string, ReservationCalendarDay> | undefined;
  busy: boolean;
  labelledBy: string;
  onMonthChange: (month: string) => void;
  onSelectDay: (day: string) => void;
}) {
  const [activeDate, setActiveDate] = useState("");
  const gridRef = useRef<HTMLTableElement>(null);
  const pendingFocus = useRef("");
  const tabStop =
    [activeDate, selectedDay, today].find((date) => date.startsWith(month)) ?? `${month}-01`;

  // The target cell may belong to a month that is only rendered once the address changes.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target.startsWith(month) || target !== tabStop) return;
    pendingFocus.current = "";
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${target}"]`)?.focus();
  }, [month, tabStop]);

  function handleKeyDown(event: KeyboardEvent, date: string) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setActiveDate(date);
      onSelectDay(date);
      return;
    }
    const target = keyboardTarget(event, date);
    if (!target) return;
    event.preventDefault();
    const targetMonth = target.slice(0, 7);
    if (target === date || !isValidCalendarMonth(targetMonth)) return;
    pendingFocus.current = target;
    setActiveDate(target);
    if (targetMonth !== month) onMonthChange(targetMonth);
  }

  return (
    <table
      ref={gridRef}
      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: A native table with the grid role is the WAI-ARIA date grid.
      role="grid"
      className="calendar-grid"
      aria-labelledby={labelledBy}
      aria-busy={busy}
    >
      <thead>
        <tr>
          {copy.weekdays.map(({ short, long }) => (
            <th key={long} scope="col" abbr={long}>
              {short}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {calendarMonthWeeks(month).map((week) => (
          <tr key={week[0]}>
            {week.map((date) => {
              const counts = days?.get(date);
              const isToday = date === today;
              const shown = COUNTERS.filter(({ key }) => counts && counts[key] > 0);
              const name = [
                formatLongCalendarDate(date),
                isToday && copy.todayMark,
                ...shown.map(({ key }) => counts && copy.counts[key](counts[key])),
                counts && shown.length === 0 && copy.noServices,
              ].filter(Boolean);
              return (
                <td
                  key={date}
                  // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: Cells of the date grid are its interactive elements.
                  role="gridcell"
                  data-date={date}
                  data-outside={date.startsWith(month) ? undefined : "true"}
                  tabIndex={date === tabStop ? 0 : -1}
                  aria-selected={date === selectedDay}
                  aria-current={isToday ? "date" : undefined}
                  aria-label={name.join(", ")}
                  onClick={() => {
                    if (!isValidCalendarMonth(date.slice(0, 7))) return;
                    setActiveDate(date);
                    onSelectDay(date);
                  }}
                  onKeyDown={(event) => handleKeyDown(event, date)}
                >
                  <span className="calendar-day-number">{Number(date.slice(8))}</span>
                  {counts &&
                    shown.map(({ key, Icon }) => (
                      <span key={key} className="calendar-count" data-kind={key}>
                        <Icon aria-hidden="true" />
                        {counts[key]}
                        <span className="calendar-count-label">
                          {copy.countNames[key](counts[key])}
                        </span>
                      </span>
                    ))}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
