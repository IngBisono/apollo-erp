import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import {
  BookOpenText,
  CalendarRange,
  ClipboardCheck,
  DollarSign,
  FileDiff,
  FileMinus,
  Files,
  HandCoins,
  Hourglass,
  Landmark,
  Receipt,
  ReceiptText,
  Truck,
} from "lucide-react";
import {
  type ComponentProps,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FinanceAgingTotal, FinancePayablesAgingTotal } from "../../api/finance-api";
import type { Membership } from "../../api/identity-response";
import { createPartiesApi, loadAgenciesDirectory } from "../../api/parties-api";
import { hasCapability } from "../../app/navigation";
import { scopedQueryKey } from "../../app/query-client";
import { useUnsavedChangesController } from "../../app/unsaved-changes";
import { Button } from "../../components/Button";
import { DataTable, type DataTableColumn } from "../../components/DataTable";
import { Input } from "../../components/Input";
import { UncertainOperationBanner } from "../../components/ValidatedForm";
import { es } from "../../i18n/es";
import { isRevisionConflictError } from "../../lib/server-errors";
import { isFinanceDate } from "../../lib/url-filters";
import { useCatalogActivationToggle } from "../catalog/catalog-shared";
import { canChangeFinance, explainedConflict, formatAmount } from "./finance-helpers";

const copy = es.finance;

const views = [
  { id: "rates", to: "/app/finanzas", icon: DollarSign },
  { id: "periods", to: "/app/finanzas/meses", icon: CalendarRange },
  { id: "approvals", to: "/app/finanzas/aprobaciones", icon: ClipboardCheck },
  { id: "billing", to: "/app/finanzas/por-facturar", icon: ReceiptText },
  { id: "invoices", to: "/app/finanzas/facturas", icon: Files },
  { id: "credits", to: "/app/finanzas/notas", icon: FileMinus },
  { id: "exceptions", to: "/app/finanzas/facturas/cambios", icon: FileDiff },
  { id: "receipts", to: "/app/finanzas/cobros", icon: HandCoins },
  { id: "receivable", to: "/app/finanzas/por-cobrar", icon: Hourglass },
  { id: "suppliers", to: "/app/finanzas/proveedores", icon: Truck },
  { id: "treasury", to: "/app/finanzas/caja", icon: Landmark },
  { id: "expenses", to: "/app/finanzas/gastos", icon: Receipt },
  { id: "entries", to: "/app/finanzas/asientos", icon: BookOpenText },
] as const;

export type FinanceViewId = (typeof views)[number]["id"];

export function FinancePageFrame({
  current,
  title = copy[current].title,
  subtitle = copy[current].subtitle,
  readOnlyNotice = copy.readOnlyNotice,
  membership,
  /** Capabilities that change something in this view; without them the page says it is read only. */
  writeCapabilities,
  headingRef,
  children,
}: {
  current: FinanceViewId;
  title?: string;
  subtitle?: string;
  readOnlyNotice?: string;
  membership: Membership;
  writeCapabilities?: readonly string[];
  headingRef?: RefObject<HTMLHeadingElement | null>;
  children: ReactNode;
}) {
  const readOnly = writeCapabilities && !canChangeFinance(membership, ...writeCapabilities);
  const limitedByBranch =
    readOnly && writeCapabilities.some((item) => membership.capabilities.includes(item));
  return (
    <div className="business-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">{copy.eyebrow}</p>
          <h1 ref={headingRef} tabIndex={-1}>
            {title}
          </h1>
          <p className="muted">{subtitle}</p>
        </div>
      </div>
      <nav className="catalog-subnav" aria-label={copy.viewsLabel}>
        {views.map(({ id, to, icon: Icon }) => (
          <Link
            key={id}
            to={to}
            activeOptions={{ exact: true }}
            aria-current={current === id ? "page" : undefined}
            className="catalog-subnav-link"
          >
            <Icon aria-hidden="true" />
            <span>{copy[id].nav}</span>
          </Link>
        ))}
      </nav>
      {readOnly && (
        <p className="status lab-notice">{limitedByBranch ? copy.branchNotice : readOnlyNotice}</p>
      )}
      {children}
    </div>
  );
}

/** Warns before leaving a finance screen with an open form that has changes. */
export function useFinanceBlocker() {
  const unsaved = useUnsavedChangesController();
  return useBlocker({
    shouldBlockFn: ({ current, next }) =>
      unsaved.hasUnsavedChanges() && current.pathname !== next.pathname,
    withResolver: true,
    enableBeforeUnload: unsaved.anyDirty,
  });
}

/**
 * One confirmed action over a row, on top of the shared confirmation state machine: same operation id on a
 * retry, an explained conflict, a refreshed list, and the focus back on the result or on the button used.
 */
export function useFinanceAction<TRecord extends { id: string }>({
  membership,
  run,
  conflictMessage,
  successNotice,
  onApplied,
  onRejected,
  headingRef,
}: {
  membership: Membership;
  run: (record: TRecord, operationId: string) => Promise<unknown>;
  conflictMessage: string;
  successNotice: (record: TRecord) => string;
  onApplied?: (record: TRecord) => void;
  onRejected?: () => void;
  headingRef?: RefObject<HTMLHeadingElement | null>;
}) {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState("");
  const feedbackRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const refresh = () =>
    void queryClient.invalidateQueries({ queryKey: scopedQueryKey(membership, "finance") });

  // A mutation, so that an expired session or a lost permission reaches the shell.
  const mutation = useMutation({
    mutationFn: (vars: { record: TRecord; operationId: string }) =>
      run(vars.record, vars.operationId),
  });
  const action = useCatalogActivationToggle<TRecord>({
    executeToggle: async (record, _next, operationId) => {
      try {
        await mutation.mutateAsync({ record, operationId });
        return record;
      } catch (error) {
        throw isRevisionConflictError(error) ? explainedConflict(conflictMessage) : error;
      }
    },
    activeOf: () => false,
    onSuccess: (record) => {
      setNotice(successNotice(record));
      onApplied?.(record);
      refresh();
    },
    onError: () => {
      onRejected?.();
      refresh();
    },
  });

  function returnFocus() {
    window.setTimeout(() => {
      const trigger = triggerRef.current;
      (feedbackRef.current ?? (trigger?.isConnected ? trigger : headingRef?.current))?.focus();
    }, 0);
  }
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;

  const open = action.target !== null;
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) returnFocusRef.current();
    wasOpen.current = open;
  }, [open]);

  const { uncertain, blockedByUncertain, pending, discardUncertain } = action.command;
  const hasFeedback = Boolean(notice || action.errorMessage || uncertain);

  return {
    target: action.target,
    pending,
    /** Until an unconfirmed attempt is resolved no other row may start one. */
    locked: uncertain,
    request(record: TRecord, trigger: HTMLElement) {
      triggerRef.current = trigger;
      setNotice("");
      action.requestToggle(record);
    },
    /** For what is easy to undo, without asking first. */
    runNow(record: TRecord, trigger: HTMLElement) {
      triggerRef.current = trigger;
      setNotice("");
      void action.confirmToggle(record).then(returnFocus);
    },
    cancel: () => action.setTarget(null),
    confirm: () => void action.confirmToggle(),
    refresh,
    /** For the forms of the same screen, which share its messages and its focus. */
    begin(trigger: HTMLElement) {
      triggerRef.current = trigger;
      setNotice("");
    },
    finish(message = "") {
      setNotice(message);
      returnFocus();
    },
    feedback: hasFeedback && (
      <div ref={feedbackRef} tabIndex={-1}>
        {notice && (
          <p className="status lab-notice" role="status">
            {notice}
          </p>
        )}
        {action.errorMessage && (
          <p className="error" role="alert">
            {action.errorMessage}
          </p>
        )}
        {uncertain && (
          <UncertainOperationBanner
            blockedByEdit={blockedByUncertain}
            pending={pending}
            onRetryOriginal={() => void action.retryToggle().then(returnFocus)}
            onDiscard={() => {
              discardUncertain();
              refresh();
              returnFocus();
            }}
          />
        )}
      </div>
    ),
  };
}

export type FinanceAction<TRecord extends { id: string }> = ReturnType<
  typeof useFinanceAction<TRecord>
>;

export function FinanceDateFilter({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div className="filter-field filter-status">
      <label htmlFor={id}>{label}</label>
      <Input
        id={id}
        type="date"
        value={draft}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (next === "" || isFinanceDate(next)) onChange(next);
        }}
      />
    </div>
  );
}

export function FinanceDateRange({
  from,
  to,
  onChange,
}: {
  from: string;
  to: string;
  onChange: (range: { from?: string; to?: string }) => void;
}) {
  return (
    <>
      <FinanceDateFilter
        label={copy.filters.from}
        value={from}
        onChange={(value) => onChange({ from: value })}
      />
      <FinanceDateFilter
        label={copy.filters.to}
        value={to}
        onChange={(value) => onChange({ to: value })}
      />
    </>
  );
}

/** Every agency as options of a filter, with the selected one even when it could not be read. */
export function useAgencyOptions(
  membership: Membership,
  selected: string | undefined,
  { selectedName, enabled = true }: { selectedName?: string | null; enabled?: boolean } = {},
) {
  const partiesApi = useMemo(() => createPartiesApi(), []);
  const { data, isError } = useQuery({
    queryKey: scopedQueryKey(membership, "finance-agencies"),
    enabled,
    queryFn: ({ signal }) => loadAgenciesDirectory(partiesApi, membership, signal),
  });
  const agencies = (data?.agencies ?? []).map((agency) => ({
    value: agency.id,
    label: agency.name ?? es.catalog.rates.directoryUnavailableName,
  }));
  const known = !selected || agencies.some((agency) => agency.value === selected);
  return {
    options: known
      ? agencies
      : [{ value: selected, label: selectedName ?? copy.filters.selectedAgency }, ...agencies],
    notice: isError && <p className="help">{copy.filters.agenciesError}</p>,
  };
}

export const ROWS_PER_PAGE = 25;

/** A table over rows already read in full, one page at a time. */
export function PagedTable<T>({
  rows,
  page,
  onPageChange,
  toolbar,
  ...table
}: Omit<ComponentProps<typeof DataTable<T>>, "pagination" | "toolbarActions"> & {
  /** Kept by the caller when the page must survive leaving the screen. */
  page?: number;
  onPageChange?: (page: number) => void;
  toolbar?: (visible: readonly T[]) => ReactNode;
}) {
  const [ownPage, setOwnPage] = useState(1);
  const last = Math.max(1, Math.ceil(rows.length / ROWS_PER_PAGE));
  const current = Math.min(page ?? ownPage, last);
  const visible = rows.slice((current - 1) * ROWS_PER_PAGE, current * ROWS_PER_PAGE);
  return (
    <DataTable
      {...table}
      rows={visible}
      toolbarActions={toolbar?.(visible)}
      pagination={
        last > 1
          ? {
              page: current,
              hasMore: current < last,
              onPageChange: onPageChange ?? setOwnPage,
            }
          : undefined
      }
    />
  );
}

/** The code of a reservation, as a link only for whoever can open it. */
export function ReservationCode({
  membership,
  id,
  code,
}: {
  membership: Membership;
  id: string;
  code: string;
}) {
  return hasCapability(membership, "reservations.view") ? (
    <Link to="/app/reservaciones/$reservationId" params={{ reservationId: id }}>
      {code}
    </Link>
  ) : (
    code
  );
}

export const FINANCE_CURRENCIES = ["DOP", "USD"] as const;
const AGING_BUCKETS = [
  "not_due",
  "days_1_30",
  "days_31_60",
  "days_61_90",
  "days_over_90",
  "total",
] as const;
const PAYABLES_AGING_BUCKETS = [
  "days_0_30",
  "days_31_60",
  "days_61_90",
  "days_over_90",
  "total",
] as const;

/** One column for each range of overdue days; every row holds a single currency. */
export function agingBucketColumns<T extends FinanceAgingTotal>(): readonly DataTableColumn<T>[] {
  return AGING_BUCKETS.map((bucket) => ({
    key: bucket,
    header: copy.receivable.columns[bucket],
    align: "right",
    className: "tabular-amount",
    render: (row) =>
      bucket === "total" ? (
        <strong>{formatAmount(row.total, row.currency)}</strong>
      ) : (
        formatAmount(row[bucket], row.currency)
      ),
  }));
}

/** Payables still count days from each supplier invoice date. */
export function payablesAgingBucketColumns<
  T extends FinancePayablesAgingTotal,
>(): readonly DataTableColumn<T>[] {
  return PAYABLES_AGING_BUCKETS.map((bucket) => ({
    key: bucket,
    header: copy.suppliers.payables.columns[bucket],
    align: "right",
    className: "tabular-amount",
    render: (row) =>
      bucket === "total" ? (
        <strong>{formatAmount(row.total, row.currency)}</strong>
      ) : (
        formatAmount(row[bucket], row.currency)
      ),
  }));
}

export function CurrencySwitch({
  currency,
  label,
  onChange,
}: {
  currency: "DOP" | "USD";
  label: string;
  onChange: (next: "DOP" | "USD") => void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset would add a form control group to view buttons
    <div className="actions" role="group" aria-label={label}>
      {FINANCE_CURRENCIES.map((option) => (
        <Button
          key={option}
          variant={currency === option ? "primary" : "default"}
          aria-pressed={currency === option}
          onClick={() => onChange(option)}
        >
          {copy.billing.currencies[option]}
        </Button>
      ))}
    </div>
  );
}

/** What one customer owes in one currency, from any of its documents. */
export function StatementLink({
  customer,
  currency,
  children = copy.statement.open,
}: {
  customer: { agency_id: string | null; reservation_id: string | null };
  currency: "DOP" | "USD";
  children?: ReactNode;
}) {
  return (
    <Link
      to="/app/finanzas/por-cobrar/estado"
      search={{
        status: "all",
        from: "",
        to: "",
        journal: "",
        page: 1,
        agency: customer.agency_id ?? undefined,
        reservation: customer.reservation_id ?? undefined,
        currency,
      }}
    >
      {children}
    </Link>
  );
}
