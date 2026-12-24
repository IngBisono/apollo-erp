import { Search, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";
import { es } from "../i18n/es";
import { countActiveFilters, defaultUrlListFilters, type UrlListFilters } from "../lib/url-filters";
import { Button } from "./Button";
import { Input } from "./Input";

export type FilterStatusOption = {
  value: string;
  label: string;
};

export type FilterSelectConfig = {
  key: string;
  label: string;
  value: string;
  defaultValue?: string;
  disabled?: boolean;
  options: readonly FilterStatusOption[];
  onChange: (value: string) => void;
};

type Props = {
  values: UrlListFilters;
  onChange: (next: UrlListFilters) => void;
  statusOptions?: readonly FilterStatusOption[];
  searchLabel?: string;
  searchPlaceholder?: string;
  searchMaxLength?: number;
  hideSearch?: boolean;
  statusLabel?: string;
  extraSelects?: readonly FilterSelectConfig[];
  extraFields?: React.ReactNode;
  extraActiveCount?: number;
  activeSummary?: (count: number) => string;
  onClearAll?: () => void;
  disabled?: boolean;
};

export function FilterBar({
  values,
  onChange,
  statusOptions = [
    { value: "all", label: es.patterns.filters.statusAll },
    { value: "active", label: es.patterns.filters.statusActive },
    { value: "inactive", label: es.patterns.filters.statusInactive },
  ],
  searchLabel = es.patterns.filters.searchLabel,
  searchPlaceholder = es.patterns.filters.searchPlaceholder,
  searchMaxLength = 100,
  hideSearch = false,
  statusLabel = es.patterns.filters.statusLabel,
  extraSelects = [],
  extraFields,
  extraActiveCount: externalActiveCount = 0,
  activeSummary = es.patterns.filters.activeSummary,
  onClearAll,
  disabled = false,
}: Props) {
  const [draftQuery, setDraftQuery] = useState(values.q);
  const searchId = useId();
  const statusId = useId();

  useEffect(() => {
    setDraftQuery(values.q);
  }, [values.q]);

  const extraSelectActiveCount = extraSelects.reduce(
    (sum, item) => (item.value !== (item.defaultValue ?? "all") ? sum + 1 : sum),
    0,
  );
  const activeCount = countActiveFilters(values) + extraSelectActiveCount + externalActiveCount;

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onChange({
      ...values,
      q: hideSearch ? "" : draftQuery.trim(),
      page: 1,
    });
  }

  function changeStatus(nextStatus: string) {
    onChange({
      ...values,
      q: hideSearch ? "" : draftQuery.trim(),
      status: nextStatus,
      page: 1,
    });
  }

  function clearFilters() {
    setDraftQuery("");
    if (onClearAll) {
      onClearAll();
      return;
    }
    onChange({ ...defaultUrlListFilters });
  }

  return (
    <form className="filter-bar" aria-label={es.patterns.filters.ariaLabel} onSubmit={submitSearch}>
      <fieldset className="filter-bar-fields" disabled={disabled}>
        <legend className="sr-only">{es.patterns.filters.ariaLabel}</legend>
        {!hideSearch && (
          <div className="filter-field filter-search">
            <label htmlFor={searchId}>{searchLabel}</label>
            <Input
              id={searchId}
              type="search"
              value={draftQuery}
              placeholder={searchPlaceholder}
              maxLength={searchMaxLength}
              onChange={(event) => setDraftQuery(event.target.value)}
            />
          </div>
        )}
        <div className="filter-field filter-status">
          <label htmlFor={statusId}>{statusLabel}</label>
          <select
            id={statusId}
            className="input"
            value={values.status}
            onChange={(event) => changeStatus(event.target.value)}
          >
            {statusOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        {extraSelects.map((selectConfig) => {
          const selectId = `${statusId}-${selectConfig.key}`;
          return (
            <div key={selectConfig.key} className="filter-field filter-status">
              <label htmlFor={selectId}>{selectConfig.label}</label>
              <select
                id={selectId}
                className="input"
                value={selectConfig.value}
                disabled={selectConfig.disabled}
                onChange={(event) => selectConfig.onChange(event.target.value)}
              >
                {selectConfig.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        {extraFields}
        <div className="filter-actions">
          <Button type="submit" variant="primary">
            <Search aria-hidden="true" />
            {es.patterns.filters.apply}
          </Button>
          {activeCount > 0 && (
            <Button onClick={clearFilters}>
              <X aria-hidden="true" />
              {es.patterns.filters.clear}
            </Button>
          )}
        </div>
      </fieldset>
      {activeCount > 0 && (
        <p className="help filter-summary" role="status">
          {activeSummary(activeCount)}
        </p>
      )}
    </form>
  );
}
