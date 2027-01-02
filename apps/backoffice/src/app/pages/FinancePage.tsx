import { useMemo, useSyncExternalStore } from "react";
import { createFinanceApi } from "../../api/finance-api";
import { ApprovalsView } from "../../features/finance/ApprovalsView";
import { BillingView } from "../../features/finance/BillingView";
import { ClosingDetailView, ClosingsView } from "../../features/finance/ClosingsView";
import { CreditNoteDetailView, CreditNotesView } from "../../features/finance/CreditNotesView";
import { DepositDetailView, DepositsView } from "../../features/finance/DepositsView";
import {
  BalanceSheetView,
  CashFlowView,
  EntriesView,
  EntryDetailView,
  IncomeStatementView,
  TrialBalanceView,
} from "../../features/finance/EntriesView";
import { ExchangeRatesView } from "../../features/finance/ExchangeRatesView";
import { ExpenseDetailView, ExpensesView } from "../../features/finance/ExpensesView";
import { InvoiceExceptionsView } from "../../features/finance/InvoiceExceptionsView";
import { InvoiceDetailView, InvoicesView } from "../../features/finance/InvoicesView";
import { PayablesView, SupplierStatementView } from "../../features/finance/PayablesView";
import { PaymentTermsView } from "../../features/finance/PaymentTermsView";
import { PeriodsView } from "../../features/finance/PeriodsView";
import { ReceiptDetailView, ReceiptsView } from "../../features/finance/ReceiptsView";
import { ReceivableView, StatementView } from "../../features/finance/ReceivableView";
import { ReconciliationsView } from "../../features/finance/ReconciliationsView";
import { ReconciliationView } from "../../features/finance/ReconciliationView";
import { SupplierInvoiceDetail } from "../../features/finance/SupplierInvoiceDetail";
import { SupplierPaymentDetail } from "../../features/finance/SupplierPaymentDetail";
import { SupplierPaymentsView } from "../../features/finance/SupplierPaymentsView";
import { SupplierView } from "../../features/finance/SupplierView";
import { MovementsView, TreasuryView } from "../../features/finance/TreasuryView";
import { es } from "../../i18n/es";
import type {
  BalanceSheetUrlSearch,
  CashFlowUrlSearch,
  FinanceListView,
  FinanceUrlSearch,
  IncomeStatementUrlSearch,
  TrialBalanceUrlSearch,
} from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasSectionAccess } from "../navigation";
import { SectionUnavailablePage } from "./SectionUnavailablePage";

type ListView<TView extends FinanceListView> = {
  kind: TView;
  search: FinanceUrlSearch<TView>;
  onNavigateSearch: (next: FinanceUrlSearch<TView>) => void;
};
export type FinancePageView =
  | { [TView in FinanceListView]: ListView<TView> }[FinanceListView]
  | { kind: "entry"; entryId: string }
  | {
      kind: "trialBalance";
      search: TrialBalanceUrlSearch;
      onNavigateSearch: (next: TrialBalanceUrlSearch) => void;
    }
  | {
      kind: "incomeStatement";
      search: IncomeStatementUrlSearch;
      onNavigateSearch: (next: IncomeStatementUrlSearch) => void;
    }
  | {
      kind: "balanceSheet";
      search: BalanceSheetUrlSearch;
      onNavigateSearch: (next: BalanceSheetUrlSearch) => void;
    }
  | {
      kind: "cashFlow";
      search: CashFlowUrlSearch;
      onNavigateSearch: (next: CashFlowUrlSearch) => void;
    }
  | { kind: "credit"; noteId: string }
  | { kind: "paymentTerms" }
  | { kind: "receipt"; receiptId: string }
  | { kind: "treasury" }
  | { kind: "supplierInvoice"; invoiceId: string }
  | { kind: "supplierPayment"; paymentId: string }
  | { kind: "deposit"; depositId: string }
  | { kind: "expense"; expenseId: string }
  | { kind: "closing"; closingId: string }
  | { kind: "reconciliation"; reconciliationId: string }
  | { kind: "invoice"; invoiceId: string; serviceId?: string };

export function FinancePage({
  authGateway,
  view,
}: {
  authGateway: AuthGateway;
  view: FinancePageView;
}) {
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  if (snapshot.status !== "ready") return null;
  if (!hasSectionAccess(snapshot.membership, "finance")) {
    return <SectionUnavailablePage sectionId="finance" authGateway={authGateway} />;
  }
  return (
    <FinanceContent
      key={`${snapshot.membership.id}:${view.kind}`}
      view={view}
      membership={snapshot.membership}
      csrfToken={snapshot.csrfToken}
      userId={snapshot.identity.user_id}
    />
  );
}

const { treasury } = es.finance;
const titles = {
  supplierInvoices: es.finance.suppliers.sections.supplierInvoices,
  supplierChanges: es.finance.suppliers.sections.supplierChanges,
  supplierPayments: es.finance.suppliers.payments.title,
  payables: es.finance.suppliers.payables.title,
  supplierStatement: es.finance.suppliers.statement.title,
  supplierInvoice: es.finance.suppliers.detail,
  supplierPayment: es.finance.suppliers.payments.detailFallback,
  entry: es.finance.entries.detailFallback,
  trialBalance: es.finance.entries.trialBalance.title,
  incomeStatement: es.finance.entries.incomeStatement.title,
  balanceSheet: es.finance.entries.balanceSheet.title,
  cashFlow: es.finance.entries.cashFlow.title,
  invoice: es.finance.invoices.detailFallback,
  credit: es.finance.credits.detailFallback,
  receipt: es.finance.receipts.detailFallback,
  paymentTerms: es.finance.receivable.paymentTerms.title,
  movements: treasury.movements.tableTitle,
  deposits: treasury.deposits.title,
  deposit: treasury.deposits.detailFallback,
  expense: es.finance.expenses.detailFallback,
  closings: treasury.closings.title,
  closing: treasury.closings.detailFallback,
  reconciliations: treasury.reconciliations.title,
  reconciliation: treasury.reconciliations.detailFallback,
} as const;
const titleOf = (kind: FinancePageView["kind"]) =>
  kind in titles
    ? titles[kind as keyof typeof titles]
    : es.finance[kind as Exclude<typeof kind, keyof typeof titles>].title;

function FinanceContent({
  view,
  userId,
  ...actor
}: {
  view: FinancePageView;
} & Pick<Parameters<typeof ApprovalsView>[0], "membership" | "csrfToken" | "userId">) {
  const headingRef = useRouteMetadata(titleOf(view.kind));
  const financeApi = useMemo(() => createFinanceApi(), []);
  const shared = { ...actor, financeApi, headingRef };
  return (
    <div className="reservations-route-root">
      {view.kind === "rates" && (
        <ExchangeRatesView
          {...shared}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
        />
      )}
      {view.kind === "periods" && (
        <PeriodsView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "approvals" && (
        <ApprovalsView
          {...shared}
          userId={userId}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
        />
      )}
      {view.kind === "billing" && (
        <BillingView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "invoices" && (
        <InvoicesView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "invoice" && (
        <InvoiceDetailView {...shared} invoiceId={view.invoiceId} serviceId={view.serviceId} />
      )}
      {view.kind === "credits" && (
        <CreditNotesView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "credit" && (
        <CreditNoteDetailView key={view.noteId} {...shared} userId={userId} noteId={view.noteId} />
      )}
      {view.kind === "receipts" && (
        <ReceiptsView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "receipt" && (
        <ReceiptDetailView key={view.receiptId} {...shared} receiptId={view.receiptId} />
      )}
      {view.kind === "receivable" && (
        <ReceivableView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "statement" && (
        <StatementView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "paymentTerms" && <PaymentTermsView {...shared} />}
      {view.kind === "suppliers" && (
        <SupplierView<"suppliers"> {...shared} {...view} key={actor.membership.revision} />
      )}
      {view.kind === "supplierInvoices" && (
        <SupplierView<"supplierInvoices"> {...shared} {...view} key={actor.membership.revision} />
      )}
      {view.kind === "supplierChanges" && (
        <SupplierView<"supplierChanges"> {...shared} {...view} key={actor.membership.revision} />
      )}
      {view.kind === "supplierInvoice" && (
        <SupplierInvoiceDetail
          key={view.invoiceId}
          {...shared}
          invoiceId={view.invoiceId}
          userId={userId}
        />
      )}
      {view.kind === "supplierPayments" && (
        <SupplierPaymentsView {...shared} {...view} key={actor.membership.revision} />
      )}
      {view.kind === "supplierPayment" && (
        <SupplierPaymentDetail
          key={view.paymentId}
          {...shared}
          paymentId={view.paymentId}
          userId={userId}
        />
      )}
      {view.kind === "payables" && (
        <PayablesView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "supplierStatement" && (
        <SupplierStatementView
          {...shared}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
        />
      )}
      {view.kind === "treasury" && <TreasuryView {...shared} />}
      {view.kind === "movements" && (
        <MovementsView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "deposits" && (
        <DepositsView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "deposit" && (
        <DepositDetailView key={view.depositId} {...shared} depositId={view.depositId} />
      )}
      {view.kind === "expenses" && (
        <ExpensesView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "expense" && (
        <ExpenseDetailView key={view.expenseId} {...shared} expenseId={view.expenseId} />
      )}
      {view.kind === "closings" && (
        <ClosingsView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "closing" && (
        <ClosingDetailView key={view.closingId} {...shared} closingId={view.closingId} />
      )}
      {view.kind === "reconciliations" && (
        <ReconciliationsView
          {...shared}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
        />
      )}
      {view.kind === "reconciliation" && (
        <ReconciliationView
          key={view.reconciliationId}
          {...shared}
          reconciliationId={view.reconciliationId}
        />
      )}
      {view.kind === "exceptions" && (
        <InvoiceExceptionsView
          {...shared}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
        />
      )}
      {view.kind === "entries" && (
        <EntriesView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "trialBalance" && (
        <TrialBalanceView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "incomeStatement" && (
        <IncomeStatementView
          {...shared}
          search={view.search}
          onSearchChange={view.onNavigateSearch}
        />
      )}
      {view.kind === "balanceSheet" && (
        <BalanceSheetView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "cashFlow" && (
        <CashFlowView {...shared} search={view.search} onSearchChange={view.onNavigateSearch} />
      )}
      {view.kind === "entry" && <EntryDetailView {...shared} entryId={view.entryId} />}
    </div>
  );
}
