import { useMutation, useQuery } from "@tanstack/react-query";
import type {
  FinanceApi,
  FinanceCashClosing,
  FinanceCashClosingRequest,
} from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { ApiRequestError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { useAttemptCheck } from "./attempt-check";
import { explainedConflict, fieldError, readAmount } from "./finance-helpers";
import { SelectField } from "./SelectField";
import { boxOptions, useTreasuryBoxes } from "./treasury-shared";

const treasury = es.finance.treasury;
const copy = treasury.closings.form;

type Values = { box: string; closing_date: string; counted_amount: string };
type Body = Omit<FinanceCashClosingRequest, "operation_id">;
type SavedClosing = Pick<FinanceCashClosing, "id">;

const allowedFields = new Set<keyof Values>(["box", "closing_date", "counted_amount"]);

/** Writes what was counted. Nothing here tells what the ledger expects, which is only known afterwards. */
export function ClosingForm({
  financeApi,
  membership,
  csrfToken,
  onSaved,
  onCancel,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  onSaved: (closing: SavedClosing) => void;
  onCancel: () => void;
}) {
  const [today] = useBusinessToday();
  const boxesQuery = useTreasuryBoxes(financeApi, membership);
  const boxes = boxOptions(boxesQuery.data ?? [], "cash");
  const mutation = useMutation({
    mutationFn: (vars: FinanceCashClosingRequest) =>
      financeApi.closeCashBox(membership, csrfToken, vars),
  });
  const check = useAttemptCheck<SavedClosing>({
    read: (id) => financeApi.getCashClosing(membership, id),
    onFound: onSaved,
    copy: copy.check,
  });

  const controller = useServerValidatedForm<Values, SavedClosing, Body>({
    defaultValues: { box: "", closing_date: today, counted_amount: "" },
    allowedFields,
    prepareCommandPayload: (values) => {
      const reject = (field: keyof Values, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      const chosen = boxes.find((option) => option.value === values.box)?.box;
      if (!chosen) throw reject("box", copy.missing.box);
      if (!isFinanceDate(values.closing_date)) throw reject("closing_date", copy.missing.date);
      if (values.closing_date > today) throw reject("closing_date", copy.missing.future);
      if (!values.counted_amount.trim()) throw reject("counted_amount", copy.missing.counted);
      const counted = readAmount(values.counted_amount, { allowZero: true });
      if ("error" in counted) throw reject("counted_amount", counted.error);
      return {
        expected_revision: 0,
        branch_id: chosen.branch_id,
        currency: chosen.currency,
        closing_date: values.closing_date,
        counted_amount: counted.value,
      };
    },
    onSubmitCommand: async (body, operationId) => {
      check.begin(operationId);
      try {
        return await mutation.mutateAsync({ ...body, operation_id: operationId });
      } catch (error) {
        if (!(error instanceof ApiRequestError) || error.status !== 409) throw error;
        void boxesQuery.refetch();
        throw error.code === "cash_day_closed"
          ? fieldError("closing_date", copy.dayClosed)
          : explainedConflict(copy.conflict);
      }
    },
    onSuccess: onSaved,
  });
  const {
    register,
    watch,
    formState: { errors, isDirty },
  } = controller.form;
  useUnsavedChangesRegistry("finance-closing-editor", isDirty);
  const values = watch();
  const box = boxes.find((option) => option.value === values.box)?.box;
  const validDate = isFinanceDate(values.closing_date) && values.closing_date <= today;
  const pendingCashQuery = useQuery({
    queryKey: scopedQueryKey(
      membership,
      "finance",
      "pending-cash",
      box?.branch_id,
      box?.currency,
      values.closing_date,
    ),
    queryFn: ({ signal }) =>
      financeApi.getPendingCashPayments(
        membership,
        {
          branch_id: box?.branch_id ?? "",
          currency: box?.currency ?? "DOP",
          through: values.closing_date,
        },
        signal,
      ),
    enabled: Boolean(box && validDate),
    staleTime: 0,
  });

  if (boxesQuery.isError || (boxesQuery.data && boxes.length === 0)) {
    return (
      <section className="editor catalog-editor" aria-label={copy.heading}>
        <StatePanel
          kind={boxesQuery.isError ? "error" : "empty"}
          title={boxesQuery.isError ? treasury.boxesError : treasury.noBoxes}
          description={boxesQuery.isError ? boxesQuery.error.message : treasury.noBoxesHelp}
          onRetry={() => void boxesQuery.refetch()}
        />
        <div className="actions catalog-form-actions">
          <Button onClick={onCancel}>{es.finance.actions.close}</Button>
        </div>
      </section>
    );
  }

  return (
    <CatalogEditorSection
      heading={copy.heading}
      mode="create"
      editingRecord={null}
      controller={controller as never}
      errorFallback={es.finance.errors.read}
      fetchLatest={() => Promise.reject(new Error(es.finance.errors.read))}
      buildConflictComparison={() => []}
      onReloadRecord={() => {}}
      focusHeadingOnMount
      extraFeedback={check.feedback(controller)}
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{copy.heading}</legend>
          <p className="help">{copy.help}</p>
          <div className="catalog-form-grid">
            <div className="field">
              <SelectField
                label={treasury.cashBox}
                required
                disabled={boxesQuery.isPending}
                error={errors.box?.message}
                options={[{ value: "", label: copy.choose }, ...boxes]}
                {...register("box")}
              />
              <p className="help" role="status">
                {box &&
                  (box.balance_date === null
                    ? copy.neverClosed
                    : copy.lastClosed(formatCalendarDate(box.balance_date)))}
              </p>
            </div>
            <div className="field">
              <FormField
                label={copy.date}
                type="date"
                required
                max={today}
                hint={copy.dateHint}
                error={errors.closing_date?.message}
                {...register("closing_date")}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.counted}
                required
                inputMode="decimal"
                autoComplete="off"
                className="amount-input"
                hint={copy.countedHint}
                error={errors.counted_amount?.message}
                {...register("counted_amount")}
              />
            </div>
          </div>
          <div className="status lab-notice">
            <p>
              <strong>{copy.before}</strong>
            </p>
            <ul>
              <li>{copy.final}</li>
              <li>
                {isFinanceDate(values.closing_date)
                  ? copy.blocks(formatCalendarDate(values.closing_date))
                  : copy.blocksHint}
              </li>
            </ul>
          </div>
          {pendingCashQuery.isError && (
            <div className="error" role="alert">
              <p>{copy.pendingCashError}</p>
              <Button onClick={() => void pendingCashQuery.refetch()}>
                {es.finance.posting.checkAgain}
              </Button>
            </div>
          )}
          {pendingCashQuery.data?.pending && (
            <p className="status lab-notice" role="status">
              {copy.pendingCashWarning}
            </p>
          )}
          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              pending={controller.pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {copy.submit}
            </Button>
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}
