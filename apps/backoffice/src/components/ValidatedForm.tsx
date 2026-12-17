import { AlertTriangle, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import {
  type DefaultValues,
  type FieldValues,
  type Path,
  type SubmitHandler,
  useForm,
} from "react-hook-form";
import { es } from "../i18n/es";
import {
  type CommandSubmitOutcome,
  isUncertainWriteOutcome,
  useIdempotentCommand,
} from "../lib/idempotency";
import {
  ApiRequestError,
  applyServerValidationErrors,
  isRevisionConflictError,
} from "../lib/server-errors";
import { Button } from "./Button";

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

  const handleFailure = useCallback(
    (error: unknown, values: TFieldValues, commandUncertain: boolean) => {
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
          setRootErrors([error.message.trim() || es.patterns.form.validationSummary]);
        }
        return;
      }
      if (error instanceof ApiRequestError && error.status === 409) {
        setRootErrors([error.message.trim() || es.patterns.form.validationSummary]);
        return;
      }
      // Only suppress rootErrors when the idempotent command itself entered
      // uncertain state (so UncertainOperationBanner is shown); otherwise surface an error.
      if (commandUncertain && isUncertainWriteOutcome(error)) {
        return;
      }
      if (error instanceof Error && error.message.trim()) {
        setRootErrors([error.message]);
        return;
      }
      setRootErrors([es.patterns.form.validationSummary]);
      void values;
    },
    [allowedFields, expectedRevision, form.setError],
  );

  const handleValidSubmit: SubmitHandler<TFieldValues> = useCallback(
    async (values) => {
      form.clearErrors();
      setRootErrors([]);
      setConflict(null);

      let outcome: CommandSubmitOutcome<TFieldValues, TResult>;
      try {
        outcome = await command.submit(values);
      } catch (error) {
        handleFailure(error, values, command.isUncertainFor(values));
        return;
      }
      if (outcome.status === "blocked_by_uncertain" || outcome.status === "in_flight") {
        return;
      }
      setLastOperationId(outcome.operationId);
      try {
        onSuccess?.(outcome.result, values);
      } catch (error) {
        handleFailure(error, values, false);
      }
    },
    [command, form, handleFailure, onSuccess],
  );

  const retryOriginal = useCallback(async () => {
    form.clearErrors();
    setRootErrors([]);
    setConflict(null);
    const original = command.uncertainOriginalPayload;
    if (!original) return;
    let outcome: CommandSubmitOutcome<TFieldValues, TResult> | null;
    try {
      outcome = await command.retryOriginal();
    } catch (error) {
      handleFailure(error, original, command.isUncertainFor(original));
      return;
    }
    if (outcome && outcome.status === "succeeded") {
      setLastOperationId(outcome.operationId);
      try {
        onSuccess?.(outcome.result, original);
      } catch (error) {
        handleFailure(error, original, false);
      }
    }
  }, [command, form, handleFailure, onSuccess]);

  const dismissConflict = useCallback(() => setConflict(null), []);

  return {
    form,
    onSubmit: form.handleSubmit(handleValidSubmit),
    pending: command.pending,
    uncertain: command.uncertain,
    blockedByUncertain: command.blockedByUncertain,
    uncertainOriginalPayload: command.uncertainOriginalPayload,
    isUncertainFor: command.isUncertainFor,
    retryOriginal,
    discardUncertain: command.discardUncertain,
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

export function UncertainOperationBanner({
  blockedByEdit,
  pending,
  onRetryOriginal,
  onDiscard,
}: {
  blockedByEdit: boolean;
  pending?: boolean;
  onRetryOriginal: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="conflict-banner" role="alert">
      <div className="conflict-banner-body">
        <AlertTriangle aria-hidden="true" />
        <div>
          <p className="state-title">{es.patterns.form.uncertainTitle}</p>
          <p>
            {blockedByEdit
              ? es.patterns.form.uncertainBlockedEdit
              : es.patterns.form.uncertainDescription}
          </p>
        </div>
      </div>
      <div className="actions">
        <Button variant="primary" disabled={pending} onClick={onRetryOriginal}>
          <RefreshCw aria-hidden="true" />
          {es.patterns.form.uncertainRetryOriginal}
        </Button>
        <Button disabled={pending} onClick={onDiscard}>
          <Trash2 aria-hidden="true" />
          {es.patterns.form.uncertainDiscard}
        </Button>
      </div>
    </div>
  );
}
