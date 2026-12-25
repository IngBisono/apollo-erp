import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isRevisionConflictError } from "../../lib/server-errors";
import { useErrorFocus } from "../operations/use-error-focus";
import { explainedConflict, fieldError } from "./finance-helpers";

const copy = es.finance.reason;
const reasonField = new Set(["reason"] as const);

/** Asks another person for something, with the reason that they will read. */
export function ReasonDialog<TResult>({
  title,
  description,
  submitLabel,
  missingMessage,
  conflictMessage,
  run,
  onDone,
  onStale,
  onClose,
  children,
}: {
  title: string;
  description: string;
  submitLabel: string;
  missingMessage: string;
  conflictMessage: string;
  run: (reason: string, operationId: string) => Promise<TResult>;
  onDone: (result: TResult) => void;
  /** What is on the screen may no longer be true. */
  onStale: () => void;
  onClose: () => void;
  children?: ReactNode;
}) {
  const reasonId = useId();
  const [rejected, setRejected] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const mutation = useMutation({
    mutationFn: (vars: { reason: string; operationId: string }) =>
      run(vars.reason, vars.operationId),
  });
  const controller = useServerValidatedForm<{ reason: string }, TResult, string>({
    defaultValues: { reason: "" },
    allowedFields: reasonField,
    prepareCommandPayload: ({ reason }) => {
      // The server keeps a single line.
      const line = reason.replace(/\s+/g, " ").trim();
      if (!line) throw fieldError("reason", missingMessage);
      return line;
    },
    onSubmitCommand: async (reason, operationId) => {
      try {
        return await mutation.mutateAsync({ reason, operationId });
      } catch (error) {
        if (!isRevisionConflictError(error)) throw error;
        setRejected(true);
        onStale();
        throw explainedConflict(conflictMessage);
      }
    },
    onSuccess: onDone,
  });
  const { errors, submitCount } = controller.form.formState;
  const bodyRef = useErrorFocus<HTMLDivElement>(submitCount);
  const field = controller.form.register("reason");
  const close = () => {
    // An unconfirmed attempt may have been registered.
    if (controller.uncertain) onStale();
    onClose();
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={title}
      description={description}
      pending={controller.pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        reasonRef.current?.focus();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div ref={bodyRef}>
        {children}
        <ValidatedForm controller={controller} className="story-stack">
          <div className="field">
            <label htmlFor={reasonId}>{copy.label}</label>
            <textarea
              id={reasonId}
              className="input"
              rows={3}
              maxLength={500}
              required
              disabled={controller.pending || rejected}
              aria-invalid={errors.reason ? "true" : undefined}
              aria-describedby={`${reasonId}-hint${errors.reason ? ` ${reasonId}-error` : ""}`}
              {...field}
              ref={(node) => {
                field.ref(node);
                reasonRef.current = node;
              }}
            />
            <p id={`${reasonId}-hint`} className="help">
              {copy.hint}
            </p>
            {errors.reason && (
              <p id={`${reasonId}-error`} className="field-error" role="alert">
                {errors.reason.message}
              </p>
            )}
          </div>
          <div className="actions dialog-actions">
            <Button onClick={close} disabled={controller.pending}>
              {rejected ? es.finance.actions.close : es.catalog.actions.cancelForm}
            </Button>
            {!rejected && (
              <Button
                type="submit"
                variant="primary"
                pending={controller.pending}
                pendingLabel={es.patterns.form.submitting}
              >
                {submitLabel}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}
