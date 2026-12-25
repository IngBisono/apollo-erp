import { useMemo, useSyncExternalStore } from "react";
import { createFinanceApi } from "../../api/finance-api";
import { ExchangeRatesView } from "../../features/finance/ExchangeRatesView";
import { PeriodsView } from "../../features/finance/PeriodsView";
import { es } from "../../i18n/es";
import type { FinanceUrlSearch } from "../../lib/url-filters";
import type { AuthGateway } from "../auth-gateway";
import { useRouteMetadata } from "../BusinessLayout";
import { hasSectionAccess } from "../navigation";
import { SectionUnavailablePage } from "./SectionUnavailablePage";

type ListView<TView extends "rates" | "periods"> = {
  kind: TView;
  search: FinanceUrlSearch<TView>;
  onNavigateSearch: (next: FinanceUrlSearch<TView>) => void;
};
export type FinancePageView = ListView<"rates"> | ListView<"periods">;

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
    />
  );
}

function FinanceContent({
  view,
  ...actor
}: {
  view: FinancePageView;
} & Pick<Parameters<typeof PeriodsView>[0], "membership" | "csrfToken">) {
  const headingRef = useRouteMetadata(es.finance[view.kind].title);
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
    </div>
  );
}
