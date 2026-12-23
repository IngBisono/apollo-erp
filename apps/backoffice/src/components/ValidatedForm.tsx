import { AlertTriangle, RefreshCw, Trash2 } from "lucide-react";
import { type BaseSyntheticEvent, type ReactNode, useCallback, useState } from "react";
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
  isCatalogDuplicateError,
  isPartyDuplicateError,
  isRateOverlapError,
  isRevisionConflictError,
} from "../lib/server-errors";
import { Button } from "./Button";
import { type ConflictFieldComparison, RevisionConflictBanner } from "./RevisionConflictBanner";

const INTERNAL_SUBMIT = Symbol("ValidatedFormSubmit");

export type ConflictState = {
  expectedRevision?: number;
  currentRevision?: number;
  message: string;
};

export function useServerValidatedForm<
  TFieldValues extends FieldValues,
  TResult = unknown,
  TCommandPayload = TFieldValues,
>(options: {
  defaultValues: DefaultValues<TFieldValues>;
  allowedFields?: ReadonlySet<Path<TFieldValues>>;
  fieldAliases?: Readonly<Record<string, Path<TFieldValues>>>;
  expectedRevision?: number;
  prepareCommandPayload?: (values: TFieldValues) => TCommandPayload;
  onSubmitCommand: (payload: TCommandPayload, operationId: string) => Promise<TResult>;
  onSuccess?: (result: TResult) => void;
}) {
  const {
    defaultValues,
    allowedFields,
    fieldAliases,
    expectedRevision,
    prepareCommandPayload,
    onSubmitCommand,
    onSuccess,
  } = options;

  const form = useForm<TFieldValues>({ defaultValues });
  const [rootErrors, setRootErrors] = useState<string[]>([]);
  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [duplicateExistingId, setDuplicateExistingId] = useState<string | null>(null);
  const [duplicateExistingPartnerId, setDuplicateExistingPartnerId] = useState<number | null>(null);
  const [rateOverlapExistingId, setRateOverlapExistingId] = useState<string | null>(null);
  const [lastOperationId, setLastOperationId] = useState<string | null>(null);

  const command = useIdempotentCommand<TCommandPayload, TResult>(onSubmitCommand);

  const handleFailure = useCallback(
    (error: unknown, commandUncertain: boolean) => {
      if (isCatalogDuplicateError(error)) {
        setDuplicateExistingId(error.existingId);
        return;
      }
      if (isPartyDuplicateError(error)) {
        setDuplicateExistingPartnerId(error.existingPartnerId);
        return;
      }
      if (isRateOverlapError(error)) {
        setRateOverlapExistingId(error.existingId);
        return;
      }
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
          fieldAliases,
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
    },
    [allowedFields, expectedRevision, fieldAliases, form.setError],
  );

  const handleValidSubmit: SubmitHandler<TFieldValues> = useCallback(
    async (values) => {
      form.clearErrors();
      setRootErrors([]);
      setConflict(null);
      setDuplicateExistingId(null);
      setDuplicateExistingPartnerId(null);
      setRateOverlapExistingId(null);

      let payload: TCommandPayload;
      try {
        payload = prepareCommandPayload
          ? prepareCommandPayload(values)
          : (values as unknown as TCommandPayload);
      } catch (error) {
        handleFailure(error, false);
        return;
      }

      let outcome: CommandSubmitOutcome<TCommandPayload, TResult>;
      try {
        outcome = await command.submit(payload);
      } catch (error) {
        handleFailure(error, command.isUncertainFor(payload));
        return;
      }
      if (outcome.status === "blocked_by_uncertain" || outcome.status === "in_flight") {
        return;
      }
      setLastOperationId(outcome.operationId);
      try {
        onSuccess?.(outcome.result);
      } catch (error) {
        handleFailure(error, false);
      }
    },
    [command, form, handleFailure, onSuccess, prepareCommandPayload],
  );

  const retryOriginal = useCallback(async () => {
    form.clearErrors();
    setRootErrors([]);
    setConflict(null);
    setDuplicateExistingId(null);
    setDuplicateExistingPartnerId(null);
    setRateOverlapExistingId(null);
    const original = command.uncertainOriginalPayload;
    if (!original) return;
    let outcome: CommandSubmitOutcome<TCommandPayload, TResult> | null;
    try {
      outcome = await command.retryOriginal();
    } catch (error) {
      handleFailure(error, command.isUncertainFor(original));
      return;
    }
    if (outcome && outcome.status === "succeeded") {
      setLastOperationId(outcome.operationId);
      try {
        onSuccess?.(outcome.result);
      } catch (error) {
        handleFailure(error, false);
      }
    }
  }, [command, form, handleFailure, onSuccess]);

  const dismissConflict = useCallback(() => setConflict(null), []);
  const clearDuplicate = useCallback(() => {
    setDuplicateExistingId(null);
    setDuplicateExistingPartnerId(null);
    setRateOverlapExistingId(null);
  }, []);
  const resetFeedback = useCallback(() => {
    setRootErrors([]);
    setConflict(null);
    setDuplicateExistingId(null);
    setDuplicateExistingPartnerId(null);
    setRateOverlapExistingId(null);
  }, []);

  const submitForm = useCallback(
    (event?: BaseSyntheticEvent) => {
      form.clearErrors();
      return form.handleSubmit(handleValidSubmit)(event);
    },
    [form, handleValidSubmit],
  );

  return {
    form,
    [INTERNAL_SUBMIT]: submitForm,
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
    duplicateExistingId,
    duplicateExistingPartnerId,
    rateOverlapExistingId,
    clearDuplicate,
    resetFeedback,
    lastOperationId,
  };
}

export type ServerValidatedFormController<
  TFieldValues extends FieldValues = FieldValues,
  TResult = unknown,
  TCommandPayload = TFieldValues,
> = ReturnType<typeof useServerValidatedForm<TFieldValues, TResult, TCommandPayload>>;

/**
 * Mandatory wrapper around forms powered by `useServerValidatedForm` so uncertain
 * write banners, revision conflict recovery and server error summaries are never omitted.
 */
export function ValidatedForm<
  TFieldValues extends FieldValues,
  TResult = unknown,
  TCommandPayload = TFieldValues,
>({
  controller,
  onReloadLatest,
  conflictCurrentRevision,
  conflictTitle,
  conflictDescription,
  conflictReloadLabel,
  conflictComparison,
  conflictComparisonLoading = false,
  conflictComparisonError,
  conflictDraftColumnLabel,
  conflictFocusOnMount = true,
  extraFeedback,
  className,
  "aria-label": ariaLabel,
  children,
}: {
  controller: ServerValidatedFormController<TFieldValues, TResult, TCommandPayload>;
  onReloadLatest?: () => void;
  conflictCurrentRevision?: number;
  conflictTitle?: string;
  conflictDescription?: string;
  conflictReloadLabel?: string;
  conflictComparison?: readonly ConflictFieldComparison[];
  conflictComparisonLoading?: boolean;
  conflictComparisonError?: string;
  conflictDraftColumnLabel?: string;
  conflictFocusOnMount?: boolean;
  extraFeedback?: ReactNode;
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  return (
    <>
      {controller.uncertain && (
        <UncertainOperationBanner
          blockedByEdit={controller.blockedByUncertain}
          pending={controller.pending}
          onRetryOriginal={() => void controller.retryOriginal()}
          onDiscard={controller.discardUncertain}
        />
      )}
      {controller.conflict && (
        <RevisionConflictBanner
          title={conflictTitle}
          description={conflictDescription}
          expectedRevision={controller.conflict.expectedRevision}
          currentRevision={conflictCurrentRevision ?? controller.conflict.currentRevision}
          comparison={conflictComparison}
          comparisonLoading={conflictComparisonLoading}
          comparisonError={conflictComparisonError}
          draftColumnLabel={conflictDraftColumnLabel}
          focusOnMount={conflictFocusOnMount}
          onReloadLatest={onReloadLatest}
          reloadActionLabel={conflictReloadLabel}
          onDismiss={controller.dismissConflict}
        />
      )}
      <FormErrorSummary errors={controller.rootErrors} />
      {extraFeedback}
      {!extraFeedback && controller.duplicateExistingId && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.catalog.errors.duplicateTitle}</p>
              <p>{es.catalog.errors.duplicateDescription}</p>
            </div>
          </div>
        </div>
      )}
      {!extraFeedback && controller.duplicateExistingPartnerId !== null && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.catalog.parties.editDuplicateTitle}</p>
              <p>{es.catalog.parties.editDuplicateDescription}</p>
            </div>
          </div>
        </div>
      )}
      {!extraFeedback && controller.rateOverlapExistingId && (
        <div className="conflict-banner" role="alert">
          <div className="conflict-banner-body">
            <AlertTriangle aria-hidden="true" />
            <div>
              <p className="state-title">{es.catalog.rates.overlapBannerTitle}</p>
              <p>{es.catalog.rates.overlapBannerFallback}</p>
            </div>
          </div>
        </div>
      )}
      <form
        onSubmit={controller[INTERNAL_SUBMIT]}
        className={className}
        aria-label={ariaLabel}
        noValidate
      >
        {children}
      </form>
    </>
  );
}

export function FormErrorSummary({ errors }: { errors: readonly string[] }) {
  if (errors.length === 0) return null;
  const seenCounts = new Map<string, number>();
  return (
    <div role="alert" className="error form-error-summary" tabIndex={-1}>
      {errors.map((message) => {
        const occurrence = seenCounts.get(message) ?? 0;
        seenCounts.set(message, occurrence + 1);
        return <p key={`${message}#${occurrence}`}>{message}</p>;
      })}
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
