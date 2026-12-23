import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useLayoutEffect, useState } from "react";
import type { FieldErrors, UseFormRegister, UseFormSetValue } from "react-hook-form";
import type { CatalogApi, CatalogPlace, CatalogPlaceType } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import type { RatesApi, TransferRateOption } from "../../api/rates-api";
import type {
  ReservationRateChoiceRevision,
  ReservationRoute,
  TransferRouteKind,
} from "../../api/reservations-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { es } from "../../i18n/es";
import { formatTransferModeLabel } from "../catalog/rates-helpers";
import { LodgingPicker } from "./LodgingPicker";
import {
  formatPassengersCompact,
  formatPreSaveOptionDisplay,
  formatReservationRateChoiceLabel,
  formatReservationRateSummary,
  formatReservationRouteTotal,
  parsePassengerField,
  type ReservationFormValues,
  reservationRouteScheduleLabel,
  type TransferRouteDraft,
} from "./reservation-helpers";
import { resolvePlaceZoneOnDate } from "./santo-domingo-time";

const placeTypes = ["airport", "seaport", "lodging", "point_of_interest"] as const;
const passengers = ["adults", "children", "infants"] as const;
const copy = es.reservations.routes;
const formCopy = es.reservations.form;

function isPort(place: CatalogPlace): boolean {
  return place.type === "airport" || place.type === "seaport";
}

function classifyRoute(origin: CatalogPlace, destination: CatalogPlace): TransferRouteKind {
  if (isPort(origin)) return isPort(destination) ? "interport" : "arrival";
  return isPort(destination) ? "departure" : "local";
}

function optionKey(option: Pick<TransferRateOption, "id" | "revision">) {
  return `${option.id}:${option.revision}`;
}

export type RoutePricing = {
  choice: ReservationRateChoiceRevision | null;
  label: string;
  error?: string;
  refresh: () => void;
  /** Whether the current options contradict the submitted choice; true when they cannot be read. */
  isOutdated: () => Promise<boolean>;
};

type Props = {
  catalogApi: CatalogApi;
  ratesApi: RatesApi;
  membership: Membership;
  existing?: ReservationRoute;
  /** Reactivation only keeps a saved rate that could still be selected today. */
  reactivate?: boolean;
  originalAgencyId?: string | null;
  origins: readonly CatalogPlace[];
  originsLoading: boolean;
  originsError: boolean;
  retryOrigins: () => void;
  route: TransferRouteDraft;
  header: ReservationFormValues;
  index: number;
  fieldKey: string;
  register: UseFormRegister<ReservationFormValues>;
  setValue: UseFormSetValue<ReservationFormValues>;
  errors?: FieldErrors<TransferRouteDraft> & { message?: string };
  onPricing: (fieldKey: string, pricing: RoutePricing) => void;
};

export function TransferRouteEditor({
  catalogApi,
  ratesApi,
  membership,
  existing,
  reactivate = false,
  originalAgencyId,
  origins,
  originsLoading,
  originsError,
  retryOrigins,
  route,
  header,
  index,
  fieldKey,
  register,
  setValue,
  errors,
  onPricing,
}: Props) {
  const prefix = `routes.${index}` as const;
  const originId = useId();
  const originHelpId = useId();
  const modeId = useId();
  const destinationTypeId = useId();
  const pricingId = useId();
  const [destinationType, setDestinationType] = useState<CatalogPlaceType | null>(null);
  const [selectedDestination, setSelectedDestination] = useState<CatalogPlace | null>(null);
  const { consultRates, rateSelection: selected, pendingSignature: confirmedPending } = route;
  const setConsultRates = (value: boolean) =>
    setValue(`${prefix}.consultRates`, value, { shouldDirty: true });
  const setSelected = (value: TransferRouteDraft["rateSelection"]) =>
    setValue(`${prefix}.rateSelection`, value, { shouldDirty: true });
  const setConfirmedPending = (value: string) =>
    setValue(`${prefix}.pendingSignature`, value, { shouldDirty: true });
  const [extraOriginType, setExtraOriginType] = useState<"lodging" | "point_of_interest" | null>(
    null,
  );
  const [selectedOrigin, setSelectedOrigin] = useState<CatalogPlace | null>(null);
  const originFromDirectory = origins.find((place) => place.id === route.origin_id);
  const originDetail = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "place-detail", route.origin_id),
    queryFn: ({ signal }) => catalogApi.getPlace(membership, route.origin_id, signal),
    enabled: Boolean(
      route.origin_id &&
        !originFromDirectory &&
        selectedOrigin?.id !== route.origin_id &&
        !originsLoading,
    ),
  });
  const origin =
    originFromDirectory ??
    (selectedOrigin?.id === route.origin_id ? selectedOrigin : originDetail.data);
  const destinationDetail = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "place-detail", route.destination_id),
    queryFn: ({ signal }) => catalogApi.getPlace(membership, route.destination_id, signal),
    enabled: Boolean(route.destination_id && selectedDestination?.id !== route.destination_id),
  });
  const destination =
    selectedDestination?.id === route.destination_id ? selectedDestination : destinationDetail.data;
  const kind =
    origin && destination && route.origin_id !== route.destination_id
      ? classifyRoute(origin, destination)
      : undefined;
  const direction = kind === "arrival" || kind === "departure" ? kind : undefined;
  const port = kind === "departure" ? destination : origin;
  const land = kind === "departure" ? origin : destination;
  const zoneId =
    direction && land ? resolvePlaceZoneOnDate(land.zone_assignments, route.date) : null;
  const agencyId = header.source === "agency" ? header.agency_id || null : null;
  const effectiveCounts = passengers.map((field) =>
    parsePassengerField(route.passengerOverride ? route[field] : header[field]),
  );
  const total = effectiveCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0);
  const canKeep =
    existing &&
    existing.origin_id === route.origin_id &&
    existing.destination_id === route.destination_id &&
    existing.business_date === route.date &&
    existing.mode === route.mode &&
    (!kind || existing.kind === kind) &&
    passengers.every((field, i) => existing.effective[field] === effectiveCounts[i]) &&
    originalAgencyId === agencyId;
  const keep = Boolean(canKeep && !consultRates);
  const signature = JSON.stringify([
    route.origin_id,
    route.destination_id,
    route.date,
    route.mode,
    zoneId,
    effectiveCounts,
    agencyId,
  ]);
  useEffect(() => {
    if (selected && selected.signature !== signature) {
      setValue(`${prefix}.rateSelection`, null, { shouldDirty: true });
    }
    if (confirmedPending && confirmedPending !== signature) {
      setValue(`${prefix}.pendingSignature`, "", { shouldDirty: true });
    }
  }, [selected, confirmedPending, signature, prefix, setValue]);

  const priced = Boolean(
    direction &&
      port &&
      zoneId &&
      route.date &&
      total > 0 &&
      effectiveCounts.every((count) => count !== null) &&
      (header.source !== "agency" || agencyId),
  );
  const enabled = priced && !keep;
  const options = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "rate-options",
      port?.id ?? "",
      zoneId ?? "",
      route.mode,
      route.date,
      total,
      agencyId ?? "",
      direction ?? "",
    ),
    queryFn: ({ signal }) =>
      ratesApi.getTransferRateOptions(
        membership,
        {
          origin_id: port?.id ?? "",
          zone_id: zoneId ?? "",
          mode: route.mode,
          date: route.date,
          passengers: total,
          agency_id: agencyId ?? undefined,
          direction,
        },
        signal,
      ),
    enabled,
  });
  const available = options.data?.data ?? [];
  const selectedOption =
    selected?.signature === signature
      ? available.find((option) => optionKey(option) === selected.key)
      : undefined;
  const unsupported = kind === "interport" || kind === "local";
  const pending = Boolean(
    kind && (unsupported || !zoneId || (enabled && options.isSuccess && available.length === 0)),
  );
  const requiresConfirmation = unsupported && confirmedPending !== signature;
  let choice: ReservationRateChoiceRevision | null = null;
  let error: string | undefined;
  if (keep) choice = { choice: "keep" };
  else if (pending && !requiresConfirmation) choice = { choice: "pending" };
  else if (enabled && options.isSuccess && selectedOption) {
    choice = { choice: "authorized", id: selectedOption.id, revision: selectedOption.revision };
  } else if (requiresConfirmation) error = copy.pendingConfirm;
  else if (enabled && options.isError) error = formCopy.optionsError;
  else if (enabled && options.isSuccess) error = formCopy.rateSelectionRequiredError;
  else if (
    (route.origin_id && !origin && originDetail.isError) ||
    (route.destination_id && !destination && destinationDetail.isError)
  )
    error = copy.placeError;
  else error = formCopy.optionsLoading;

  const rateLabel = keep
    ? formatReservationRateChoiceLabel(existing?.rate)
    : selectedOption
      ? formatReservationRateChoiceLabel(selectedOption)
      : pending
        ? es.reservations.pricing.ratePendingBadge
        : es.catalog.history.valueEmpty;
  useLayoutEffect(() => {
    onPricing(fieldKey, {
      choice,
      label: rateLabel,
      error,
      refresh: () => {
        setSelected(null);
        setConfirmedPending("");
        setConsultRates(true);
        if (enabled) void options.refetch();
      },
      isOutdated: async () => {
        if (!priced || (keep && !reactivate)) return false;
        const current = keep ? existing?.rate : selectedOption;
        const fresh = await options.refetch({ cancelRefetch: false });
        if (!fresh.isSuccess) return true;
        return current
          ? !fresh.data.data.some((option) => optionKey(option) === optionKey(current))
          : fresh.data.data.length > 0;
      },
    });
  });

  function selectPlace(field: "origin_id" | "destination_id", value: string) {
    setValue(`${prefix}.${field}`, value, { shouldDirty: true });
    setSelected(null);
    setConfirmedPending("");
  }

  const originOptions = origin && !originFromDirectory ? [origin, ...origins] : origins;
  return (
    <>
      <div className="catalog-form-grid">
        <div className="field">
          <label htmlFor={originId}>{formCopy.fields.origin_id}</label>
          <select
            id={originId}
            className="input"
            value={extraOriginType ? extraOriginType : route.origin_id}
            aria-invalid={Boolean(errors?.origin_id) || undefined}
            aria-describedby={originHelpId}
            onChange={(event) => {
              const value = event.target.value;
              const extra = value === "lodging" || value === "point_of_interest" ? value : null;
              setExtraOriginType(extra);
              selectPlace("origin_id", extra ? "" : value);
            }}
          >
            <option value="">{copy.selectOrigin}</option>
            {route.origin_id && !origin && (
              <option value={route.origin_id}>
                {existing?.origin_name ?? es.catalog.rates.directoryLoadingLabel}
              </option>
            )}
            {originOptions
              .filter((place) => place.active || place.id === route.origin_id)
              .map((place) => (
                <option key={place.id} value={place.id}>
                  {place.name}
                  {!place.active ? ` (${es.catalog.places.statusInactive})` : ""}
                </option>
              ))}
            <option value="lodging">{es.catalog.places.types.lodging}</option>
            <option value="point_of_interest">{es.catalog.places.types.point_of_interest}</option>
          </select>
          <div id={originHelpId}>
            {errors?.origin_id ? (
              <p className="field-error" role="alert">
                {errors.origin_id.message}
              </p>
            ) : originsError ? (
              <div role="alert">
                <p>{es.catalog.rates.originPickerError}</p>
                <Button onClick={retryOrigins}>{es.catalog.actions.retry}</Button>
              </div>
            ) : (
              <p className="help">
                {originsLoading
                  ? es.catalog.rates.originPickerLoading
                  : origin
                    ? es.catalog.places.types[origin.type]
                    : es.catalog.rates.originPickerHelp}
              </p>
            )}
          </div>
        </div>
        <div className="field">
          <label htmlFor={modeId}>{formCopy.fields.mode}</label>
          <select id={modeId} className="input" {...register(`${prefix}.mode`)}>
            <option value="private">{formatTransferModeLabel("private")}</option>
            <option value="shared">{formatTransferModeLabel("shared")}</option>
          </select>
        </div>
      </div>
      {extraOriginType && (
        <LodgingPicker
          catalogApi={catalogApi}
          membership={membership}
          value={route.origin_id}
          placeType={extraOriginType}
          selectedPlace={origin}
          onSelectPlace={setSelectedOrigin}
          onChange={(value) => selectPlace("origin_id", value)}
          label={copy.origin}
        />
      )}
      <div className="place-zone-subform">
        <div className="field">
          <label htmlFor={destinationTypeId}>{copy.placeType}</label>
          <select
            id={destinationTypeId}
            className="input"
            value={destinationType ?? destination?.type ?? "lodging"}
            onChange={(event) => {
              setDestinationType(event.target.value as CatalogPlaceType);
              selectPlace("destination_id", "");
            }}
          >
            {placeTypes.map((type) => (
              <option key={type} value={type}>
                {es.catalog.places.types[type]}
              </option>
            ))}
          </select>
        </div>
        <LodgingPicker
          catalogApi={catalogApi}
          membership={membership}
          value={route.destination_id}
          placeType={destinationType ?? destination?.type ?? "lodging"}
          selectedPlace={destination}
          currentInactivePlace={existing?.destination_id === destination?.id ? destination : null}
          error={
            route.destination_id && route.origin_id === route.destination_id
              ? copy.samePlace
              : errors?.destination_id?.message
          }
          onSelectPlace={setSelectedDestination}
          onChange={(value) => selectPlace("destination_id", value)}
        />
      </div>
      {kind && (
        <p className="help" role="status">
          {copy.type} · {copy.kinds[kind]}
        </p>
      )}
      <div className="catalog-form-grid">
        <div className="field">
          <FormField
            label={reservationRouteScheduleLabel(kind, "date")}
            type="date"
            required
            error={errors?.date?.message}
            {...register(`${prefix}.date`)}
          />
        </div>
        <div className="field">
          <FormField
            label={reservationRouteScheduleLabel(kind, "time")}
            type="time"
            required
            hint={formCopy.timeZoneHint}
            error={errors?.time?.message}
            {...register(`${prefix}.time`)}
          />
        </div>
        <div className="field">
          <FormField
            label={formCopy.fields.flight}
            maxLength={20}
            hint={formCopy.flightHint}
            error={errors?.flight?.message}
            {...register(`${prefix}.flight`)}
          />
        </div>
      </div>
      <label className="catalog-checkbox">
        <input
          type="checkbox"
          role="switch"
          aria-checked={route.leadOverride}
          {...register(`${prefix}.leadOverride`)}
        />
        {copy.leadOverride}
      </label>
      {route.leadOverride ? (
        <FormField
          label={copy.lead}
          maxLength={160}
          required
          error={errors?.leadName?.message}
          {...register(`${prefix}.leadName`)}
        />
      ) : (
        <p className="help">
          {copy.inherited(header.holder_name || es.catalog.history.valueEmpty)}
        </p>
      )}
      <label className="catalog-checkbox">
        <input
          type="checkbox"
          role="switch"
          aria-checked={route.passengerOverride}
          {...register(`${prefix}.passengerOverride`, {
            onChange: (event) => {
              if (event.target.checked && !passengers.some((field) => route[field] !== "")) {
                for (const field of passengers)
                  setValue(`${prefix}.${field}`, header[field], { shouldDirty: true });
              }
            },
          })}
        />
        {copy.passengerOverride}
      </label>
      {route.passengerOverride ? (
        <div className="catalog-form-grid">
          {passengers.map((field) => (
            <FormField
              key={field}
              label={formCopy.fields[field]}
              inputMode="numeric"
              error={errors?.[field]?.message}
              {...register(`${prefix}.${field}`)}
            />
          ))}
        </div>
      ) : (
        <p className="help">
          {copy.inherited(
            formatPassengersCompact(
              ...(passengers.map((field) => parsePassengerField(header[field]) ?? 0) as [
                number,
                number,
                number,
              ]),
            ),
          )}
        </p>
      )}
      <fieldset className="rate-options-box" aria-describedby={pricingId}>
        <legend>{formCopy.blocks.pricing}</legend>
        <div id={pricingId}>
          {keep && existing ? (
            <>
              <p className="status lab-notice" role="status">
                {existing.rate_status === "pending"
                  ? reactivate
                    ? es.reservations.lifecycle.reactivateKeepPending
                    : formCopy.keepPendingNotice
                  : reactivate
                    ? es.reservations.lifecycle.reactivateKeepRate
                    : formCopy.keepFrozenNotice}
              </p>
              <p>
                {rateLabel} · {formatReservationRouteTotal(existing)}
              </p>
              <Button onClick={() => setConsultRates(true)}>
                {es.reservations.actions.consultCurrentRates}
              </Button>
            </>
          ) : (
            <>
              {canKeep && !reactivate && (
                <Button
                  onClick={() => {
                    setConsultRates(false);
                    setSelected(null);
                  }}
                >
                  {existing?.rate_status === "pending"
                    ? es.reservations.actions.keepPendingRate
                    : es.reservations.actions.keepFrozenRate}
                </Button>
              )}
              {existing && !canKeep && <p className="help">{formCopy.rateChangedParamsNotice}</p>}
              {pending && (
                <p className="status lab-notice" role="status">
                  <strong>{es.reservations.pricing.ratePendingBadge}</strong>{" "}
                  <span>
                    {unsupported
                      ? copy.unsupportedRate
                      : !zoneId
                        ? formCopy.lodgingNoZoneNotice
                        : formCopy.optionsEmptyPendingNotice}
                  </span>
                </p>
              )}
              {pending && unsupported && (
                <label className="catalog-checkbox">
                  <input
                    type="checkbox"
                    checked={confirmedPending === signature}
                    onChange={(event) => setConfirmedPending(event.target.checked ? signature : "")}
                  />
                  {copy.pendingConfirm}
                </label>
              )}
              {enabled && options.isFetching && (
                <p className="help" role="status">
                  {formCopy.optionsLoading}
                </p>
              )}
              {enabled && options.isError && (
                <div role="alert">
                  <p>{formCopy.optionsError}</p>
                  <Button onClick={() => void options.refetch()}>{es.catalog.actions.retry}</Button>
                </div>
              )}
              {enabled && available.length > 0 && (
                <div className="rate-options-list">
                  <p>{formCopy.optionsPromptNotice}</p>
                  <p className="help">{formCopy.noPreselectedHint}</p>
                  {available.map((option) => {
                    const key = optionKey(option);
                    return (
                      <label key={key} className="rate-option-card">
                        <input
                          type="radio"
                          name={`${fieldKey}-transfer-rate`}
                          value={key}
                          checked={selectedOption === option}
                          onChange={() => setSelected({ signature, key })}
                        />
                        <span>{formatPreSaveOptionDisplay(option)}</span>
                      </label>
                    );
                  })}
                  {selectedOption && (
                    <p className="status lab-notice" role="status">
                      {formCopy.preSaveRateDisplay(formatReservationRateSummary(selectedOption))}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
          {errors?.message && (
            <p className="field-error" role="alert">
              {errors.message}
            </p>
          )}
        </div>
      </fieldset>
    </>
  );
}
