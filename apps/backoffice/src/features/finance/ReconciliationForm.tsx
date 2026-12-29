import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { FinanceApi, FinanceBoxId, FinanceReconciliation } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarDate } from "../../lib/calendar-date";
import { isRevisionConflictError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { CatalogEditorSection } from "../catalog/catalog-shared";
import { useBusinessToday } from "../reservations/useBusinessToday";
import { useAttemptCheck } from "./attempt-check";
import { explainedConflict, fieldError, readAmount } from "./finance-helpers";
import { SelectField } from "./SelectField";
import { boxOptions, useTreasuryBoxes } from "./treasury-shared";

const treasury = es.finance.treasury;
const copy = treasury.reconciliations.form;

type Values = { bank: string; statement_date: string; statement_balance: string };
type Request = Parameters<FinanceApi["openReconciliation"]>[2];
type Saved = Pick<FinanceReconciliation, "id">;

const allowedFields = new Set<keyof Values>(["bank", "statement_date", "statement_balance"]);

/** What one bank has now: the one that is open, if any, and the last one that was closed. */
export function useBankState(
  financeApi: FinanceApi,
  membership: Membership,
  bank: Pick<FinanceBoxId, "branch_id" | "currency"> | undefined,
) {
  return useQuery({
    queryKey: scopedQueryKey(membership, "finance", "bank-state", bank?.branch_id, bank?.currency),
    enabled: bank !== undefined,
    queryFn: async ({ signal }) => {
      const first = async (status: "open" | "closed") =>
        (
          await financeApi.listReconciliations(
            membership,
            { branch_id: bank?.branch_id, currency: bank?.currency, status },
            signal,
          )
        ).data[0] ?? null;
      const [open, closed] = await Promise.all([first("open"), first("closed")]);
      return { open, closed };
    },
    staleTime: 0,
  });
}

export function ReconciliationForm({
  financeApi,
  membership,
  csrfToken,
  onSaved,
  onCancel,
}: {
  financeApi: FinanceApi;
  membership: Membership;
  csrfToken: string;
  onSaved: (reconciliation: Saved) => void;
  onCancel: () => void;
}) {
  const [today] = useBusinessToday();
  const boxesQuery = useTreasuryBoxes(financeApi, membership);
  const banks = boxOptions(boxesQuery.data ?? [], "bank");
  const mutation = useMutation({
    mutationFn: (vars: Request) => financeApi.openReconciliation(membership, csrfToken, vars),
  });
  const check = useAttemptCheck<Saved>({
    read: (id) => financeApi.getReconciliation(membership, id),
    onFound: onSaved,
    copy: copy.check,
  });

  const controller = useServerValidatedForm<Values, Saved, Omit<Request, "operation_id">>({
    defaultValues: { bank: "", statement_date: "", statement_balance: "" },
    allowedFields,
    prepareCommandPayload: (values) => {
      const reject = (field: keyof Values, message: string) => {
        controller.form.setFocus(field);
        return fieldError(field, message);
      };
      const chosen = banks.find((option) => option.value === values.bank)?.box;
      if (!chosen) throw reject("bank", copy.missing.bank);
      if (!isFinanceDate(values.statement_date)) throw reject("statement_date", copy.missing.date);
      if (values.statement_date > today) throw reject("statement_date", copy.missing.future);
      if (last && values.statement_date <= last.statement_date) {
        throw reject("statement_date", copy.notLater(formatCalendarDate(last.statement_date)));
      }
      if (!values.statement_balance.trim()) {
        throw reject("statement_balance", copy.missing.balance);
      }
      const balance = readAmount(values.statement_balance, { allowZero: true, signed: true });
      if ("error" in balance) throw reject("statement_balance", balance.error);
      return {
        expected_revision: 0,
        branch_id: chosen.branch_id,
        currency: chosen.currency,
        statement_date: values.statement_date,
        statement_balance: balance.value,
      };
    },
    onSubmitCommand: async (body, operationId) => {
      check.begin(operationId);
      try {
        return await mutation.mutateAsync({ ...body, operation_id: operationId });
      } catch (error) {
        if (!isRevisionConflictError(error)) throw error;
        void bankState.refetch();
        throw explainedConflict(copy.conflict);
      }
    },
    onSuccess: onSaved,
  });
  const {
    register,
    watch,
    formState: { errors, isDirty },
  } = controller.form;
  useUnsavedChangesRegistry("finance-reconciliation-editor", isDirty);
  const selected = watch("bank");
  const bank = banks.find((option) => option.value === selected)?.box;
  const bankState = useBankState(financeApi, membership, bank);
  const open = bankState.data?.open;
  const last = bankState.data?.closed;

  if (boxesQuery.isError || (boxesQuery.data && banks.length === 0)) {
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
                label={treasury.reconciliations.columns.bank}
                required
                disabled={boxesQuery.isPending}
                error={errors.bank?.message}
                options={[{ value: "", label: copy.choose }, ...banks]}
                {...register("bank")}
              />
              <p className="help" role="status">
                {bankState.data &&
                  (open ? (
                    <>
                      {treasury.reconciliations.alreadyOpen}{" "}
                      <Link
                        to="/app/finanzas/caja/conciliaciones/$reconciliationId"
                        params={{ reconciliationId: open.id }}
                      >
                        {treasury.reconciliations.seeOpen}
                      </Link>
                    </>
                  ) : last ? (
                    copy.last(formatCalendarDate(last.statement_date))
                  ) : (
                    copy.never
                  ))}
              </p>
            </div>
            <div className="field">
              <FormField
                label={copy.date}
                type="date"
                required
                max={today}
                hint={copy.dateHint}
                error={errors.statement_date?.message}
                {...register("statement_date")}
              />
            </div>
            <div className="field">
              <FormField
                label={copy.balance}
                required
                autoComplete="off"
                className="amount-input"
                hint={copy.balanceHint}
                error={errors.statement_balance?.message}
                {...register("statement_balance")}
              />
            </div>
          </div>
          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              disabled={Boolean(open)}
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
