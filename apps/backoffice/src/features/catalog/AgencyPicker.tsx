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

export type AgencyPickerRef = Pick<PartyAgencyRead, "id" | "name" | "active" | "available">;

export function AgencyPicker({
  partiesApi,
  membership,
  value,
  onChange,
  emptyLabel = es.catalog.rates.generalAgencyOption,
  selectedAgency,
  currentInactiveAgency,
  disabled = false,
  error,
}: {
  partiesApi: PartiesApi;
  membership: Membership;
  value: string;
  onChange: (agencyId: string) => void;
  emptyLabel?: string;
  selectedAgency?: AgencyPickerRef | null;
  currentInactiveAgency?: AgencyPickerRef | null;
  disabled?: boolean;
  error?: string;
}) {
  const [searchText, setSearchText] = useState("");
  const [committedQuery, setCommittedQuery] = useState("");
  const [page, setPage] = useState(1);
  const [knownById, setKnownById] = useState<Readonly<Record<string, AgencyPickerRef>>>({});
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

  const preResolvedSelected = value
    ? (activeAgencies.find((agency) => agency.id === value) ??
      (selectedAgency?.id === value ? selectedAgency : undefined) ??
      (currentInactiveAgency?.id === value ? currentInactiveAgency : undefined) ??
      knownById[value])
    : undefined;

  const fallbackAgencyQuery = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agency-detail", value),
    queryFn: ({ signal }) => partiesApi.getAgency(membership, value, signal),
    enabled: Boolean(value && !preResolvedSelected && !agenciesQuery.isPending),
  });

  const resolvedSelected = value
    ? (preResolvedSelected ??
      (fallbackAgencyQuery.data?.id === value ? fallbackAgencyQuery.data : undefined))
    : undefined;

  useEffect(() => {
    const incoming: AgencyPickerRef[] = [];
    if (agenciesQuery.data?.data) {
      incoming.push(...agenciesQuery.data.data);
    }
    if (selectedAgency) {
      incoming.push(selectedAgency);
    }
    if (currentInactiveAgency) {
      incoming.push(currentInactiveAgency);
    }
    if (fallbackAgencyQuery.data) {
      incoming.push(fallbackAgencyQuery.data);
    }
    if (incoming.length === 0) return;
    setKnownById((prev) => {
      let changed = false;
      const next: Record<string, AgencyPickerRef> = { ...prev };
      for (const agency of incoming) {
        const existing = next[agency.id];
        if (
          !existing ||
          existing.name !== agency.name ||
          existing.active !== agency.active ||
          existing.available !== agency.available
        ) {
          next[agency.id] = {
            id: agency.id,
            name: agency.name,
            active: agency.active,
            available: agency.available,
          };
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [agenciesQuery.data, currentInactiveAgency, fallbackAgencyQuery.data, selectedAgency]);

  const isCurrentUnavailable =
    currentInactiveAgency != null &&
    (!currentInactiveAgency.active || !currentInactiveAgency.available);

  const options =
    resolvedSelected && !activeAgencies.some((agency) => agency.id === resolvedSelected.id)
      ? [resolvedSelected, ...activeAgencies]
      : activeAgencies;

  function formatAgencyOptionLabel(agency: AgencyPickerRef): string {
    const baseName = agency.name ?? es.catalog.rates.directoryUnavailableName;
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
    if (match) {
      setKnownById((prev) => ({ ...prev, [match.id]: match }));
    }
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
          {value && !resolvedSelected && (
            <option value={value}>
              {fallbackAgencyQuery.isError
                ? es.catalog.rates.directoryUnavailableName
                : es.catalog.rates.directoryLoadingLabel}
            </option>
          )}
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
