import { useMutation } from "@tanstack/react-query";
import type { FinanceApi, FinanceDeposit, FinanceDepositRequest } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { ApiRequestError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { useAttemptCheck } from "./attempt-check";
import { fieldError, formatAmount, readAmount } from "./finance-helpers";
import { usePostingObstacles } from "./posting-obstacles";
import { hasCardNumber } from "./receipt-helpers";
import { SelectField } from "./SelectField";
import { boxName, cashBoxOptions, useTreasuryBoxes } from "./treasury-shared";

const treasury = es.finance.treasury;
const copy = treasury.deposits.form;

type Values = { box: string; amount: string; deposit_date: string; reference: string };
type Body = Omit<FinanceDepositRequest, "operation_id">;
export type SavedDeposit = Pick<FinanceDeposit, "id" | "number" | "amount" | "currency">;
type Props = {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  onSaved: (deposit: SavedDeposit) => void;
  onCancel: () => void;
};

const allowedFields = new Set<keyof Values>(["box", "amount", "deposit_date", "reference"]);

export function DepositForm({ financeApi, membership, csrfToken, onSaved, onCancel }: Props) {
  const [today] = useBusinessToday();
  const boxesQuery = useTreasuryBoxes(financeApi, membership);
  const boxes = cashBoxOptions(boxesQuery.data ?? []);
  const mutation = useMutation({
    mutationFn: (vars: FinanceDepositRequest) =>
      financeApi.registerDeposit(membership, csrfToken, vars),
  });
  const check = useAttemptCheck<SavedDeposit>({
    read: (id) => financeApi.getDeposit(membership, id),
    onFound: onSaved,
    copy: copy.check,
  });

  const controller = useServerValidatedForm<Values, SavedDeposit, Body>({
    defaultValues: { box: "", amount: "", deposit_date: today, reference: "" },
    allowedFields,
    prepareCommandPayload: (values) => {
      const reject = (field: keyof Values, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      const chosen = boxes.find((option) => option.value === values.box)?.box;
      if (!chosen) throw reject("box", copy.missing.box);
      const amount = readAmount(values.amount);
      if ("error" in amount) throw reject("amount", amount.error);
      if (!isFinanceDate(values.deposit_date)) throw reject("deposit_date", copy.missing.date);
      if (values.deposit_date > today) throw reject("deposit_date", copy.missing.future);
      const reference = values.reference.replace(/\s+/g, " ").trim();
      if (!reference) throw reject("reference", copy.missing.reference);
      if (hasCardNumber(reference)) throw reject("reference", copy.missing.card);
      return {
        expected_revision: 0,
        branch_id: chosen.branch_id,
        currency: chosen.currency,
        amount: amount.value,
        deposit_date: values.deposit_date,
        reference,
      };
    },
    onSubmitCommand: async (body, operationId) => {
      check.begin(operationId);
      try {
        return await mutation.mutateAsync({ ...body, operation_id: operationId });
      } catch (error) {
        // It never says how much there is: whoever counts the box must not know it before.
        if (error instanceof ApiRequestError && error.code === "cash_insufficient") {
          throw fieldError("amount", copy.insufficient);
        }
        throw await obstacles.explain(
          error,
          { day: body.deposit_date, currency: body.currency, cashBranch: body.branch_id },
          "deposit_date",
          copy.conflict,
        );
      }
    },
    onSuccess: onSaved,
  });
  const {
    register,
    watch,
    formState: { errors, isDirty },
  } = controller.form;
  useUnsavedChangesRegistry("finance-deposit-editor", isDirty);
  const values = watch();
  const box = boxes.find((option) => option.value === values.box)?.box;
  const day = isFinanceDate(values.deposit_date) ? values.deposit_date : "";
  const obstacles = usePostingObstacles({
    financeApi,
    membership,
    posting: { day, currency: box?.currency ?? "", cashBranch: box?.branch_id },
    enabled: box !== undefined && day !== "" && day <= today,
  });
  const amount = readAmount(values.amount);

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
                label={copy.box}
                required
                disabled={boxesQuery.isPending}
                error={errors.box?.message}
                options={[{ value: "", label: copy.choose }, ...boxes]}
                {...register("box")}
              />
            </div>
            <div className="field">
              <FormField
                label={treasury.deposits.columns.amount}
                required
                inputMode="decimal"
                autoComplete="off"
                className="amount-input"
                hint={copy.amountHint}
                error={errors.amount?.message}
                {...register("amount")}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.date}
                type="date"
                required
                max={today}
                hint={copy.dateHint}
                error={errors.deposit_date?.message}
                {...register("deposit_date")}
              />
            </div>
            <div className="field">
              <FormField
                label={treasury.deposits.columns.reference}
                required
                autoComplete="off"
                maxLength={120}
                hint={copy.referenceHint}
                error={errors.reference?.message}
                {...register("reference")}
              />
            </div>
          </div>
          <p role="status">
            {box
              ? copy.goesTo(
                  "error" in amount ? "" : formatAmount(amount.value, box.currency),
                  boxName(box),
                  boxName({ ...box, type: "bank" }),
                )
              : copy.goesToHint}
          </p>
          {obstacles.notice}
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
