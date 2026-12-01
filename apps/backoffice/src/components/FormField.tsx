import { type ComponentProps, useId } from "react";
import { Input } from "./Input";

type Props = ComponentProps<"input"> & { label: string; hint?: string; error?: string };

export function FormField({
  label,
  hint,
  error,
  id,
  required,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  ...props
}: Props) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const descriptions = [describedBy, hint && `${inputId}-hint`, error && `${inputId}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <>
      <label htmlFor={inputId}>{label}</label>
      <Input
        {...props}
        id={inputId}
        required={required}
        aria-describedby={descriptions || undefined}
        aria-invalid={error ? true : invalid}
      />
      {hint && (
        <p id={`${inputId}-hint`} className="help">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${inputId}-error`} className="field-error">
          {error}
        </p>
      )}
    </>
  );
}
