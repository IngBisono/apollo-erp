import { type ComponentProps, useId } from "react";

/** A choice with its label and its error, as `FormField` for what is typed. */
export function SelectField({
  label,
  options,
  error,
  id,
  ...props
}: ComponentProps<"select"> & {
  label: string;
  options: readonly { value: string; label: string }[];
  error?: string;
}) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  return (
    <>
      <label htmlFor={selectId}>{label}</label>
      <select
        {...props}
        id={selectId}
        className="input"
        aria-invalid={error ? "true" : undefined}
        aria-describedby={error ? `${selectId}-error` : undefined}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {error && (
        <p id={`${selectId}-error`} className="field-error">
          {error}
        </p>
      )}
    </>
  );
}
