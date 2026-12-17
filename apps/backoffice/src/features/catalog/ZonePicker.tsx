import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { CatalogApi, CatalogZone } from "../../api/catalog-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";

const ZONE_SEARCH_DEBOUNCE_MS = 300;

export function ZonePicker({
  catalogApi,
  membership,
  value,
  onChange,
  onSelectZone,
  allowEmpty = false,
  selectedZone,
  currentInactiveZone,
  disabled = false,
  error,
}: {
  catalogApi: CatalogApi;
  membership: Membership;
  value: string;
  onChange: (zoneId: string) => void;
  onSelectZone?: (zone: CatalogZone | null) => void;
  allowEmpty?: boolean;
  selectedZone?: CatalogZone | null;
  currentInactiveZone?: CatalogZone | null;
  disabled?: boolean;
  error?: string;
}) {
  const [searchText, setSearchText] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [knownById, setKnownById] = useState<Readonly<Record<string, CatalogZone>>>({});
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
    }, ZONE_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [committedQuery, searchText]);

  const zonesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "active-zone-picker", committedQuery, page),
    queryFn: ({ signal }) =>
      catalogApi.listZones(
        membership,
        {
          active: "true",
          ...(committedQuery ? { q: committedQuery } : {}),
          page,
        },
        signal,
      ),
    placeholderData: keepPreviousData,
  });

  const hasMultiplePages = page > 1 || Boolean(zonesQuery.data?.has_more);

  const activeZones = (zonesQuery.data?.data ?? []).filter((zone) => zone.active);

  const preResolvedSelected = value
    ? (activeZones.find((zone) => zone.id === value) ??
      (selectedZone?.id === value ? selectedZone : undefined) ??
      (currentInactiveZone?.id === value ? currentInactiveZone : undefined) ??
      knownById[value])
    : undefined;

  const fallbackZoneQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "zone-detail", value),
    queryFn: ({ signal }) => catalogApi.getZone(membership, value, signal),
    enabled: Boolean(value && !preResolvedSelected && !zonesQuery.isPending),
  });

  const resolvedSelected = value
    ? (preResolvedSelected ??
      (fallbackZoneQuery.data?.id === value ? fallbackZoneQuery.data : undefined))
    : undefined;

  useEffect(() => {
    const incoming: CatalogZone[] = [];
    if (zonesQuery.data?.data) {
      incoming.push(...zonesQuery.data.data);
    }
    if (selectedZone) {
      incoming.push(selectedZone);
    }
    if (currentInactiveZone) {
      incoming.push(currentInactiveZone);
    }
    if (fallbackZoneQuery.data) {
      incoming.push(fallbackZoneQuery.data);
    }
    if (incoming.length === 0) return;
    setKnownById((prev) => {
      let changed = false;
      const next: Record<string, CatalogZone> = { ...prev };
      for (const zone of incoming) {
        const existing = next[zone.id];
        if (
          !existing ||
          existing.revision !== zone.revision ||
          existing.active !== zone.active ||
          existing.name !== zone.name
        ) {
          next[zone.id] = zone;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [currentInactiveZone, fallbackZoneQuery.data, selectedZone, zonesQuery.data]);

  const options =
    resolvedSelected && !activeZones.some((zone) => zone.id === resolvedSelected.id)
      ? [resolvedSelected, ...activeZones]
      : activeZones;

  function handleSelectChange(nextId: string) {
    const match = options.find((zone) => zone.id === nextId) ?? null;
    if (match) {
      setKnownById((prev) => ({ ...prev, [match.id]: match }));
    }
    onChange(nextId);
    onSelectZone?.(match);
  }

  return (
    <div className="zone-picker">
      {currentInactiveZone && !currentInactiveZone.active && (
        <p className="status lab-notice" role="status">
          {es.catalog.places.inactiveCurrentZoneNotice(
            `${currentInactiveZone.code} · ${currentInactiveZone.name}`,
          )}
        </p>
      )}

      <div className="zone-picker-search">
        <div className="zone-picker-search-field">
          <label htmlFor={searchId}>{es.catalog.places.zonePickerSearchLabel}</label>
          <div className="zone-picker-search-row">
            <Input
              id={searchId}
              type="search"
              value={searchText}
              disabled={disabled}
              placeholder={es.catalog.places.zonePickerSearchPlaceholder}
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
        <label htmlFor={selectId}>{es.catalog.places.zonePickerSelectLabel}</label>
        <select
          id={selectId}
          className="input"
          value={value}
          disabled={disabled || (zonesQuery.isPending && !zonesQuery.data)}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={[helpId, error ? errorId : ""].filter(Boolean).join(" ") || undefined}
          onChange={(event) => handleSelectChange(event.target.value)}
        >
          <option value="">
            {allowEmpty
              ? es.catalog.places.zonePickerNoneSelected
              : es.catalog.places.zonePickerEmptyOption}
          </option>
          {value && !resolvedSelected && (
            <option value={value}>
              {fallbackZoneQuery.isError
                ? es.catalog.rates.directoryUnavailableName
                : es.catalog.rates.directoryLoadingLabel}
            </option>
          )}
          {options.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {zone.code} · {zone.name}
              {!zone.active ? ` (${es.catalog.zones.statusInactive})` : ""}
            </option>
          ))}
        </select>

        {zonesQuery.isPending && (
          <p id={helpId} className="help" role="status">
            {es.catalog.places.zonePickerLoading}
          </p>
        )}

        {zonesQuery.isError && (
          <div id={helpId} className="zone-picker-error" role="alert">
            <span>{es.catalog.places.zonePickerError}</span>
            <Button onClick={() => void zonesQuery.refetch()}>{es.catalog.actions.retry}</Button>
          </div>
        )}

        {!zonesQuery.isPending && !zonesQuery.isError && activeZones.length === 0 && (
          <p id={helpId} className="help" role="status">
            {es.catalog.places.zonePickerEmpty}
          </p>
        )}

        {!zonesQuery.isPending &&
          !zonesQuery.isError &&
          activeZones.length > 0 &&
          hasMultiplePages && (
            <p id={helpId} className="help">
              {es.catalog.places.zonePickerPageInfo(zonesQuery.data?.page ?? page)}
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
            disabled={disabled || zonesQuery.isFetching || page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft aria-hidden="true" />
            {es.catalog.places.zonePickerPrev}
          </Button>
          <Button
            disabled={disabled || zonesQuery.isFetching || !zonesQuery.data?.has_more}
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
