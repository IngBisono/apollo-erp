import { useCallback, useState } from "react";
import {
  type DefaultValues,
  type FieldValues,
  type Path,
  type SubmitHandler,
  useForm,
} from "react-hook-form";
import { es } from "../i18n/es";
import { useIdempotentCommand } from "../lib/idempotency";
import {
  ApiRequestError,
  applyServerValidationErrors,
  isRevisionConflictError,
} from "../lib/server-errors";

export type ConflictState = {
  expectedRevision?: number;
  currentRevision?: number;
  message: string;
};

export function useServerValidatedForm<
  TFieldValues extends FieldValues,
  TResult = unknown,
>(options: {
  defaultValues: DefaultValues<TFieldValues>;
  allowedFields?: ReadonlySet<Path<TFieldValues>>;
  expectedRevision?: number;
  onSubmitCommand: (values: TFieldValues, operationId: string) => Promise<TResult>;
  onSuccess?: (result: TResult, values: TFieldValues) => void;
}) {
  const { defaultValues, allowedFields, expectedRevision, onSubmitCommand, onSuccess } = options;

  const form = useForm<TFieldValues>({ defaultValues });
  const [rootErrors, setRootErrors] = useState<string[]>([]);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [lastOperationId, setLastOperationId] = useState<string | null>(null);

  const command = useIdempotentCommand<TFieldValues, TResult>(onSubmitCommand);

  const handleValidSubmit: SubmitHandler<TFieldValues> = useCallback(
    async (values) => {
      form.clearErrors();
      setRootErrors([]);
      setConflict(null);

      try {
        const { result, operationId } = await command.submit(values);
        setLastOperationId(operationId);
        onSuccess?.(result, values);
      } catch (error) {
        if (isRevisionConflictError(error)) {
          // Keep current form values untouched so the user never loses what they typed.
          setConflict({
            expectedRevision,
            currentRevision: error.currentRevision,
            message: error.message,
          });
          return;
        }
        if (error instanceof ApiRequestError && error.fieldErrors) {
          const unmapped = applyServerValidationErrors(
            form.setError,
            error.fieldErrors,
            allowedFields,
          );
          if (unmapped.length > 0) {
            setRootErrors(unmapped);
          } else if (Object.keys(error.fieldErrors).length === 0) {
            setRootErrors([error.message]);
          }
          return;
        }
        if (error instanceof Error && error.message.trim()) {
          setRootErrors([error.message]);
          return;
        }
        setRootErrors([es.patterns.form.validationSummary]);
      }
    },
    [allowedFields, command, expectedRevision, form, onSuccess],
  );

  const dismissConflict = useCallback(() => setConflict(null), []);

  return {
    form,
    onSubmit: form.handleSubmit(handleValidSubmit),
    pending: command.pending,
    uncertain: command.uncertain,
    isUncertainFor: command.isUncertainFor,
    resetIdempotency: command.reset,
    rootErrors,
    conflict,
    dismissConflict,
    lastOperationId,
  };
}

export function FormErrorSummary({ errors }: { errors: readonly string[] }) {
  if (errors.length === 0) return null;
  return (
    <div role="alert" className="error form-error-summary">
      {errors.map((message) => (
        <p key={message}>{message}</p>
      ))}
    </div>
  );
}
