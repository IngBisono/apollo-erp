import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { type RefObject, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { ReservationCalendarService, ReservationsApi } from "../../api/reservations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { StatePanel } from "../../components/StatePanel";
import { es } from "../../i18n/es";
import {
  addCalendarMonths,
  calendarMonthWeeks,
  formatCalendarMonth,
  formatLongCalendarDate,
  isValidCalendarMonth,
} from "../../lib/calendar-date";
import {
  createDefaultReservationsUrlSearch,
  type ReservationsCalendarUrlSearch,
  type ReservationsUrlSearch,
} from "../../lib/url-filters";
import {
  CalendarOperationalState,
  CalendarRateStatus,
  CalendarServiceSummary,
  calendarServiceKey,
} from "./ReservationCalendarService";
import { ReservationMonthGrid, ReservationMonthLegend } from "./ReservationMonthGrid";
import { ReservationQuickDetail } from "./ReservationQuickDetail";
import { emptyReservationSearch, ReservationSearchForm } from "./ReservationSearchForm";
import { ReservationStatusBadge } from "./ReservationStatusBadge";
import { useReservationStatusDialog } from "./ReservationStatusDialog";
import { ReservationsViewNav } from "./ReservationsViewNav";
import { useBusinessToday } from "./useBusinessToday";

const copy = es.reservations.calendar;

type OpenService = { key: string; reservationId: string; code: string; trigger: HTMLElement };

export function ReservationCalendarView({
  reservationsApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
  onOpenList,
  headingRef,
}: {
  reservationsApi: ReservationsApi;
  membership: Membership;
  csrfToken: string;
  search: ReservationsCalendarUrlSearch;
  onSearchChange: (next: ReservationsCalendarUrlSearch) => void;
  onOpenList: (next: ReservationsUrlSearch) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const [today, refreshToday] = useBusinessToday();
  const month = search.month || today.slice(0, 7);
  const { day, day_page: page, include_cancelled: includeCancelled } = search;
  const monthHeadingId = useId();
  const dayHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusDay = useRef(false);
  const [openService, setOpenService] = useState<OpenService | null>(null);
  const statusDialog = useReservationStatusDialog({
    reservationsApi,
    membership,
    csrfToken,
    headingRef,
  });

  const weeks = calendarMonthWeeks(month);
  const from = weeks[0][0];
  const to = weeks[weeks.length - 1][6];
  const summaryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "calendar", from, to),
    queryFn: ({ signal }) => reservationsApi.getReservationCalendar(membership, from, to, signal),
  });
  const days = useMemo(
    () => summaryQuery.data && new Map(summaryQuery.data.map((entry) => [entry.date, entry])),
    [summaryQuery.data],
  );
  const monthIsEmpty = summaryQuery.data?.every(
    (entry) =>
      !entry.date.startsWith(month) || entry.transfers + entry.excursions + entry.suspended === 0,
  );

  const dayQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "calendar-day",
      day,
      includeCancelled,
      page,
    ),
    queryFn: ({ signal }) =>
      reservationsApi.listReservationCalendarDay(
        membership,
        day,
        { page, includeCancelled },
        signal,
      ),
    enabled: day !== "",
  });

  // The services appear below the grid: take the user there after choosing a day. Changing page
  // disables the pager while it loads, which would otherwise drop the focus on the document.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page only decides when to run.
  useEffect(() => {
    if (!day || !focusDay.current) return;
    focusDay.current = false;
    dayHeadingRef.current?.focus();
  }, [day, page]);

  const showMonth = (nextMonth: string) =>
    onSearchChange({ ...search, month: nextMonth, day: "", day_page: 1 });
  const showDay = (nextDay: string) => {
    if (nextDay === day) {
      dayHeadingRef.current?.focus();
      return;
    }
    focusDay.current = true;
    onSearchChange({ ...search, month: nextDay.slice(0, 7), day: nextDay, day_page: 1 });
  };
  const previousMonth = addCalendarMonths(`${month}-01`, -1).slice(0, 7);
  const nextMonth = addCalendarMonths(`${month}-01`, 1).slice(0, 7);

  const columns: readonly DataTableColumn<ReservationCalendarService>[] = [
    {
      key: "code",
      header: es.reservations.columns.code,
      isRowHeader: true,
      render: (item) => (
        <button
          type="button"
          className="link-button reservation-code"
          aria-haspopup="dialog"
          aria-label={copy.openService(item.code, item.time)}
          onClick={(event) => {
            statusDialog.clearNotice();
            setOpenService({
              key: calendarServiceKey(item),
              reservationId: item.reservation_id,
              code: item.code,
              trigger: event.currentTarget,
            });
          }}
        >
          {item.code}
        </button>
      ),
    },
    {
      key: "time",
      header: copy.columns.time,
      render: (item) => <span className="tabular-amount">{item.time}</span>,
    },
    {
      key: "holder",
      header: es.reservations.columns.holder,
      render: (item) => (
        <div className="place-name-cell">
          <span>{item.holder_name}</span>
          {item.type === "transfer" && item.lead_name && (
            <span className="help">{copy.lead(item.lead_name)}</span>
          )}
        </div>
      ),
    },
    {
      key: "service",
      header: copy.columns.service,
      render: (item) => <CalendarServiceSummary service={item} />,
    },
    {
      key: "status",
      header: es.reservations.statusLabel,
      render: (item) => <ReservationStatusBadge status={item.status} />,
    },
    {
      key: "operational",
      header: copy.columns.operational,
      render: (item) => <CalendarOperationalState state={item.operational} />,
    },
    {
      key: "rate",
      header: copy.columns.rate,
      render: (item) => <CalendarRateStatus status={item.rate_status} />,
    },
  ];

  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{es.reservations.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {es.reservations.heading}
          </h1>
          <p className="muted">{es.reservations.subtitle}</p>
        </div>
        {hasCapability(membership, "reservations.write") && (
          <div className="actions">
            <Link to="/app/reservaciones/nueva" className="button-link primary">
              <Plus aria-hidden="true" />
              {es.reservations.actions.create}
            </Link>
          </div>
        )}
      </div>

      <ReservationsViewNav current="calendar" />

      <ReservationSearchForm
        value={emptyReservationSearch}
        onSearch={(next) => onOpenList({ ...createDefaultReservationsUrlSearch(), ...next })}
      />

      {!openService && statusDialog.notice}

      <section className="calendar-panel" aria-label={copy.heading}>
        <div className="calendar-toolbar">
          <h2 id={monthHeadingId} aria-live="polite">
            {formatCalendarMonth(month)}
          </h2>
          <div className="actions">
            <Button
              aria-label={copy.previousMonth}
              disabled={!isValidCalendarMonth(previousMonth)}
              onClick={() => showMonth(previousMonth)}
            >
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button onClick={() => showDay(refreshToday())}>{copy.today}</Button>
            <Button
              aria-label={copy.nextMonth}
              disabled={!isValidCalendarMonth(nextMonth)}
              onClick={() => showMonth(nextMonth)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
        </div>
        <ReservationMonthLegend />
        {summaryQuery.isError && (
          <StatePanel
            kind="error"
            title={es.reservations.errors.loadCalendarFailed}
            onRetry={() => void summaryQuery.refetch()}
          />
        )}
        <ReservationMonthGrid
          month={month}
          today={today}
          selectedDay={day}
          days={days}
          busy={summaryQuery.isFetching}
          labelledBy={monthHeadingId}
          onMonthChange={showMonth}
          onSelectDay={showDay}
        />
        <p className="help calendar-status" role="status">
          {summaryQuery.isPending
            ? copy.loading
            : monthIsEmpty
              ? copy.emptyMonth
              : !day && copy.chooseDay}
        </p>
      </section>

      {day && (
        <div className="calendar-day">
          <div className="catalog-editor-header">
            <h2 ref={dayHeadingRef} tabIndex={-1}>
              {copy.dayTitle(formatLongCalendarDate(day))}
            </h2>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={includeCancelled}
                onChange={(event) =>
                  onSearchChange({
                    ...search,
                    include_cancelled: event.target.checked,
                    day_page: 1,
                  })
                }
              />
              <span>{copy.includeCancelled}</span>
            </label>
          </div>
          <DataTable
            title={copy.dayCaption}
            caption={copy.dayCaption}
            columns={columns}
            rows={dayQuery.data?.data ?? []}
            getRowKey={calendarServiceKey}
            status={dayQuery.isPending ? "loading" : dayQuery.isError ? "error" : "ready"}
            loadingTitle={copy.loadingDay}
            emptyTitle={copy.emptyDay}
            emptyDescription={includeCancelled ? undefined : copy.emptyDayDescription}
            errorTitle={es.reservations.errors.loadCalendarDayFailed}
            onRetry={() => void dayQuery.refetch()}
            pagination={
              dayQuery.data
                ? {
                    page: dayQuery.data.page,
                    hasMore: dayQuery.data.has_more,
                    onPageChange: (day_page) => {
                      focusDay.current = true;
                      onSearchChange({ ...search, day_page });
                    },
                    disabled: dayQuery.isFetching,
                  }
                : undefined
            }
          />
        </div>
      )}

      {openService && (
        <ReservationQuickDetail
          reservationId={openService.reservationId}
          code={openService.code}
          csrfToken={csrfToken}
          date={day}
          service={dayQuery.data?.data.find((item) => calendarServiceKey(item) === openService.key)}
          reservationsApi={reservationsApi}
          membership={membership}
          notice={statusDialog.notice}
          onRequestStatus={statusDialog.requestAction}
          onClose={() => setOpenService(null)}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            // Cancelling may have removed the row that opened the dialog.
            const { trigger } = openService;
            (trigger.isConnected ? trigger : dayHeadingRef.current)?.focus();
          }}
        />
      )}
      {statusDialog.dialog}
    </div>
  );
}
