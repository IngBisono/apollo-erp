import { type ReactNode, useId } from "react";
import type { SupplierRateKind } from "../../api/supplier-rates-api";
import { FormField } from "../../components/FormField";
import { es } from "../../i18n/es";
import { AGES, type AgeDraft, agesWithoutAmount } from "./supplier-rate-model";
import { offersService, type SupplierRateDirectories } from "./use-supplier-rate-directories";

const copy = es.catalog.supplierRates;

export type RateOption = { value: string; label: string };

export function RateSelect({
  label,
  value,
  options,
  emptyLabel,
  hint,
  error,
  required,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly RateOption[];
  emptyLabel?: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        className="input"
        required={required}
        value={value}
        aria-invalid={error ? "true" : undefined}
        aria-describedby={describedBy || undefined}
        onChange={(event) => onChange(event.target.value)}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {hint && (
        <p id={`${id}-hint`} className="help">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="field-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Current choice first when it is no longer offered, so a retired reference stays readable. */
export function withCurrent(
  options: readonly RateOption[],
  current: string,
  resolve: (id: string) => string,
): readonly RateOption[] {
  return !current || options.some((option) => option.value === current)
    ? options
    : [{ value: current, label: resolve(current) }, ...options];
}

export function SupplierSelect({
  kind,
  directories,
  value,
  error,
  onChange,
}: {
  kind: SupplierRateKind;
  directories: SupplierRateDirectories;
  value: string;
  error?: string;
  onChange: (id: string) => void;
}) {
  const { suppliers, names } = directories;
  const offered = (suppliers?.suppliers ?? [])
    .filter((supplier) => offersService(supplier, kind))
    .map((supplier) => ({ value: supplier.id, label: names.supplier(supplier.id) }));
  return (
    <RateSelect
      label={copy.fields.supplier_id}
      required
      value={value}
      emptyLabel={suppliers ? copy.supplierEmptyOption : es.catalog.rates.directoryLoadingLabel}
      options={withCurrent(offered, value, names.supplier)}
      hint={suppliers && offered.length === 0 ? copy.supplierNone : copy.supplierHint[kind]}
      error={error}
      onChange={onChange}
    />
  );
}

/** Optional amounts: empty is "not agreed", and the form says what that means for the services. */
export function AgreedAgeFields({
  value,
  errors,
  disabled,
  onChange,
}: {
  value: AgeDraft;
  errors: { child_amount?: string; infant_amount?: string };
  disabled?: boolean;
  onChange: (patch: Partial<AgeDraft>) => void;
}) {
  const id = useId();
  const missing = agesWithoutAmount(value);
  return (
    <fieldset className="excursion-subfield" disabled={disabled} aria-describedby={`${id}-help`}>
      <legend>{copy.age.legend}</legend>
      <p id={`${id}-help`} className="help">
        {copy.age.hint}
      </p>
      <div className="excursion-form-grid">
        {AGES.map((age) => (
          <div key={age} className="field-block">
            <FormField
              label={copy.age[age]}
              inputMode="decimal"
              className="amount-input"
              placeholder={copy.age.notAgreed}
              value={value[`${age}_amount`]}
              error={errors[`${age}_amount`]}
              onChange={(event) => onChange({ [`${age}_amount`]: event.target.value })}
            />
          </div>
        ))}
      </div>
      <p className={missing ? "status lab-notice" : "sr-only"} role="status">
        {missing ? copy.age.warning(missing) : ""}
      </p>
    </fieldset>
  );
}
