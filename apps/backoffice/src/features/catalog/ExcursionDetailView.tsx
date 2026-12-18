import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarCheck, History, MapPin, Pencil, SearchCheck } from "lucide-react";
import { useId, useState } from "react";
import type { CatalogApi } from "../../api/catalog-api";
import type {
  Excursion,
  ExcursionAvailability,
  ExcursionPickup,
  ExcursionsApi,
} from "../../api/excursions-api";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { es } from "../../i18n/es";
import { ExcursionHistoryPanel } from "./CatalogHistoryPanel";
import { formatCalendarDate, todayInSantoDomingo } from "./catalog-format";
import { ExcursionPickupsSection, loadActiveLodgingsDirectory } from "./ExcursionPickupsSection";
import {
  EXCURSION_MAX_DATE,
  EXCURSION_MIN_DATE,
  formatActiveShiftsSummary,
  formatDurationSummary,
  formatExcursionSeasonRange,
  formatRestrictionsSummary,
  formatSuppliersSummary,
  formatUnavailabilityReason,
  formatWeekdaysCompact,
  hasExcursionSupplierVisibility,
  hasPickupSupplierVisibility,
  isValidRdDate,
  resolvePickupPriority,
} from "./excursions-helpers";

function ExcursionCheckerSection({
  excursionsApi,
  catalogApi,
  membership,
  excursion,
}: {
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  membership: Membership;
  excursion: Excursion;
}) {
  const showSuppliers = hasExcursionSupplierVisibility(excursion);
  const c = es.catalog.excursions.checker;

  const [date, setDate] = useState(() => todayInSantoDomingo());
  const [adults, setAdults] = useState("2");
  const [children, setChildren] = useState("0");
  const [infants, setInfants] = useState("0");
  const [availabilityError, setAvailabilityError] = useState("");
  const [availabilityLoading, setAvailabilityLoading] = useState(false);
  const [availabilityResult, setAvailabilityResult] = useState<ExcursionAvailability | null>(null);

  const [placeId, setPlaceId] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [pickupError, setPickupError] = useState("");
  const [pickupLoading, setPickupLoading] = useState(false);
  const [pickupLookupState, setPickupLookupState] = useState<
    { status: "idle" } | { status: "resolved"; pickup: ExcursionPickup | null }
  >({ status: "idle" });

  const placeSelectId = useId();
  const shiftSelectId = useId();
  const supplierSelectId = useId();

  const lodgingsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "active-lodgings-directory"),
    queryFn: ({ signal }) => loadActiveLodgingsDirectory(catalogApi, membership, signal),
  });

  async function handleCheckAvailability(event: React.FormEvent) {
    event.preventDefault();
    setAvailabilityError("");

    if (!isValidRdDate(date)) {
      setAvailabilityError(es.catalog.excursions.form.validation.seasonDateBounds);
      return;
    }
    const adultsTrim = adults.trim();
    const childrenTrim = children.trim();
    const infantsTrim = infants.trim();
    if (!/^\d+$/.test(adultsTrim) || !/^\d+$/.test(childrenTrim) || !/^\d+$/.test(infantsTrim)) {
      setAvailabilityError(es.catalog.excursions.form.validation.passengerRange);
      return;
    }
    const a = Number(adultsTrim);
    const ch = Number(childrenTrim);
    const inf = Number(infantsTrim);
    if (a > 999 || ch > 999 || inf > 999) {
      setAvailabilityError(es.catalog.excursions.form.validation.passengerRange);
      return;
    }

    setAvailabilityLoading(true);
    try {
      const result = await excursionsApi.checkAvailability(membership, excursion.id, {
        date: date.trim(),
        adults: a,
        children: ch,
        infants: inf,
      });
      setAvailabilityResult(result);
    } catch (error) {
      setAvailabilityError(error instanceof Error ? error.message : c.availabilityErrorTitle);
    } finally {
      setAvailabilityLoading(false);
    }
  }

  async function handleCheckPickup(event: React.FormEvent) {
    event.preventDefault();
    setPickupError("");

    if (!placeId.trim()) {
      setPickupError(es.catalog.excursions.pickups.form.validation.lodgingRequired);
      return;
    }

    setPickupLoading(true);
    try {
      const pickup = await excursionsApi.resolvePickup(membership, excursion.id, {
        place_id: placeId.trim(),
        ...(shiftId.trim() ? { shift_id: shiftId.trim() } : {}),
        ...(showSuppliers && supplierId.trim() ? { supplier_id: supplierId.trim() } : {}),
      });
      setPickupLookupState({ status: "resolved", pickup });
    } catch (error) {
      setPickupError(error instanceof Error ? error.message : c.pickupErrorTitle);
    } finally {
      setPickupLoading(false);
    }
  }

  return (
    <section className="excursion-detail-block" aria-label={c.heading}>
      <div className="catalog-editor-header">
        <h2>{c.heading}</h2>
        <p className="muted">{c.description}</p>
      </div>

      <div className="excursion-checker-grid">
        <div className="editor excursion-checker-card">
          <h3>
            <CalendarCheck aria-hidden="true" />
            {c.availabilityHeading}
          </h3>

          <form onSubmit={(event) => void handleCheckAvailability(event)} noValidate>
            <div className="excursion-form-grid">
              <div className="field-block">
                <FormField
                  label={c.dateLabel}
                  type="date"
                  min={EXCURSION_MIN_DATE}
                  max={EXCURSION_MAX_DATE}
                  required
                  value={date}
                  onChange={(event) => setDate(event.target.value)}
                />
              </div>
              <div className="excursion-pax-triple">
                <div className="field-block">
                  <FormField
                    label={c.adultsLabel}
                    type="number"
                    min={0}
                    max={999}
                    step={1}
                    value={adults}
                    onChange={(event) => setAdults(event.target.value)}
                  />
                </div>
                <div className="field-block">
                  <FormField
                    label={c.childrenLabel}
                    type="number"
                    min={0}
                    max={999}
                    step={1}
                    value={children}
                    onChange={(event) => setChildren(event.target.value)}
                  />
                </div>
                <div className="field-block">
                  <FormField
                    label={c.infantsLabel}
                    type="number"
                    min={0}
                    max={999}
                    step={1}
                    value={infants}
                    onChange={(event) => setInfants(event.target.value)}
                  />
                </div>
              </div>
            </div>

            {availabilityError && (
              <p className="field-error" role="alert">
                {availabilityError}
              </p>
            )}

            <div className="actions">
              <Button
                type="submit"
                variant="primary"
                pending={availabilityLoading}
                pendingLabel={c.checkingAvailability}
              >
                <SearchCheck aria-hidden="true" />
                {c.checkAvailabilityAction}
              </Button>
            </div>
          </form>

          {availabilityResult && (
            <div className="excursion-checker-result" aria-live="polite">
              <div className="excursion-result-header">
                <span
                  className={
                    availabilityResult.available ? "badge badge-active" : "badge badge-inactive"
                  }
                >
                  {availabilityResult.available ? c.availableBadge : c.unavailableBadge}
                </span>
                <strong>
                  {c.availabilitySummary(
                    availabilityResult.available,
                    formatCalendarDate(availabilityResult.date),
                  )}
                </strong>
              </div>

              {availabilityResult.reasons.length > 0 && (
                <div>
                  <p className="muted">{c.reasonsHeading}</p>
                  <ul className="excursion-bullet-list">
                    {availabilityResult.reasons.map((reason) => (
                      <li key={reason}>{formatUnavailabilityReason(reason)}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <p className="muted">{c.activeShiftsHeading}</p>
                {availabilityResult.shifts.length === 0 ? (
                  <p className="muted">{es.catalog.excursions.noActiveShifts}</p>
                ) : (
                  <ul className="excursion-bullet-list">
                    {availabilityResult.shifts.map((shift) => (
                      <li key={shift.id}>{`${shift.departure_time} · ${shift.name}`}</li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="editor excursion-checker-card">
          <h3>
            <MapPin aria-hidden="true" />
            {c.pickupHeading}
          </h3>

          <form onSubmit={(event) => void handleCheckPickup(event)} noValidate>
            <div className="field-block">
              <label htmlFor={placeSelectId}>{c.lodgingLabel}</label>
              <select
                id={placeSelectId}
                className="input"
                value={placeId}
                onChange={(event) => setPlaceId(event.target.value)}
              >
                <option value="">{c.lodgingEmptyOption}</option>
                {(lodgingsQuery.data?.lodgings ?? []).map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="excursion-form-grid">
              <div className="field-block">
                <label htmlFor={shiftSelectId}>{c.shiftLabel}</label>
                <select
                  id={shiftSelectId}
                  className="input"
                  value={shiftId}
                  onChange={(event) => setShiftId(event.target.value)}
                >
                  <option value="">{c.shiftNoneOption}</option>
                  {excursion.shifts.map((shift) => (
                    <option key={shift.id} value={shift.id}>
                      {`${shift.departure_time} · ${shift.name}`}
                    </option>
                  ))}
                </select>
              </div>

              {showSuppliers && (
                <div className="field-block">
                  <label htmlFor={supplierSelectId}>{c.supplierLabel}</label>
                  <select
                    id={supplierSelectId}
                    className="input"
                    value={supplierId}
                    onChange={(event) => setSupplierId(event.target.value)}
                  >
                    <option value="">{c.supplierNoneOption}</option>
                    {(excursion.suppliers ?? []).map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {pickupError && (
              <p className="field-error" role="alert">
                {pickupError}
              </p>
            )}

            <div className="actions">
              <Button
                type="submit"
                variant="primary"
                pending={pickupLoading}
                pendingLabel={c.checkingPickup}
              >
                <MapPin aria-hidden="true" />
                {c.checkPickupAction}
              </Button>
            </div>
          </form>

          {pickupLookupState.status === "resolved" && (
            <div className="excursion-checker-result" aria-live="polite">
              {pickupLookupState.pickup === null ? (
                <div>
                  <span className="badge badge-inactive">{c.noPickupFound}</span>
                  <p className="muted">{c.noPickupDescription}</p>
                </div>
              ) : (
                <dl className="context-details">
                  <dt>{c.resolvedPickupHeading}</dt>
                  <dd>
                    <span className="badge badge-active">
                      {
                        resolvePickupPriority(
                          pickupLookupState.pickup.shift_id,
                          hasPickupSupplierVisibility(pickupLookupState.pickup)
                            ? pickupLookupState.pickup.supplier_id
                            : null,
                        ).label
                      }
                    </span>
                  </dd>
                  <dt>{es.catalog.excursions.pickups.columns.lodging}</dt>
                  <dd>
                    {pickupLookupState.pickup.place_name ??
                      lodgingsQuery.data?.byId.get(pickupLookupState.pickup.place_id)?.name ??
                      pickupLookupState.pickup.place_id}
                  </dd>
                  <dt>{es.catalog.excursions.pickups.columns.pickupTime}</dt>
                  <dd>{pickupLookupState.pickup.pickup_time}</dd>
                  <dt>{es.catalog.excursions.pickups.columns.location}</dt>
                  <dd>{pickupLookupState.pickup.location}</dd>
                  {pickupLookupState.pickup.instructions && (
                    <>
                      <dt>{es.catalog.excursions.pickups.comparison.instructions}</dt>
                      <dd>{pickupLookupState.pickup.instructions}</dd>
                    </>
                  )}
                  {hasPickupSupplierVisibility(pickupLookupState.pickup) && (
                    <>
                      <dt>{es.catalog.excursions.pickups.columns.supplier}</dt>
                      <dd>
                        {pickupLookupState.pickup.supplier_name ??
                          es.catalog.excursions.pickups.anySupplier}
                      </dd>
                    </>
                  )}
                </dl>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function ExcursionDetailView({
  excursionsApi,
  catalogApi,
  partiesApi,
  membership,
  csrfToken,
  excursion,
  onBack,
  onEdit,
  onRequestLeaveConfirmation,
}: {
  excursionsApi: ExcursionsApi;
  catalogApi: CatalogApi;
  partiesApi: PartiesApi;
  membership: Membership;
  csrfToken: string;
  excursion: Excursion;
  onBack: () => void;
  onEdit: () => void;
  onRequestLeaveConfirmation: (action: () => void) => void;
}) {
  const canWrite = hasCapability(membership, "configuration.manage");
  const showSuppliers = hasExcursionSupplierVisibility(excursion);
  const [historyOpen, setHistoryOpen] = useState(false);

  const d = es.catalog.excursions.detail;

  return (
    <div className="excursion-detail-view">
      <div className="catalog-detail-header">
        <Button onClick={() => onRequestLeaveConfirmation(onBack)}>
          <ArrowLeft aria-hidden="true" />
          {es.catalog.excursions.backToList}
        </Button>

        <div className="excursion-detail-heading">
          <h2>{excursion.name}</h2>
          <span className={excursion.active ? "badge badge-active" : "badge badge-inactive"}>
            {excursion.active
              ? es.catalog.excursions.statusActive
              : es.catalog.excursions.statusInactive}
          </span>
        </div>

        <div className="catalog-row-actions">
          {canWrite && (
            <Button variant="primary" onClick={() => onRequestLeaveConfirmation(onEdit)}>
              <Pencil aria-hidden="true" />
              {es.catalog.actions.edit}
            </Button>
          )}
          <Button onClick={() => setHistoryOpen((prev) => !prev)}>
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      </div>

      <section className="editor excursion-summary-card" aria-label={d.summaryHeading}>
        <dl className="context-details">
          <dt>{d.durationLabel}</dt>
          <dd>{formatDurationSummary(excursion.duration_minutes)}</dd>

          <dt>{es.catalog.excursions.columns.transport}</dt>
          <dd>
            {excursion.transport_included
              ? es.catalog.excursions.transportIncludedValue
              : es.catalog.excursions.transportSeparateValue}
          </dd>

          <dt>{es.catalog.excursions.columns.restrictions}</dt>
          <dd>{formatRestrictionsSummary(excursion)}</dd>

          <dt>{d.weekdaysLabel}</dt>
          <dd>{formatWeekdaysCompact(excursion.weekdays)}</dd>

          <dt>{d.shiftsLabel}</dt>
          <dd>{formatActiveShiftsSummary(excursion.shifts)}</dd>

          <dt>{d.seasonsLabel}</dt>
          <dd>
            {excursion.seasons.length === 0
              ? es.catalog.excursions.seasonsOpen
              : excursion.seasons
                  .map((season) => formatExcursionSeasonRange(season.starts_on, season.ends_on))
                  .join(" · ")}
          </dd>

          <dt>{d.closedDatesLabel}</dt>
          <dd>
            {excursion.closed_dates.length === 0
              ? es.catalog.excursions.closedDatesNone
              : excursion.closed_dates.map((item) => formatCalendarDate(item)).join(", ")}
          </dd>

          {showSuppliers && (
            <>
              <dt>{d.suppliersLabel}</dt>
              <dd>{formatSuppliersSummary(excursion)}</dd>
            </>
          )}

          <dt>{d.descriptionLabel}</dt>
          <dd>{excursion.description || es.catalog.excursions.descriptionNone}</dd>
        </dl>
      </section>

      {historyOpen && (
        <ExcursionHistoryPanel
          excursionsApi={excursionsApi}
          membership={membership}
          excursionId={excursion.id}
          excursionName={excursion.name}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      <ExcursionCheckerSection
        excursionsApi={excursionsApi}
        catalogApi={catalogApi}
        membership={membership}
        excursion={excursion}
      />

      <ExcursionPickupsSection
        excursionsApi={excursionsApi}
        catalogApi={catalogApi}
        partiesApi={partiesApi}
        membership={membership}
        csrfToken={csrfToken}
        excursion={excursion}
        onRequestLeaveConfirmation={onRequestLeaveConfirmation}
      />
    </div>
  );
}
