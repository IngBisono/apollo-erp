import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import type { DefaultValues, FieldValues, Path, UseFormReturn } from "react-hook-form";
import type { FinanceReconciliation, FinanceReconciliationRevision } from "../../api/finance-api";
import { Button } from "../../components/Button";
import { FormDialog } from "../../components/FormDialog";
import { FormField } from "../../components/FormField";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { isRevisionConflictError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { useErrorFocus } from "../operations/use-error-focus";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { explainedConflict, fieldError, formatAmount, readAmount } from "./finance-helpers";
import { SelectField } from "./SelectField";

const copy = es.finance.treasury.reconciliations;

export type ReconciliationChange = Omit<
  FinanceReconciliationRevision,
  "operation_id" | "expected_revision"
>;

type DialogProps = {
  reconciliation: FinanceReconciliation;
  /** Sends the change against the revision that is on the screen. */
  run: (change: ReconciliationChange, operationId: string) => Promise<unknown>;
  onDone: (notice: string) => void;
  /** What is on the screen may no longer be true. */
  onStale: () => void;
  onClose: () => void;
};

/** What is typed stays after a conflict, but this attempt is over: it is written again on what is true now. */
function RevisionDialog<TValues extends FieldValues>({
  title,
  description,
  submitLabel,
  conflictMessage,
  notice,
  defaultValues,
  fields,
  firstField,
  read,
  reconciliation,
  run,
  onDone,
  onStale,
  onClose,
  children,
}: DialogProps & {
  title: string;
  description: string;
  submitLabel: string;
  conflictMessage: string;
  notice: string;
  defaultValues: DefaultValues<TValues>;
  fields: ReadonlySet<Path<TValues>>;
  firstField: Path<TValues>;
  read: (values: TValues) => ReconciliationChange;
  children: (form: UseFormReturn<TValues>) => ReactNode;
}) {
  const [rejected, setRejected] = useState(false);
  const mutation = useMutation({
    mutationFn: (vars: { change: ReconciliationChange; operationId: string }) =>
      run(vars.change, vars.operationId),
  });
  const controller = useServerValidatedForm<TValues, unknown, ReconciliationChange>({
    defaultValues,
    allowedFields: fields,
    prepareCommandPayload: read,
    onSubmitCommand: async (change, operationId) => {
      try {
        return await mutation.mutateAsync({ change, operationId });
      } catch (error) {
        if (!isRevisionConflictError(error)) throw error;
        setRejected(true);
        onStale();
        throw explainedConflict(conflictMessage);
      }
    },
    onSuccess: () => onDone(notice),
  });
  const { form } = controller;
  const bodyRef = useErrorFocus<HTMLDivElement>(form.formState.submitCount);
  const { setFocus } = form;
  useEffect(() => setFocus(firstField), [setFocus, firstField]);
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
      onOpenAutoFocus={(event) => event.preventDefault()}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div ref={bodyRef}>
        <dl className="context-details amounts">
          <dt>{copy.balance.unexplained}</dt>
          <dd>{formatAmount(reconciliation.unexplained_amount, reconciliation.currency)}</dd>
        </dl>
        <ValidatedForm controller={controller} className="story-stack">
          <fieldset disabled={controller.pending || rejected}>
            <legend className="sr-only">{title}</legend>
            {children(form)}
          </fieldset>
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

type StatementValues = { statement_date: string; statement_balance: string };
const statementFields = new Set(["statement_date", "statement_balance"] as const);

export function StatementDialog(props: DialogProps) {
  const [today] = useBusinessToday();
  const { statement_date, statement_balance } = props.reconciliation;
  return (
    <RevisionDialog<StatementValues>
      {...props}
      title={copy.statement.title}
      description={copy.statement.description}
      submitLabel={copy.statement.submit}
      conflictMessage={copy.statement.conflict}
      notice={copy.statement.saved}
      defaultValues={{ statement_date, statement_balance }}
      fields={statementFields}
      firstField="statement_date"
      read={(values) => {
        const { missing } = copy.form;
        if (!isFinanceDate(values.statement_date)) throw fieldError("statement_date", missing.date);
        if (values.statement_date > today) throw fieldError("statement_date", missing.future);
        if (!values.statement_balance.trim()) {
          throw fieldError("statement_balance", missing.balance);
        }
        const balance = readAmount(values.statement_balance, { allowZero: true, signed: true });
        if ("error" in balance) throw fieldError("statement_balance", balance.error);
        return { statement_date: values.statement_date, statement_balance: balance.value };
      }}
    >
      {({ register, formState: { errors } }) => (
        <>
          <div className="field">
            <FormField
              label={copy.form.date}
              type="date"
              required
              max={today}
              hint={copy.form.dateHint}
              error={errors.statement_date?.message}
              {...register("statement_date")}
            />
          </div>
          <div className="field">
            <FormField
              label={copy.form.balance}
              required
              autoComplete="off"
              className="amount-input"
              hint={copy.form.balanceHint}
              error={errors.statement_balance?.message}
              {...register("statement_balance")}
            />
          </div>
        </>
      )}
    </RevisionDialog>
  );
}

type ItemValues = { direction: "in" | "out"; amount: string; reason: string };
const itemFields = new Set(["direction", "amount", "reason"] as const);

export function ItemDialog(props: DialogProps) {
  const text = copy.items;
  const { items, statement_date } = props.reconciliation;
  return (
    <RevisionDialog<ItemValues>
      {...props}
      title={text.dialogTitle}
      description={`${copy.detailTitle(formatCalendarDate(statement_date))}. ${text.dialogDescription}`}
      submitLabel={text.submit}
      conflictMessage={copy.conflict}
      notice={text.added}
      defaultValues={{ direction: "out", amount: "", reason: "" }}
      fields={itemFields}
      firstField="direction"
      read={(values) => {
        const amount = readAmount(values.amount);
        if ("error" in amount) throw fieldError("amount", amount.error);
        const reason = values.reason.replace(/\s+/g, " ").trim();
        if (!reason) throw fieldError("reason", text.reasonMissing);
        const signed = values.direction === "out" ? `-${amount.value}` : amount.value;
        return { items: [...items, { amount: signed, reason }] };
      }}
    >
      {({ register, formState: { errors } }) => (
        <>
          <div className="field">
            <SelectField
              label={text.direction}
              options={(["out", "in"] as const).map((value) => ({
                value,
                label: text.directions[value],
              }))}
              {...register("direction")}
            />
          </div>
          <div className="field">
            <FormField
              label={es.finance.treasury.deposits.columns.amount}
              required
              inputMode="decimal"
              autoComplete="off"
              className="amount-input"
              hint={text.amountHint}
              error={errors.amount?.message}
              {...register("amount")}
            />
          </div>
          <div className="field">
            <FormField
              label={text.reason}
              required
              autoComplete="off"
              maxLength={200}
              hint={text.reasonHint}
              error={errors.reason?.message}
              {...register("reason")}
            />
          </div>
        </>
      )}
    </RevisionDialog>
  );
}
