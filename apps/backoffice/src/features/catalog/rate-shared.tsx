import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useCallback, useId } from "react";
import type { Membership } from "../../api/identity-response";
import { loadAgenciesDirectory, type PartiesApi } from "../../api/parties-api";
import { scopedQueryKey } from "../../app/query-client";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { Input } from "../../components/Input";
import { es } from "../../i18n/es";
import { isValidCalendarDate, todayInSantoDomingo } from "./catalog-format";
import {
  type AgeAmountKind,
  type AgeAmounts,
  type AgeAmountsDraft,
  formatAgeAmount,
} from "./rates-helpers";

const AGE_KINDS: readonly AgeAmountKind[] = ["undeclared", "free", "amount"];

export function useAgencyNames(partiesApi: PartiesApi, membership: Membership) {
  const query = useQuery({
    queryKey: scopedQueryKey(membership, "catalog", "agencies-directory"),
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
  });
  const byId = query.data?.byId;
  const resolveAgencyName = useCallback(
    (agencyId: string | null) => {
      if (!agencyId) return es.catalog.rates.generalAgency;
      const agency = byId?.get(agencyId);
      if (agency) {
        const base = agency.name ?? es.catalog.rates.directoryUnavailableName;
        if (!agency.active) return `${base} (${es.catalog.agencies.statusInactive})`;
        if (!agency.available) return `${base} (${es.catalog.parties.unavailableBadge})`;
        return base;
      }
      return query.isPending
        ? es.catalog.rates.directoryLoadingLabel
        : es.catalog.rates.directoryUnavailableName;
    },
    [byId, query.isPending],
  );
  return { query, resolveAgencyName };
}

export function RateOverlapBanner<TRate>({
  membership,
  resource = "rates",
  existingId,
  initialRate = null,
  fetchExisting,
  describe,
  onOpenExisting,
}: {
  membership: Membership;
  resource?: "rates" | "supplier-rates";
  existingId: string;
  initialRate?: TRate | null;
  fetchExisting: (id: string, signal?: AbortSignal) => Promise<TRate>;
  describe: (rate: TRate) => string;
  onOpenExisting: (id: string) => void;
}) {
  const overlapQuery = useQuery({
    queryKey: scopedQueryKey(membership, resource, "overlap-detail", existingId),
    queryFn: ({ signal }) => fetchExisting(existingId, signal),
  });
  const existingRate = overlapQuery.data ?? initialRate;

  return (
    <div className="conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <div>
          <p>
            <strong>{es.catalog.rates.overlapBannerTitle}</strong>
          </p>
          {overlapQuery.isPending && !existingRate ? (
            <p className="muted">{es.catalog.rates.overlapBannerLoading}</p>
          ) : existingRate ? (
            <p>{describe(existingRate)}</p>
          ) : (
            <p className="muted">{es.catalog.rates.overlapBannerFallback}</p>
          )}
        </div>
      </div>
      <div className="actions">
        <Button onClick={() => onOpenExisting(existingId)}>
          <ExternalLink aria-hidden="true" />
          {es.catalog.rates.openOverlappingRate}
        </Button>
      </div>
    </div>
  );
}

/** Child and infant prices of a rate charged per person. */
export function AgeAmountFields({
  value,
  errors,
  onChange,
  disabled,
}: {
  value: AgeAmountsDraft;
  errors: { child_amount?: string; infant_amount?: string };
  onChange: (patch: Partial<AgeAmountsDraft>) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const copy = es.catalog.rates.age;
  return (
    <fieldset className="excursion-subfield" disabled={disabled} aria-describedby={`${id}-help`}>
      <legend>{copy.legend}</legend>
      <p id={`${id}-help`} className="help">
        {copy.help}
      </p>
      <div className="excursion-form-grid">
        {(["child", "infant"] as const).map((age) => (
          <div key={age}>
            <div className="field-block">
              <label htmlFor={`${id}-${age}`}>{copy[`${age}Kind`]}</label>
              <select
                id={`${id}-${age}`}
                className="input"
                value={value[`${age}_kind`]}
                onChange={(event) =>
                  onChange({ [`${age}_kind`]: event.target.value as AgeAmountKind })
                }
              >
                {AGE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {copy.kinds[kind]}
                  </option>
                ))}
              </select>
            </div>
            {value[`${age}_kind`] === "amount" && (
              <div className="field-block">
                <FormField
                  label={copy[`${age}Amount`]}
                  required
                  inputMode="decimal"
                  className="amount-input"
                  value={value[`${age}_amount`]}
                  error={errors[`${age}_amount`]}
                  onChange={(event) => onChange({ [`${age}_amount`]: event.target.value })}
                />
              </div>
            )}
          </div>
        ))}
      </div>
    </fieldset>
  );
}

/** Child and infant lines under the adult price in the rate lists. */
export function AgeAmountLines({ rate }: { rate: AgeAmounts & { currency: string } }) {
  const copy = es.catalog.rates.age;
  return (
    <>
      <span className="help">
        {copy.childInline(formatAgeAmount(rate.child_amount, rate.currency))}
      </span>
      <span className="help">
        {copy.infantInline(formatAgeAmount(rate.infant_amount, rate.currency))}
      </span>
    </>
  );
}

export function RateStatusBadge({ active }: { active: boolean }) {
  return (
    <span className={active ? "badge badge-active" : "badge badge-inactive"}>
      {active ? es.catalog.rates.statusActive : es.catalog.rates.statusInactive}
    </span>
  );
}

export function RateValidOnFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (date: string) => void;
}) {
  const id = useId();
  return (
    <div className="filter-field filter-date">
      <label htmlFor={id}>{es.catalog.rates.fields.valid_on}</label>
      <div className="filter-date-row">
        <Input
          id={id}
          type="date"
          value={value}
          onChange={(event) =>
            onChange(isValidCalendarDate(event.target.value) ? event.target.value : "")
          }
        />
        <Button onClick={() => onChange(todayInSantoDomingo())}>
          {es.catalog.rates.applyTodayFilter}
        </Button>
        {value && <Button onClick={() => onChange("")}>{es.catalog.rates.clearDateFilter}</Button>}
      </div>
    </div>
  );
}
