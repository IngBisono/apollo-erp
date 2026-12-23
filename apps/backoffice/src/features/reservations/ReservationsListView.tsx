import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarClock, Eye, Filter, Pencil, Plus } from "lucide-react";
import { type RefObject, useCallback, useEffect, useId, useMemo, useState } from "react";
import type { Membership } from "../../api/identity-response";
import { loadAgenciesDirectory, type PartiesApi } from "../../api/parties-api";
import type { Reservation, ReservationsApi } from "../../api/reservations-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar, type FilterSelectConfig } from "../../components/FilterBar";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import {
  createDefaultReservationsUrlSearch,
  type ReservationsUrlSearch,
} from "../../lib/url-filters";
import { isValidCalendarDate, todayInSantoDomingo } from "../catalog/catalog-format";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import { ReservationStatusActions } from "./ReservationStatusActions";
import { ReservationStatusBadge } from "./ReservationStatusBadge";
import { useReservationStatusDialog } from "./ReservationStatusDialog";
import {
  formatReservationChannelAgency,
  formatReservationRouteTotal,
  formatReservationTotal,
  routeTravelerLabels,
} from "./reservation-helpers";
import { formatSantoDomingoDateTime, msUntilNextSantoDomingoMidnight } from "./santo-domingo-time";

export function ReservationsListView({
  reservationsApi,
  partiesApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
  headingRef,
}: {
  reservationsApi: ReservationsApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  search: ReservationsUrlSearch;
  onSearchChange: (next: ReservationsUrlSearch) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const canWrite = hasCapability(membership, "reservations.write");
  const statusDialog = useReservationStatusDialog({
    reservationsApi,
    membership,
    csrfToken,
    headingRef,
  });
  const dateFromId = useId();
  const dateToId = useId();
  const codeFilterId = useId();
  const holderFilterId = useId();
  const [draftCode, setDraftCode] = useState(search.code);
  const [draftHolder, setDraftHolder] = useState("");
  const [appliedHolder, setAppliedHolder] = useState("");
  const [currentToday, setCurrentToday] = useState(() => todayInSantoDomingo());

  useEffect(() => {
    setDraftCode(search.code);
  }, [search.code]);

  useEffect(() => {
    const syncToday = () => {
      const nextToday = todayInSantoDomingo();
      setCurrentToday((prev) => (prev === nextToday ? prev : nextToday));
    };
    const handleVisibility = () => {
      if (document.visibilityState !== "hidden") {
        syncToday();
      }
    };
    const delayMs = msUntilNextSantoDomingoMidnight(currentToday);
    const timer = window.setTimeout(syncToday, delayMs);
    window.addEventListener("focus", syncToday);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", syncToday);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [currentToday]);

  const effectiveDateFrom = search.all_dates ? "" : search.date_from || currentToday;

  const commitSearch = useCallback(
    (patch: Partial<ReservationsUrlSearch>) => {
      setAppliedHolder(draftHolder.trim().slice(0, 160));
      const nextAllDates = patch.all_dates ?? search.all_dates;
      const nextDateFrom =
        patch.date_from !== undefined ? patch.date_from : nextAllDates ? "" : search.date_from;
      onSearchChange({
        ...search,
        ...patch,
        all_dates: nextAllDates,
        date_from: nextDateFrom,
        code: draftCode.trim().slice(0, 32),
        page: patch.page ?? 1,
      });
    },
    [draftCode, draftHolder, onSearchChange, search],
  );

  const agenciesDirectoryQuery = useQuery({
    queryKey: scopedQueryKey(membership, "reservations", "agencies-directory"),
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
  });

  const reservationsQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "list",
      effectiveDateFrom,
      search.all_dates,
      search.date_to,
      search.code,
      appliedHolder,
      search.agency_id,
      search.mode,
      search.type,
      search.status,
      search.rate_status,
      search.page,
    ),
    queryFn: ({ signal }) =>
      reservationsApi.listReservations(
        membership,
        {
          type: search.type === "all" ? undefined : search.type,
          status: search.status === "all" ? undefined : search.status,
          date_from: effectiveDateFrom || undefined,
          date_to: search.date_to || undefined,
          code: search.code || undefined,
          holder: appliedHolder || undefined,
          agency_id: search.agency_id !== "all" ? search.agency_id : undefined,
          mode: search.mode !== "all" ? search.mode : undefined,
          rate_status: search.rate_status !== "all" ? search.rate_status : undefined,
          page: search.page,
        },
        signal,
      ),
  });

  const isPendingTrayActive = search.rate_status === "pending";
  // Suspended reservations usually keep a past date, so the tray ignores the date range.
  const isRescheduleTrayActive =
    search.status === "suspended" && search.all_dates && !search.date_to;
  const agencies = agenciesDirectoryQuery.data?.agencies ?? [];

  const extraSelects = useMemo<readonly FilterSelectConfig[]>(
    () => [
      {
        key: "type",
        label: es.reservations.typeLabel,
        value: search.type ?? "all",
        options: [
          { value: "all", label: es.reservations.allTypes },
          { value: "transfer", label: es.reservations.typeNames.transfer },
          { value: "excursion", label: es.reservations.typeNames.excursion },
        ],
        onChange: (value) =>
          commitSearch({ type: value === "transfer" || value === "excursion" ? value : "all" }),
      },
      {
        key: "agency_id",
        label: es.reservations.filters.agency,
        value: search.agency_id,
        options: [
          { value: "all", label: es.reservations.filters.allAgencies },
          ...agencies.map((agency) => ({
            value: agency.id,
            label: agency.name ?? es.catalog.rates.directoryUnavailableName,
          })),
        ],
        onChange: (agency_id) =>
          commitSearch({
            agency_id,
          }),
      },
      {
        key: "mode",
        label: es.reservations.filters.mode,
        value: search.mode,
        options: [
          { value: "all", label: es.reservations.filters.allModes },
          { value: "private", label: formatTransferModeLabel("private") },
          { value: "shared", label: formatTransferModeLabel("shared") },
        ],
        onChange: (mode) =>
          commitSearch({
            mode: mode as ReservationsUrlSearch["mode"],
          }),
      },
      {
        key: "rate_status",
        label: es.reservations.filters.rateStatus,
        value: search.rate_status,
        options: [
          { value: "all", label: es.reservations.filters.allRateStatuses },
          { value: "authorized", label: es.reservations.filters.rateAuthorized },
          { value: "pending", label: es.reservations.filters.ratePending },
        ],
        onChange: (rate_status) =>
          commitSearch({
            rate_status: rate_status as ReservationsUrlSearch["rate_status"],
          }),
      },
    ],
    [agencies, commitSearch, search.agency_id, search.mode, search.type, search.rate_status],
  );

  const extraActiveCount =
    (effectiveDateFrom ? 1 : 0) +
    (search.date_to ? 1 : 0) +
    (search.code.trim() ? 1 : 0) +
    (appliedHolder ? 1 : 0);

  const rows = reservationsQuery.data?.data ?? [];

  const columns: readonly DataTableColumn<Reservation>[] = [
    {
      key: "code",
      header: es.reservations.columns.code,
      isRowHeader: true,
      render: (item) => (
        <Link to="/app/reservaciones/$reservationId" params={{ reservationId: item.id }}>
          <strong className="reservation-code">{item.code}</strong>
        </Link>
      ),
    },
    {
      key: "status",
      header: es.reservations.statusLabel,
      render: (item) => <ReservationStatusBadge status={item.status} />,
    },
    {
      key: "holder",
      header: es.reservations.columns.holder,
      render: (item) => item.holder_name,
    },
    {
      key: "type",
      header: es.reservations.typeLabel,
      render: (item) => es.reservations.typeNames[item.type],
    },
    {
      key: "route",
      header: es.reservations.columns.service,
      render: (item) =>
        item.type === "excursion" ? (
          <div className="place-name-cell">
            <strong>{item.excursion.excursion_name}</strong>
            <span>
              {formatCalendarDate(item.excursion.service_date)} · {item.excursion.shift_name} ·{" "}
              {item.excursion.shift_time}
            </span>
          </div>
        ) : item.routes.length ? (
          <ol className="reservation-list-routes">
            {item.routes.map((route) => {
              const travelers = routeTravelerLabels(route);
              return (
                <li key={route.id} className="place-name-cell">
                  <strong>
                    {route.origin_name ?? es.reservations.unavailableLabel} →{" "}
                    {route.destination_name ?? es.reservations.unavailableLabel}
                  </strong>
                  <span>
                    {es.reservations.routes.kinds[route.kind]} ·{" "}
                    {formatTransferModeLabel(route.mode)} ·{" "}
                    {formatSantoDomingoDateTime(route.scheduled_at)}
                  </span>
                  <span>
                    {route.lead_name && route.lead_name !== item.holder_name
                      ? `${travelers.lead} · `
                      : null}
                    {travelers.passengers}
                  </span>
                </li>
              );
            })}
          </ol>
        ) : (
          es.catalog.history.valueEmpty
        ),
    },
    {
      key: "channelAgency",
      header: es.reservations.columns.channelAgency,
      render: (item) => formatReservationChannelAgency(item),
    },
    {
      key: "price",
      header: es.reservations.columns.price,
      align: "right",
      render: (item) => {
        if (item.type === "excursion") return es.reservations.pricing.ratePendingBadge;
        const total = formatReservationTotal(item.routes);
        if (total) return <span className="tabular-amount">{total}</span>;
        return (
          <ol className="reservation-list-routes">
            {item.routes.map((route, index) => (
              <li key={route.id}>
                {item.routes.length > 1 && `${es.reservations.routes.title(index + 1)} · `}
                <span className="tabular-amount">{formatReservationRouteTotal(route)}</span>
              </li>
            ))}
          </ol>
        );
      },
    },
    {
      key: "actions",
      header: es.reservations.columns.actions,
      align: "right",
      render: (item) => (
        <div className="catalog-row-actions">
          <Link
            to="/app/reservaciones/$reservationId"
            params={{ reservationId: item.id }}
            className="button-link"
          >
            <Eye aria-hidden="true" />
            {es.reservations.actions.view}
          </Link>
          {canWrite && item.status !== "cancelled" && (
            <Link
              to="/app/reservaciones/$reservationId/editar"
              params={{ reservationId: item.id }}
              className="button-link"
            >
              <Pencil aria-hidden="true" />
              {es.reservations.actions.edit}
            </Link>
          )}
          <ReservationStatusActions
            reservation={item}
            membership={membership}
            onRequest={statusDialog.requestAction}
            nameWithCode
          />
        </div>
      ),
    },
  ];

  const listStatus = reservationsQuery.isPending
    ? "loading"
    : reservationsQuery.isError
      ? "error"
      : "ready";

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
        <div className="actions">
          <Button
            variant={isRescheduleTrayActive ? "primary" : "default"}
            aria-pressed={isRescheduleTrayActive}
            onClick={() =>
              onSearchChange({
                ...search,
                status: isRescheduleTrayActive ? "all" : "suspended",
                all_dates: !isRescheduleTrayActive,
                date_from: "",
                date_to: "",
                page: 1,
              })
            }
          >
            <CalendarClock aria-hidden="true" />
            {es.reservations.lifecycle.rescheduleTrayAction}
          </Button>
          <Button
            variant={isPendingTrayActive ? "primary" : "default"}
            aria-pressed={isPendingTrayActive}
            onClick={() =>
              onSearchChange({
                ...search,
                rate_status: isPendingTrayActive ? "all" : "pending",
                page: 1,
              })
            }
          >
            <Filter aria-hidden="true" />
            {es.reservations.pendingRateTrayAction}
          </Button>
          {canWrite && (
            <Link to="/app/reservaciones/nueva" className="button-link primary">
              <Plus aria-hidden="true" />
              {es.reservations.actions.create}
            </Link>
          )}
        </div>
      </div>

      {statusDialog.notice}

      {isRescheduleTrayActive && (
        <p className="status lab-notice" role="status">
          {es.reservations.lifecycle.rescheduleTrayNotice}
        </p>
      )}

      {isPendingTrayActive && (
        <p className="status lab-notice" role="status">
          {es.reservations.pendingRateTrayActiveNotice}
        </p>
      )}

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusLabel={es.reservations.statusLabel}
        statusOptions={[
          { value: "all", label: es.reservations.lifecycle.allStatuses },
          { value: "active", label: es.reservations.statusNames.active },
          { value: "suspended", label: es.reservations.statusNames.suspended },
          { value: "cancelled", label: es.reservations.statusNames.cancelled },
        ]}
        extraSelects={extraSelects}
        extraActiveCount={extraActiveCount}
        extraFields={
          <>
            <div className="filter-field">
              <label htmlFor={codeFilterId}>{es.reservations.filters.code}</label>
              <Input
                id={codeFilterId}
                type="search"
                value={draftCode}
                maxLength={32}
                placeholder={es.reservations.filters.codePlaceholder}
                onChange={(event) => setDraftCode(event.target.value)}
              />
            </div>

            <div className="filter-field">
              <label htmlFor={holderFilterId}>{es.reservations.filters.holder}</label>
              <Input
                id={holderFilterId}
                type="search"
                value={draftHolder}
                maxLength={160}
                placeholder={es.reservations.filters.holderPlaceholder}
                onChange={(event) => setDraftHolder(event.target.value)}
              />
            </div>

            <div className="filter-field filter-date">
              <label htmlFor={dateFromId}>{es.reservations.filters.dateFrom}</label>
              <div className="filter-date-row">
                <Input
                  id={dateFromId}
                  type="date"
                  value={effectiveDateFrom}
                  onChange={(event) => {
                    const nextVal = isValidCalendarDate(event.target.value)
                      ? event.target.value
                      : "";
                    commitSearch({
                      date_from: nextVal,
                      all_dates: !nextVal,
                    });
                  }}
                />
                {effectiveDateFrom ? (
                  <Button
                    onClick={() =>
                      commitSearch({
                        date_from: "",
                        all_dates: true,
                      })
                    }
                  >
                    {es.reservations.allDatesAction}
                  </Button>
                ) : (
                  <Button
                    onClick={() => {
                      setCurrentToday(todayInSantoDomingo());
                      commitSearch({
                        date_from: "",
                        all_dates: false,
                      });
                    }}
                  >
                    {es.reservations.fromTodayAction}
                  </Button>
                )}
              </div>
            </div>

            <div className="filter-field filter-date">
              <label htmlFor={dateToId}>{es.reservations.filters.dateTo}</label>
              <Input
                id={dateToId}
                type="date"
                value={search.date_to}
                onChange={(event) =>
                  commitSearch({
                    date_to: isValidCalendarDate(event.target.value) ? event.target.value : "",
                  })
                }
              />
            </div>
          </>
        }
        onChange={(next) =>
          commitSearch({
            status: next.status as ReservationsUrlSearch["status"],
            page: next.page,
          })
        }
        onClearAll={() => {
          setCurrentToday(todayInSantoDomingo());
          setDraftCode("");
          setDraftHolder("");
          setAppliedHolder("");
          onSearchChange(createDefaultReservationsUrlSearch());
        }}
        disabled={reservationsQuery.isPending}
      />

      <DataTable
        title={es.reservations.tableTitle}
        caption={es.reservations.tableCaption}
        columns={columns}
        rows={rows}
        getRowKey={(item) => item.id}
        status={listStatus}
        loadingTitle={es.reservations.loadingTitle}
        emptyTitle={es.reservations.emptyTitle}
        emptyDescription={es.reservations.emptyDescription}
        errorTitle={es.reservations.errors.loadListFailed}
        onRetry={() => void reservationsQuery.refetch()}
        pagination={
          reservationsQuery.data
            ? {
                page: reservationsQuery.data.page,
                hasMore: reservationsQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: reservationsQuery.isFetching,
              }
            : undefined
        }
      />

      {statusDialog.dialog}
    </div>
  );
}
