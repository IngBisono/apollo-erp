import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { Membership } from "../../api/identity-response";
import type { PartiesApi, PartyAgencyRead } from "../../api/parties-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";

const AGENCY_SEARCH_DEBOUNCE_MS = 300;

export function AgencyPicker({
  partiesApi,
  membership,
  value,
  onChange,
  emptyLabel = es.catalog.rates.generalAgencyOption,
  currentInactiveAgency,
  disabled = false,
  error,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  value: string;
  onChange: (agencyId: string) => void;
  emptyLabel?: string;
  currentInactiveAgency?: PartyAgencyRead | null;
  disabled?: boolean;
  error?: string;
}) {
  const [searchText, setSearchText] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selectedSnapshot, setSelectedSnapshot] = useState<PartyAgencyRead | null>(null);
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
    }, AGENCY_SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [committedQuery, searchText]);

  const agenciesQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "active-agency-picker", committedQuery, page),
    queryFn: ({ signal }) =>
      partiesApi.listAgencies(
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

  const hasMultiplePages = page > 1 || Boolean(agenciesQuery.data?.has_more);
  const activeAgencies = (agenciesQuery.data?.data ?? []).filter((agency) => agency.available);

  const withSelectedActive =
    value &&
    selectedSnapshot &&
    selectedSnapshot.id === value &&
    selectedSnapshot.available &&
    !activeAgencies.some((agency) => agency.id === value)
      ? [selectedSnapshot, ...activeAgencies]
      : activeAgencies;

  const isCurrentUnavailable =
    currentInactiveAgency != null &&
    (!currentInactiveAgency.active || !currentInactiveAgency.available);

  const options =
    currentInactiveAgency &&
    isCurrentUnavailable &&
    value === currentInactiveAgency.id &&
    !withSelectedActive.some((agency) => agency.id === currentInactiveAgency.id)
      ? [currentInactiveAgency, ...withSelectedActive]
      : withSelectedActive;

  function formatAgencyOptionLabel(agency: PartyAgencyRead): string {
    const baseName = agency.name ?? agency.id;
    if (!agency.active) {
      return `${baseName} (${es.catalog.agencies.statusInactive})`;
    }
    if (!agency.available) {
      return `${baseName} (${es.catalog.parties.unavailableBadge})`;
    }
    return baseName;
  }

  function handleSelectChange(nextId: string) {
    const match = options.find((agency) => agency.id === nextId) ?? null;
    setSelectedSnapshot(match);
    onChange(nextId);
  }

  return (
    <div className="zone-picker">
      {currentInactiveAgency && isCurrentUnavailable && value === currentInactiveAgency.id && (
        <p className="status lab-notice" role="status">
          {es.catalog.rates.inactiveAgencyNotice(
            currentInactiveAgency.name ?? currentInactiveAgency.id,
            !currentInactiveAgency.active
              ? es.catalog.agencies.statusInactive
              : es.catalog.parties.unavailableBadge,
          )}
        </p>
      )}

      <div className="zone-picker-search">
        <div className="zone-picker-search-field">
          <label htmlFor={searchId}>{es.catalog.rates.agencyPickerSearchLabel}</label>
          <div className="zone-picker-search-row">
            <Input
              id={searchId}
              type="search"
              value={searchText}
              disabled={disabled}
              placeholder={es.catalog.rates.agencyPickerSearchPlaceholder}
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
        <label htmlFor={selectId}>{es.catalog.rates.agencyPickerSelectLabel}</label>
        <select
          id={selectId}
          className="input"
          value={value}
          disabled={disabled || (agenciesQuery.isPending && !agenciesQuery.data)}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={[helpId, error ? errorId : ""].filter(Boolean).join(" ") || undefined}
          onChange={(event) => handleSelectChange(event.target.value)}
        >
          <option value="">{emptyLabel}</option>
          {options.map((agency) => (
            <option key={agency.id} value={agency.id}>
              {formatAgencyOptionLabel(agency)}
            </option>
          ))}
        </select>

        {agenciesQuery.isPending && (
          <p id={helpId} className="help" role="status">
            {es.catalog.rates.agencyPickerLoading}
          </p>
        )}

        {agenciesQuery.isError && (
          <div id={helpId} className="zone-picker-error" role="alert">
            <span>{es.catalog.rates.agencyPickerError}</span>
            <Button onClick={() => void agenciesQuery.refetch()}>{es.catalog.actions.retry}</Button>
          </div>
        )}

        {!agenciesQuery.isPending && !agenciesQuery.isError && activeAgencies.length === 0 && (
          <p id={helpId} className="help" role="status">
            {es.catalog.rates.agencyPickerEmpty}
          </p>
        )}

        {!agenciesQuery.isPending &&
          !agenciesQuery.isError &&
          activeAgencies.length > 0 &&
          hasMultiplePages && (
            <p id={helpId} className="help">
              {es.catalog.rates.agencyPickerPageInfo(agenciesQuery.data?.page ?? page)}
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
            disabled={disabled || agenciesQuery.isFetching || page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft aria-hidden="true" />
            {es.catalog.places.zonePickerPrev}
          </Button>
          <Button
            disabled={disabled || agenciesQuery.isFetching || !agenciesQuery.data?.has_more}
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
