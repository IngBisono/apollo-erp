import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { CalendarRange, History, Lock, Plus, Undo2 } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";
import type { FinanceApi, FinancePeriod, FinancePeriodChange } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController, useUnsavedChangesRegistry } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import { FormDialog } from "../../components/FormDialog";
import { FormField } from "../../components/FormField";
import { StatePanel } from "../../components/StatePanel";
import { useServerValidatedForm, ValidatedForm } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { formatCalendarMonth, isValidCalendarMonth } from "../../lib/calendar-date";
import { isRevisionConflictError } from "../../lib/server-errors";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import { CatalogHistoryPanel } from "../catalog/CatalogHistoryPanel";
import { CatalogEditorSection, CatalogUnsavedBlockerDialog } from "../catalog/catalog-shared";
import { useErrorFocus } from "../operations/use-error-focus";
import { useBusinessToday } from "../reservations/useBusinessToday";
import {
  canChangeFinance,
  explainedConflict,
  fieldError,
  formatPeriodChange,
  readPages,
} from "./finance-helpers";
import { FinancePageFrame, useFinanceAction, useFinanceBlocker } from "./finance-shared";

const copy = es.finance.periods;
const WRITE = ["finance.treasury"] as const;

type Search = FinanceUrlSearch<"periods">;
type WriteProps = { financeApi: FinanceApi; membership: Membership; csrfToken: string };

const monthField = new Set(["month"] as const);
const reasonField = new Set(["reason"] as const);

function OpenPeriodForm({
  financeApi,
  membership,
  csrfToken,
  initialMonth,
  onSaved,
  onCancel,
}: WriteProps & {
  initialMonth: string;
  onSaved: (period: FinancePeriod) => void;
  onCancel: () => void;
}) {
  const mutation = useMutation({
    mutationFn: (vars: { month: string; operationId: string }) =>
      financeApi.openPeriod(membership, csrfToken, {
        operation_id: vars.operationId,
        expected_revision: 0,
        month: vars.month,
      }),
  });
  const controller = useServerValidatedForm<{ month: string }, FinancePeriod, string>({
    defaultValues: { month: initialMonth },
    allowedFields: monthField,
    prepareCommandPayload: ({ month }) => {
      if (!isValidCalendarMonth(month.trim())) {
        controller.form.setFocus("month");
        throw fieldError("month", copy.monthInvalid);
      }
      return month.trim();
    },
    onSubmitCommand: async (month, operationId) => {
      try {
        return await mutation.mutateAsync({ month, operationId });
      } catch (error) {
        throw isRevisionConflictError(error) ? fieldError("month", copy.monthTaken) : error;
      }
    },
    onSuccess: onSaved,
  });
  const { errors, isDirty } = controller.form.formState;
  useUnsavedChangesRegistry("finance-period-editor", isDirty);

  return (
    <CatalogEditorSection<{ month: string }, FinancePeriod, string>
      heading={copy.openHeading}
      mode="create"
      editingRecord={null}
      controller={controller}
      errorFallback={es.finance.errors.read}
      fetchLatest={() => Promise.reject(new Error(es.finance.errors.read))}
      buildConflictComparison={() => []}
      onReloadRecord={() => {}}
      focusHeadingOnMount
    >
      {({ disabling }) => (
        <fieldset disabled={disabling}>
          <legend className="sr-only">{copy.openHeading}</legend>
          <p className="help">{copy.openHelp}</p>
          <div className="catalog-form-grid">
            <div className="field">
              <FormField
                label={copy.columns.month}
                type="month"
                required
                hint={copy.monthHint}
                error={errors.month?.message}
                {...controller.form.register("month")}
              />
            </div>
          </div>
          <div className="actions catalog-form-actions">
            <Button
              type="submit"
              variant="primary"
              pending={controller.pending}
              pendingLabel={es.patterns.form.submitting}
            >
              {copy.open}
            </Button>
            <Button onClick={onCancel}>{es.catalog.actions.cancelForm}</Button>
          </div>
        </fieldset>
      )}
    </CatalogEditorSection>
  );
}

function ReopeningDialog({
  financeApi,
  membership,
  csrfToken,
  period,
  onRequested,
  onStale,
  onClose,
}: WriteProps & {
  period: FinancePeriod;
  onRequested: () => void;
  onStale: () => void;
  onClose: () => void;
}) {
  const reasonId = useId();
  const [rejected, setRejected] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  const mutation = useMutation({
    mutationFn: (vars: { reason: string; operationId: string }) =>
      financeApi.requestPeriodReopening(membership, csrfToken, period.id, {
        operation_id: vars.operationId,
        expected_revision: period.revision,
        reason: vars.reason,
      }),
  });
  const controller = useServerValidatedForm<{ reason: string }, unknown, string>({
    defaultValues: { reason: "" },
    allowedFields: reasonField,
    prepareCommandPayload: ({ reason }) => {
      // The server keeps a single line.
      const line = reason.replace(/\s+/g, " ").trim();
      if (!line) throw fieldError("reason", copy.reasonMissing);
      return line;
    },
    onSubmitCommand: async (reason, operationId) => {
      try {
        return await mutation.mutateAsync({ reason, operationId });
      } catch (error) {
        if (!isRevisionConflictError(error)) throw error;
        setRejected(true);
        onStale();
        throw explainedConflict(copy.reopenConflict);
      }
    },
    onSuccess: onRequested,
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
      title={copy.reopenTitle(formatCalendarMonth(period.month))}
      description={copy.reopenDescription}
      pending={controller.pending}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        reasonRef.current?.focus();
      }}
      onCloseAutoFocus={(event) => event.preventDefault()}
    >
      <div ref={bodyRef}>
        <ValidatedForm controller={controller} className="story-stack">
          <div className="field">
            <label htmlFor={reasonId}>{copy.reason}</label>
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
              {copy.reasonHint}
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
                {copy.requestReopening}
              </Button>
            )}
          </div>
        </ValidatedForm>
      </div>
    </FormDialog>
  );
}

export function PeriodsView({
  financeApi,
  membership,
  csrfToken,
  search,
  onSearchChange,
  headingRef,
}: WriteProps & {
  search: Search;
  onSearchChange: (next: Search) => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const canWrite = canChangeFinance(membership, ...WRITE);
  const [today] = useBusinessToday();
  const [opening, setOpening] = useState(false);
  const [reopening, setReopening] = useState<FinancePeriod | null>(null);
  const [historyPeriod, setHistoryPeriod] = useState<FinancePeriod | null>(null);
  const unsaved = useUnsavedChangesController();
  const blocker = useFinanceBlocker();

  const status = search.status === "all" ? undefined : search.status;
  const periodsQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "periods", status, search.page),
    queryFn: ({ signal }) =>
      financeApi.listPeriods(membership, { status, page: search.page }, signal),
    // Another person may have decided meanwhile.
    staleTime: 0,
  });
  // Tells which closed months already wait for someone. Until every pending request is read none is offered.
  const pendingQuery = useQuery({
    queryKey: scopedQueryKey(membership, "finance", "pending-reopenings"),
    queryFn: ({ signal }) =>
      readPages((page) =>
        financeApi.listApprovals(membership, { status: "pending", page }, signal),
      ),
    staleTime: 0,
  });
  const awaiting = new Set(pendingQuery.data?.map((request) => request.subject_id));

  const closure = useFinanceAction<FinancePeriod>({
    membership,
    headingRef,
    run: (period, operationId) =>
      financeApi.closePeriod(membership, csrfToken, period.id, {
        operation_id: operationId,
        expected_revision: period.revision,
      }),
    conflictMessage: copy.closeConflict,
    successNotice: (period) => copy.closedNotice(formatCalendarMonth(period.month)),
  });

  const columns: readonly DataTableColumn<FinancePeriod>[] = [
    {
      key: "month",
      header: copy.columns.month,
      isRowHeader: true,
      render: (period) => formatCalendarMonth(period.month),
    },
    {
      key: "status",
      header: copy.columns.status,
      render: (period) => (
        <div className="place-name-cell">
          <span
            className={period.status === "open" ? "badge badge-active" : "badge badge-inactive"}
          >
            {copy.statuses[period.status]}
          </span>
          {awaiting.has(period.id) && (
            <Link to="/app/finanzas/aprobaciones">{copy.awaitingReopening}</Link>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      header: es.finance.actions.column,
      align: "right",
      render: (period) => (
        <div className="catalog-row-actions">
          {canWrite && period.status === "open" && (
            <Button
              disabled={closure.locked}
              onClick={(event) => closure.request(period, event.currentTarget)}
            >
              <Lock aria-hidden="true" />
              {copy.close}
            </Button>
          )}
          {canWrite &&
            period.status === "closed" &&
            pendingQuery.isSuccess &&
            !awaiting.has(period.id) && (
              <Button
                onClick={(event) => {
                  closure.begin(event.currentTarget);
                  setReopening(period);
                }}
              >
                <Undo2 aria-hidden="true" />
                {copy.requestReopening}
              </Button>
            )}
          <Button
            onClick={(event) => {
              closure.begin(event.currentTarget);
              setHistoryPeriod(period);
            }}
          >
            <History aria-hidden="true" />
            {es.catalog.actions.history}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <FinancePageFrame
      current="periods"
      membership={membership}
      writeCapabilities={WRITE}
      headingRef={headingRef}
    >
      {closure.feedback}

      {pendingQuery.isError && (
        <StatePanel
          kind="error"
          title={copy.awaitingUnknown}
          description={pendingQuery.error.message}
          onRetry={() => {
            // The button goes away when the check succeeds.
            headingRef?.current?.focus();
            void pendingQuery.refetch();
          }}
        />
      )}

      {opening && canWrite && (
        <OpenPeriodForm
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          initialMonth={today.slice(0, 7)}
          onSaved={(period) => {
            setOpening(false);
            closure.finish(copy.openedNotice(formatCalendarMonth(period.month)));
            closure.refresh();
          }}
          onCancel={() =>
            unsaved.requestLeaveConfirmation(() => {
              setOpening(false);
              closure.finish();
              closure.refresh();
            })
          }
        />
      )}

      <FilterBar
        hideSearch
        values={{ q: "", status: search.status, page: search.page }}
        statusOptions={[
          { value: "all", label: es.finance.filters.all },
          { value: "open", label: copy.statuses.open },
          { value: "closed", label: copy.statuses.closed },
        ]}
        activeSummary={es.finance.filters.summary}
        onChange={(next) =>
          onSearchChange({ ...search, status: next.status as Search["status"], page: next.page })
        }
        onClearAll={() => onSearchChange({ ...search, status: "all", page: 1 })}
      />

      <DataTable
        title={copy.tableTitle}
        icon={<CalendarRange aria-hidden="true" />}
        caption={copy.tableCaption}
        columns={columns}
        rows={periodsQuery.data?.data ?? []}
        getRowKey={(period) => period.id}
        status={periodsQuery.isPending ? "loading" : periodsQuery.isError ? "error" : "ready"}
        loadingTitle={copy.loading}
        emptyTitle={status ? es.finance.filters.emptyTitle : copy.emptyTitle}
        emptyDescription={status ? undefined : copy.emptyDescription}
        errorDescription={periodsQuery.error?.message}
        onRetry={() => void periodsQuery.refetch()}
        toolbarActions={
          canWrite ? (
            <Button
              variant="primary"
              disabled={opening}
              onClick={(event) => {
                closure.begin(event.currentTarget);
                setOpening(true);
              }}
            >
              <Plus aria-hidden="true" />
              {copy.open}
            </Button>
          ) : undefined
        }
        pagination={
          periodsQuery.data
            ? {
                page: periodsQuery.data.page,
                hasMore: periodsQuery.data.has_more,
                onPageChange: (page) => onSearchChange({ ...search, page }),
                disabled: periodsQuery.isFetching,
              }
            : undefined
        }
      />

      {historyPeriod && (
        <CatalogHistoryPanel<FinancePeriodChange>
          key={historyPeriod.id}
          recordName={formatCalendarMonth(historyPeriod.month)}
          queryKeyPrefix={scopedQueryKey(membership, "finance", "period-history", historyPeriod.id)}
          fetchPage={(page, signal) =>
            financeApi.getPeriodHistory(membership, historyPeriod.id, page, signal)
          }
          formatEntryChanges={formatPeriodChange}
          onClose={() => {
            setHistoryPeriod(null);
            closure.finish();
          }}
        />
      )}

      {closure.target && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) closure.cancel();
          }}
          title={copy.closeTitle(formatCalendarMonth(closure.target.month))}
          description={copy.closeDescription(formatCalendarMonth(closure.target.month))}
          confirmLabel={copy.close}
          tone="danger"
          pending={closure.pending}
          onConfirm={closure.confirm}
        />
      )}
      {reopening && (
        <ReopeningDialog
          financeApi={financeApi}
          membership={membership}
          csrfToken={csrfToken}
          period={reopening}
          onStale={closure.refresh}
          onRequested={() => {
            setReopening(null);
            closure.finish(copy.reopenedNotice(formatCalendarMonth(reopening.month)));
            closure.refresh();
          }}
          onClose={() => {
            setReopening(null);
            closure.finish();
          }}
        />
      )}
      <CatalogUnsavedBlockerDialog blocker={blocker} />
    </FinancePageFrame>
  );
}
