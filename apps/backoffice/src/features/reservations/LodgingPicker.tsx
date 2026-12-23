import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { CatalogApi, CatalogPlace, CatalogPlaceType } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";

const LODGING_SEARCH_DEBOUNCE_MS = 300;

export function LodgingPicker({
  catalogApi,
  membership,
  value,
  onChange,
  onSelectPlace,
  selectedPlace,
  currentInactivePlace,
  disabled = false,
  error,
  placeType = "lodging",
  label,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  value: string;
  onChange: (placeId: string) => void;
  onSelectPlace?: (place: CatalogPlace | null) => void;
  selectedPlace?: CatalogPlace | null;
  currentInactivePlace?: CatalogPlace | null;
  disabled?: boolean;
  error?: string;
  placeType?: CatalogPlaceType;
  label?: string;
}) {
  const [searchText, setSearchText] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [searchedType, setSearchedType] = useState(placeType);
  // Reset while rendering so the new type is never requested with the previous page or search.
  if (searchedType !== placeType) {
    setSearchedType(placeType);
    setSearchText("");
    setCommittedQuery("");
    setPage(1);
  }
  const [knownById, setKnownById] = useState<Readonly<Record<string, CatalogPlace>>>({});
  const copy =
    placeType === "lodging" ? es.reservations.lodgingPicker : es.reservations.placePicker;
  const searchId = useId();
  const selectId = useId();
  const helpId = useId();
  const errorId = useId();

  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === committedQuery) return;
    const timer = window.setTimeout(() => {
      setCommittedQuery(trimmed);
      setPage(1);
    }, LODGING_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [committedQuery, searchText]);

  const lodgingsQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "reservations",
      "active-lodging-picker",
      placeType,
      committedQuery,
      page,
    ),
    queryFn: ({ signal }) =>
      catalogApi.listPlaces(
        membership,
        {
          type: placeType,
          active: "true",
          ...(committedQuery ? { q: committedQuery } : {}),
          page,
        },
        signal,
      ),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey.at(-3) === placeType ? previous : undefined,
  });

  const hasMultiplePages = page > 1 || Boolean(lodgingsQuery.data?.has_more);
  const activeLodgings = (lodgingsQuery.data?.data ?? []).filter((place) => place.active);

  const preResolvedSelected = value
    ? (activeLodgings.find((place) => place.id === value) ??
      (selectedPlace?.id === value ? selectedPlace : undefined) ??
      (currentInactivePlace?.id === value ? currentInactivePlace : undefined) ??
      knownById[value])
    : undefined;

  const fallbackPlaceQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "place-detail", value),
    queryFn: ({ signal }) => catalogApi.getPlace(membership, value, signal),
    enabled: Boolean(value && !preResolvedSelected && !lodgingsQuery.isPending),
  });

  const resolvedSelected = value
    ? (preResolvedSelected ??
      (fallbackPlaceQuery.data?.id === value ? fallbackPlaceQuery.data : undefined))
    : undefined;

  useEffect(() => {
    const incoming: CatalogPlace[] = [];
    if (lodgingsQuery.data?.data) {
      incoming.push(...lodgingsQuery.data.data);
    }
    if (selectedPlace) {
      incoming.push(selectedPlace);
    }
    if (currentInactivePlace) {
      incoming.push(currentInactivePlace);
    }
    if (fallbackPlaceQuery.data) {
      incoming.push(fallbackPlaceQuery.data);
    }
    if (incoming.length === 0) return;
    setKnownById((prev) => {
      let changed = false;
      const next: Record<string, CatalogPlace> = { ...prev };
      for (const place of incoming) {
        const existing = next[place.id];
        if (
          !existing ||
          existing.revision !== place.revision ||
          existing.active !== place.active ||
          existing.name !== place.name
        ) {
          next[place.id] = place;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentInactivePlace, fallbackPlaceQuery.data, lodgingsQuery.data, selectedPlace]);

  useEffect(() => {
    if (resolvedSelected && onSelectPlace) {
      onSelectPlace(resolvedSelected);
    }
  }, [onSelectPlace, resolvedSelected]);

  const options =
    resolvedSelected && !activeLodgings.some((place) => place.id === resolvedSelected.id)
      ? [resolvedSelected, ...activeLodgings]
      : activeLodgings;

  function handleSelectChange(nextId: string) {
    const match = options.find((place) => place.id === nextId) ?? null;
    if (match) {
      setKnownById((prev) => ({ ...prev, [match.id]: match }));
    }
    onChange(nextId);
    onSelectPlace?.(match);
  }

  return (
    <div className="zone-picker">
      <div className="zone-picker-search">
        <div className="zone-picker-search-field">
          <label htmlFor={searchId}>{copy.searchLabel}</label>
          <div className="zone-picker-search-row">
            <Input
              id={searchId}
              type="search"
              value={searchText}
              disabled={disabled}
              placeholder={copy.searchPlaceholder}
              onChange={(event) => {
                setSearchText(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                }
              }}
            />
            {searchText && (
              <Button
                disabled={disabled}
                aria-label={es.patterns.filters.clear}
                onClick={() => {
                  setSearchText("");
                  setCommittedQuery("");
                  setPage(1);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>
      </div>

      <div className="zone-picker-select-field">
        <label htmlFor={selectId}>
          {label ??
            (placeType === "lodging"
              ? es.reservations.lodgingPicker.selectLabel
              : es.reservations.routes.destination)}
        </label>
        <select
          id={selectId}
          className="input"
          value={value}
          disabled={disabled || (lodgingsQuery.isPending && !lodgingsQuery.data)}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={[helpId, error ? errorId : ""].filter(Boolean).join(" ") || undefined}
          onChange={(event) => handleSelectChange(event.target.value)}
        >
          <option value="">{copy.emptyOption}</option>
          {value && !resolvedSelected && (
            <option value={value}>
              {fallbackPlaceQuery.isError
                ? es.catalog.rates.directoryUnavailableName
                : es.catalog.rates.directoryLoadingLabel}
            </option>
          )}
          {options.map((place) => (
            <option key={place.id} value={place.id}>
              {place.name}
              {!place.active ? ` (${es.catalog.places.statusInactive})` : ""}
            </option>
          ))}
        </select>

        {lodgingsQuery.isPending && (
          <p id={helpId} className="help" role="status">
            {copy.loading}
          </p>
        )}

        {lodgingsQuery.isError && (
          <div id={helpId} className="zone-picker-error" role="alert">
            <span>{copy.error}</span>
            <Button onClick={() => void lodgingsQuery.refetch()}>{es.catalog.actions.retry}</Button>
          </div>
        )}

        {!lodgingsQuery.isPending && !lodgingsQuery.isError && activeLodgings.length === 0 && (
          <p id={helpId} className="help" role="status">
            {copy.empty}
          </p>
        )}

        {!lodgingsQuery.isPending &&
          !lodgingsQuery.isError &&
          activeLodgings.length > 0 &&
          hasMultiplePages && (
            <p id={helpId} className="help">
              {copy.pageInfo(lodgingsQuery.data?.page ?? page)}
            </p>
          )}

        {error && (
          <p id={errorId} className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>

      {hasMultiplePages && (
        <div className="actions zone-picker-pagination">
          <Button
            disabled={disabled || lodgingsQuery.isFetching || page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft aria-hidden="true" />
            {es.catalog.places.zonePickerPrev}
          </Button>
          <Button
            disabled={disabled || lodgingsQuery.isFetching || !lodgingsQuery.data?.has_more}
            onClick={() => setPage((current) => current + 1)}
          >
            {es.catalog.places.zonePickerNext}
            <ChevronRight aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
