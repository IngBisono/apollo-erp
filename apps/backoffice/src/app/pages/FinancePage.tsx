import { useMemo, useSyncExternalStore } from "react";
import { createFinanceApi } from "../../api/finance-api";
import { ApprovalsView } from "../../features/finance/ApprovalsView";
import { BillingView } from "../../features/finance/BillingView";
import { CreditNoteDetailView, CreditNotesView } from "../../features/finance/CreditNotesView";
import { EntriesView, EntryDetailView } from "../../features/finance/EntriesView";
import { ExchangeRatesView } from "../../features/finance/ExchangeRatesView";
import { InvoiceExceptionsView } from "../../features/finance/InvoiceExceptionsView";
import { InvoiceDetailView, InvoicesView } from "../../features/finance/InvoicesView";
import { PeriodsView } from "../../features/finance/PeriodsView";
import { ReceiptDetailView, ReceiptsView } from "../../features/finance/ReceiptsView";
import { ReceivableView, StatementView } from "../../features/finance/ReceivableView";
import { es } from "../../i18n/es";
import type { FinanceListView, FinanceUrlSearch } from "../../lib/url-filters";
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
  | { kind: "credit"; noteId: string }
  | { kind: "receipt"; receiptId: string }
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

function FinanceContent({
  view,
  userId,
  ...actor
}: {
  view: FinancePageView;
} & Pick<Parameters<typeof ApprovalsView>[0], "membership" | "csrfToken" | "userId">) {
  const headingRef = useRouteMetadata(
    view.kind === "entry"
      ? es.finance.entries.detailFallback
      : view.kind === "invoice"
        ? es.finance.invoices.detailFallback
        : view.kind === "credit"
          ? es.finance.credits.detailFallback
          : view.kind === "receipt"
            ? es.finance.receipts.detailFallback
            : es.finance[view.kind].title,
  );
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
      {view.kind === "entry" && <EntryDetailView {...shared} entryId={view.entryId} />}
    </div>
  );
}
