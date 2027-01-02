import type { QueryClient } from "@tanstack/react-query";
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
  type SearchMiddleware,
  stripSearchParams,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";
import { StatePanel } from "../components/StatePanel";
import { todayInSantoDomingo } from "../features/catalog/catalog-format";
import { es } from "../i18n/es";
import {
  type BalanceSheetUrlSearch,
  type CashFlowUrlSearch,
  createDefaultOperationsUrlSearch,
  defaultCatalogUrlSearch,
  defaultFleetUrlSearch,
  type FinanceListView,
  type FinanceUrlSearch,
  type FleetUrlSearch,
  type IncomeStatementUrlSearch,
  isPrivateReservationSearch,
  type OperationsUrlSearch,
  parseBalanceSheetUrlSearch,
  parseCashFlowUrlSearch,
  parseCatalogUrlSearch,
  parseFinanceUrlSearch,
  parseFleetUrlSearch,
  parseIncomeStatementUrlSearch,
  parseInvoiceUrlSearch,
  parseOperationsUrlSearch,
  parseReservationsRouteSearch,
  parseReservationType,
  parseServiceCostsUrlSearch,
  parseTrialBalanceUrlSearch,
  parseUnplannedUrlSearch,
  type ReservationsRouteSearch,
  type ReservationsUrlSearch,
  serializeBalanceSheetUrlSearch,
  serializeCashFlowUrlSearch,
  serializeFinanceUrlSearch,
  serializeFleetUrlSearch,
  serializeIncomeStatementUrlSearch,
  serializeReservationsRouteSearch,
  serializeServiceCostsUrlSearch,
  serializeTrialBalanceUrlSearch,
  serializeUnplannedUrlSearch,
  type TrialBalanceUrlSearch,
} from "../lib/url-filters";
import type { AuthGateway } from "./auth-gateway";
import { BusinessLayout } from "./BusinessLayout";
import type { FinancePageView } from "./pages/FinancePage";
import { HomePage } from "./pages/HomePage";
import type { OperationsPageView } from "./pages/OperationsPage";
import type { ReservationsPageView } from "./pages/ReservationsPage";
import { BusinessNotFoundPage } from "./pages/SectionUnavailablePage";

const CatalogPage = lazy(() =>
  import("./pages/CatalogPage").then((module) => ({ default: module.CatalogPage })),
);

const ReservationsPage = lazy(() =>
  import("./pages/ReservationsPage").then((module) => ({ default: module.ReservationsPage })),
);

const OperationsPage = lazy(() =>
  import("./pages/OperationsPage").then((module) => ({ default: module.OperationsPage })),
);

const FinancePage = lazy(() =>
  import("./pages/FinancePage").then((module) => ({ default: module.FinancePage })),
);

const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((module) => ({ default: module.SettingsPage })),
);

type RouterContext = {
  authGateway: AuthGateway;
  queryClient: QueryClient;
};

function CatalogRouteView({ authGateway }: { authGateway: AuthGateway }) {
  const rawSearch = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const search = parseCatalogUrlSearch(rawSearch);

  return (
    <Suspense fallback={<StatePanel kind="loading" title={es.catalog.zones.loadingTitle} />}>
      <CatalogPage
        authGateway={authGateway}
        search={search}
        onNavigateSearch={(next) =>
          void navigate({
            to: "/app/catalogo",
            search: next as never,
            replace: true,
          })
        }
      />
    </Suspense>
  );
}

function ReservationsRouteView({
  authGateway,
  buildView,
}: {
  authGateway: AuthGateway;
  buildView: () => ReservationsPageView;
}) {
  return (
    <Suspense fallback={<StatePanel kind="loading" title={es.reservations.loadingTitle} />}>
      <ReservationsPage authGateway={authGateway} view={buildView()} />
    </Suspense>
  );
}

function ReservationsIndexRouteView({
  authGateway,
  search,
}: {
  authGateway: AuthGateway;
  search: ReservationsRouteSearch;
}) {
  const navigate = useNavigate();
  // Searches by a person's name live only here: a reload or leaving the list forgets them.
  const [privateSearch, setPrivateSearch] = useState<ReservationsUrlSearch | null>(null);
  useEffect(() => {
    if (search.view === "calendar") setPrivateSearch(null);
  }, [search.view]);
  const navigateSearch = (next: ReservationsRouteSearch) =>
    navigate({
      to: "/app/reservaciones",
      search: serializeReservationsRouteSearch(next) as never,
      replace: true,
    });
  const onNavigateList = (next: ReservationsUrlSearch) => {
    const isPrivate = isPrivateReservationSearch(next.search_by);
    if (isPrivate) setPrivateSearch(next);
    void navigateSearch({ ...next, view: "list" }).then(() => {
      // Forgotten only once the address has changed, so the list never asks for a state in between.
      if (!isPrivate) {
        setPrivateSearch((current) => (current === privateSearch ? null : current));
      }
    });
  };

  return (
    <ReservationsRouteView
      authGateway={authGateway}
      buildView={() =>
        search.view === "list"
          ? {
              kind: "list",
              search:
                privateSearch && !search.search_by
                  ? {
                      ...search,
                      search_by: privateSearch.search_by,
                      search: privateSearch.search,
                      search_destination: "",
                    }
                  : search,
              onNavigateSearch: onNavigateList,
            }
          : {
              kind: "calendar",
              search,
              onNavigateSearch: (next) => void navigateSearch({ ...next, view: "calendar" }),
              onNavigateList,
            }
      }
    />
  );
}

function OperationsRouteView({
  authGateway,
  buildView,
}: {
  authGateway: AuthGateway;
  buildView: () => OperationsPageView;
}) {
  return (
    <Suspense fallback={<StatePanel kind="loading" title={es.operations.table.loadingTitle} />}>
      <OperationsPage authGateway={authGateway} view={buildView()} />
    </Suspense>
  );
}

function OperationsListRouteView({ authGateway }: { authGateway: AuthGateway }) {
  const rawSearch = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const search = parseOperationsUrlSearch(rawSearch);

  return (
    <OperationsRouteView
      authGateway={authGateway}
      buildView={() => ({
        kind: "list",
        search,
        onNavigateSearch: (next) =>
          void navigate({
            to: "/app/operaciones",
            search: () => next,
            replace: true,
          }),
      })}
    />
  );
}

const normalizeOperationsSearchMiddleware: SearchMiddleware<OperationsUrlSearch> = ({
  search,
  next,
}) => {
  const normalized = parseOperationsUrlSearch(next(search));
  return stripSearchParams<OperationsUrlSearch>({
    ...createDefaultOperationsUrlSearch(),
    date: todayInSantoDomingo(),
  })({ search: normalized, next: () => normalized });
};

function OperationsFleetRouteView({
  authGateway,
  kind,
}: {
  authGateway: AuthGateway;
  kind: "drivers" | "vehicles";
}) {
  const rawSearch = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const search = parseFleetUrlSearch(rawSearch);
  const targetTo = kind === "drivers" ? "/app/operaciones/choferes" : "/app/operaciones/vehiculos";
  const hasUnknownQueryParam = Object.keys(rawSearch).some(
    (key) => key !== "status" && key !== "page",
  );

  useEffect(() => {
    if (!hasUnknownQueryParam) return;
    void navigate({
      to: targetTo,
      search: serializeFleetUrlSearch(search) as never,
      replace: true,
    });
  }, [hasUnknownQueryParam, navigate, search, targetTo]);

  return (
    <OperationsRouteView
      authGateway={authGateway}
      buildView={() => ({
        kind,
        search,
        onNavigateSearch: (next) =>
          void navigate({
            to: targetTo,
            search: serializeFleetUrlSearch(next) as never,
            replace: true,
          }),
      })}
    />
  );
}

function FinanceRouteView({
  authGateway,
  view,
}: {
  authGateway: AuthGateway;
  view: FinancePageView;
}) {
  return (
    <Suspense fallback={<StatePanel kind="loading" title={es.patterns.table.defaultLoading} />}>
      <FinancePage authGateway={authGateway} view={view} />
    </Suspense>
  );
}

/** Anything the finance lists do not filter by is dropped from the address. */
function financeSearchOptions<TView extends FinanceListView>(view: TView) {
  const middleware: SearchMiddleware<FinanceUrlSearch<TView>> = ({ search, next }) =>
    serializeFinanceUrlSearch(view, parseFinanceUrlSearch(view, next(search))) as never;
  return {
    validateSearch: (search: Record<string, unknown>) => parseFinanceUrlSearch(view, search),
    search: { middlewares: [middleware] },
  };
}

export function createBusinessRouter(options: {
  authGateway: AuthGateway;
  queryClient: QueryClient;
  onNavigateExternal: (to: string) => void;
  history?: RouterHistory;
}) {
  const { authGateway, queryClient, onNavigateExternal, history } = options;

  const rootRoute = createRootRouteWithContext<RouterContext>()({});

  const appLayoutRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/app",
    beforeLoad: ({ location }) => {
      const status = authGateway.getSnapshot().status;
      if (status === "unauthenticated" || status === "needs_membership") {
        authGateway.navigateToLogin(location.href, { replace: true });
      }
    },
    component: () => (
      <BusinessLayout authGateway={authGateway} onNavigateExternal={onNavigateExternal} />
    ),
  });

  const homeRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/",
    component: () => <HomePage authGateway={authGateway} />,
  });

  const catalogRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/catalogo",
    validateSearch: parseCatalogUrlSearch,
    search: {
      middlewares: [stripSearchParams(defaultCatalogUrlSearch)],
    },
    component: () => <CatalogRouteView authGateway={authGateway} />,
  });

  const reservationsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/reservaciones",
    validateSearch: parseReservationsRouteSearch,
    search: {
      middlewares: [
        ({ search, next }) =>
          serializeReservationsRouteSearch(parseReservationsRouteSearch(next(search))) as never,
      ],
    },
    component: function ReservationsIndexRouteComp() {
      const search = reservationsRoute.useSearch();
      return <ReservationsIndexRouteView authGateway={authGateway} search={search} />;
    },
  });

  const reservationsCreateRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/reservaciones/nueva",
    validateSearch: (search: Record<string, unknown>) => ({
      type: parseReservationType(search.type),
    }),
    component: function ReservationCreateRouteComp() {
      const { type } = reservationsCreateRoute.useSearch();
      return (
        <ReservationsRouteView
          authGateway={authGateway}
          buildView={() => ({ kind: "create", initialType: type })}
        />
      );
    },
  });

  const reservationsDetailRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/reservaciones/$reservationId",
    component: function ReservationDetailRouteComp() {
      const { reservationId } = reservationsDetailRoute.useParams();
      return (
        <ReservationsRouteView
          authGateway={authGateway}
          buildView={() => ({ kind: "detail", reservationId })}
        />
      );
    },
  });

  const reservationsEditRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/reservaciones/$reservationId/editar",
    component: function ReservationEditRouteComp() {
      const { reservationId } = reservationsEditRoute.useParams();
      return (
        <ReservationsRouteView
          authGateway={authGateway}
          buildView={() => ({ kind: "edit", reservationId })}
        />
      );
    },
  });

  const reservationsReactivateRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/reservaciones/$reservationId/reactivar",
    component: function ReservationReactivateRouteComp() {
      const { reservationId } = reservationsReactivateRoute.useParams();
      return (
        <ReservationsRouteView
          authGateway={authGateway}
          buildView={() => ({ kind: "reactivate", reservationId })}
        />
      );
    },
  });

  const operationsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones",
    validateSearch: parseOperationsUrlSearch,
    search: {
      middlewares: [normalizeOperationsSearchMiddleware],
    },
    component: () => <OperationsListRouteView authGateway={authGateway} />,
  });

  const operationsUnplannedRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones/sin-regularizar",
    validateSearch: parseUnplannedUrlSearch,
    search: {
      middlewares: [
        ({ search, next }) =>
          serializeUnplannedUrlSearch(parseUnplannedUrlSearch(next(search))) as never,
      ],
    },
    component: function OperationsUnplannedRouteComp() {
      const search = operationsUnplannedRoute.useSearch();
      const navigate = useNavigate();
      return (
        <OperationsRouteView
          authGateway={authGateway}
          buildView={() => ({
            kind: "unplanned",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/operaciones/sin-regularizar",
                search: serializeUnplannedUrlSearch(next) as never,
                replace: true,
              }),
          })}
        />
      );
    },
  });

  const operationsCostsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones/costos",
    validateSearch: (search: Record<string, unknown>) => parseServiceCostsUrlSearch(search),
    search: {
      middlewares: [
        ({ search, next }) =>
          serializeServiceCostsUrlSearch(parseServiceCostsUrlSearch(next(search))) as never,
      ],
    },
    component: function OperationsCostsRouteComp() {
      const search = operationsCostsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <OperationsRouteView
          authGateway={authGateway}
          buildView={() => ({
            kind: "costs",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/operaciones/costos",
                search: serializeServiceCostsUrlSearch(next) as never,
                replace: true,
              }),
          })}
        />
      );
    },
  });

  const operationsRegisterRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones/registrar",
    validateSearch: () => ({}),
    component: () => (
      <OperationsRouteView authGateway={authGateway} buildView={() => ({ kind: "register" })} />
    ),
  });

  const operationsDriversRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones/choferes",
    validateSearch: parseFleetUrlSearch,
    search: {
      middlewares: [stripSearchParams<FleetUrlSearch>(defaultFleetUrlSearch)],
    },
    component: () => <OperationsFleetRouteView authGateway={authGateway} kind="drivers" />,
  });

  const operationsVehiclesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones/vehiculos",
    validateSearch: parseFleetUrlSearch,
    search: {
      middlewares: [stripSearchParams<FleetUrlSearch>(defaultFleetUrlSearch)],
    },
    component: () => <OperationsFleetRouteView authGateway={authGateway} kind="vehicles" />,
  });

  const operationsDetailRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones/$serviceId",
    component: function OperationDetailRouteComp() {
      const { serviceId } = operationsDetailRoute.useParams();
      return (
        <OperationsRouteView
          authGateway={authGateway}
          buildView={() => ({ kind: "detail", serviceId })}
        />
      );
    },
  });

  const financeRatesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas",
    ...financeSearchOptions("rates"),
    component: function FinanceRatesRouteComp() {
      const search = financeRatesRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "rates",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financePeriodsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/meses",
    ...financeSearchOptions("periods"),
    component: function FinancePeriodsRouteComp() {
      const search = financePeriodsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "periods",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/meses", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeApprovalsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/aprobaciones",
    ...financeSearchOptions("approvals"),
    component: function FinanceApprovalsRouteComp() {
      const search = financeApprovalsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "approvals",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/aprobaciones", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeBillingRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/por-facturar",
    ...financeSearchOptions("billing"),
    component: function FinanceBillingRouteComp() {
      const search = financeBillingRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "billing",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/por-facturar", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeInvoicesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/facturas",
    ...financeSearchOptions("invoices"),
    component: function FinanceInvoicesRouteComp() {
      const search = financeInvoicesRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "invoices",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/facturas", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeExceptionsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/facturas/cambios",
    ...financeSearchOptions("exceptions"),
    component: function FinanceExceptionsRouteComp() {
      const search = financeExceptionsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "exceptions",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/facturas/cambios", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeCreditsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/notas",
    ...financeSearchOptions("credits"),
    component: function FinanceCreditsRouteComp() {
      const search = financeCreditsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "credits",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/notas", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeCreditRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/notas/$noteId",
    component: function FinanceCreditRouteComp() {
      const { noteId } = financeCreditRoute.useParams();
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "credit", noteId }} />;
    },
  });

  const financeReceiptsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/cobros",
    ...financeSearchOptions("receipts"),
    component: function FinanceReceiptsRouteComp() {
      const search = financeReceiptsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "receipts",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/cobros", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeReceivableRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/por-cobrar",
    ...financeSearchOptions("receivable"),
    component: function FinanceReceivableRouteComp() {
      const search = financeReceivableRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "receivable",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/por-cobrar", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeStatementRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/por-cobrar/estado",
    ...financeSearchOptions("statement"),
    component: function FinanceStatementRouteComp() {
      const search = financeStatementRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "statement",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/por-cobrar/estado", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financePaymentTermsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/por-cobrar/plazos",
    component: function FinancePaymentTermsRouteComp() {
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "paymentTerms" }} />;
    },
  });

  const financeReceiptRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/cobros/$receiptId",
    component: function FinanceReceiptRouteComp() {
      const { receiptId } = financeReceiptRoute.useParams();
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "receipt", receiptId }} />;
    },
  });

  const suppliersRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores",
    ...financeSearchOptions("suppliers"),
    component: function SuppliersRoute() {
      const search = suppliersRoute.useSearch();
      const navigate = suppliersRoute.useNavigate();
      const onNavigateSearch = (next: typeof search) =>
        void navigate({ search: next, replace: true });
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "suppliers", search, onNavigateSearch }}
        />
      );
    },
  });

  const supplierInvoicesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/facturas",
    ...financeSearchOptions("supplierInvoices"),
    component: function SupplierInvoicesRoute() {
      const search = supplierInvoicesRoute.useSearch();
      const navigate = supplierInvoicesRoute.useNavigate();
      const onNavigateSearch = (next: typeof search) =>
        void navigate({ search: next, replace: true });
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "supplierInvoices", search, onNavigateSearch }}
        />
      );
    },
  });

  const supplierChangesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/cambios",
    ...financeSearchOptions("supplierChanges"),
    component: function SupplierChangesRoute() {
      const search = supplierChangesRoute.useSearch();
      const navigate = supplierChangesRoute.useNavigate();
      const onNavigateSearch = (next: typeof search) =>
        void navigate({ search: next, replace: true });
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "supplierChanges", search, onNavigateSearch }}
        />
      );
    },
  });

  const supplierInvoiceRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/facturas/$invoiceId",
    component: function SupplierInvoiceRoute() {
      const { invoiceId } = supplierInvoiceRoute.useParams();
      return (
        <FinanceRouteView authGateway={authGateway} view={{ kind: "supplierInvoice", invoiceId }} />
      );
    },
  });

  const supplierPaymentsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/pagos",
    ...financeSearchOptions("supplierPayments"),
    component: function SupplierPaymentsRoute() {
      const search = supplierPaymentsRoute.useSearch();
      const navigate = supplierPaymentsRoute.useNavigate();
      const onNavigateSearch = (next: typeof search) =>
        void navigate({ search: next, replace: true });
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "supplierPayments", search, onNavigateSearch }}
        />
      );
    },
  });

  const supplierPaymentRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/pagos/$paymentId",
    component: function SupplierPaymentRoute() {
      const { paymentId } = supplierPaymentRoute.useParams();
      return (
        <FinanceRouteView authGateway={authGateway} view={{ kind: "supplierPayment", paymentId }} />
      );
    },
  });

  const payablesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/por-pagar",
    ...financeSearchOptions("payables"),
    component: function PayablesRoute() {
      const search = payablesRoute.useSearch();
      const navigate = payablesRoute.useNavigate();
      const onNavigateSearch = (next: typeof search) =>
        void navigate({ search: next, replace: true });
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "payables", search, onNavigateSearch }}
        />
      );
    },
  });

  const supplierStatementRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/proveedores/por-pagar/estado",
    ...financeSearchOptions("supplierStatement"),
    component: function SupplierStatementRoute() {
      const search = supplierStatementRoute.useSearch();
      const navigate = supplierStatementRoute.useNavigate();
      const onNavigateSearch = (next: typeof search) =>
        void navigate({ search: next, replace: true });
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "supplierStatement", search, onNavigateSearch }}
        />
      );
    },
  });

  const financeTreasuryRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja",
    component: () => <FinanceRouteView authGateway={authGateway} view={{ kind: "treasury" }} />,
  });

  const financeMovementsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/movimientos",
    ...financeSearchOptions("movements"),
    component: function FinanceMovementsRouteComp() {
      const search = financeMovementsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "movements",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/caja/movimientos", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeDepositsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/depositos",
    ...financeSearchOptions("deposits"),
    component: function FinanceDepositsRouteComp() {
      const search = financeDepositsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "deposits",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/caja/depositos", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeDepositRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/depositos/$depositId",
    component: function FinanceDepositRouteComp() {
      const { depositId } = financeDepositRoute.useParams();
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "deposit", depositId }} />;
    },
  });

  const financeExpensesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/gastos",
    ...financeSearchOptions("expenses"),
    component: function FinanceExpensesRouteComp() {
      const search = financeExpensesRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "expenses",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/gastos", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeExpenseRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/gastos/$expenseId",
    component: function FinanceExpenseRouteComp() {
      const { expenseId } = financeExpenseRoute.useParams();
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "expense", expenseId }} />;
    },
  });

  const financeClosingsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/cierres",
    ...financeSearchOptions("closings"),
    component: function FinanceClosingsRouteComp() {
      const search = financeClosingsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "closings",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/caja/cierres", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeClosingRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/cierres/$closingId",
    component: function FinanceClosingRouteComp() {
      const { closingId } = financeClosingRoute.useParams();
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "closing", closingId }} />;
    },
  });

  const financeReconciliationsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/conciliaciones",
    ...financeSearchOptions("reconciliations"),
    component: function FinanceReconciliationsRouteComp() {
      const search = financeReconciliationsRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "reconciliations",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/finanzas/caja/conciliaciones",
                search: next,
                replace: true,
              }),
          }}
        />
      );
    },
  });

  const financeReconciliationRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/caja/conciliaciones/$reconciliationId",
    component: function FinanceReconciliationRouteComp() {
      const { reconciliationId } = financeReconciliationRoute.useParams();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "reconciliation", reconciliationId }}
        />
      );
    },
  });

  const financeInvoiceRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/facturas/$invoiceId",
    validateSearch: parseInvoiceUrlSearch,
    component: function FinanceInvoiceRouteComp() {
      const { invoiceId } = financeInvoiceRoute.useParams();
      const { service } = financeInvoiceRoute.useSearch();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{ kind: "invoice", invoiceId, serviceId: service }}
        />
      );
    },
  });

  const financeEntriesRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/asientos",
    ...financeSearchOptions("entries"),
    component: function FinanceEntriesRouteComp() {
      const search = financeEntriesRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "entries",
            search,
            onNavigateSearch: (next) =>
              void navigate({ to: "/app/finanzas/asientos", search: next, replace: true }),
          }}
        />
      );
    },
  });

  const financeEntryRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/asientos/$entryId",
    component: function FinanceEntryRouteComp() {
      const { entryId } = financeEntryRoute.useParams();
      return <FinanceRouteView authGateway={authGateway} view={{ kind: "entry", entryId }} />;
    },
  });

  const trialBalanceSearchMiddleware: SearchMiddleware<TrialBalanceUrlSearch> = ({
    search,
    next,
  }) => serializeTrialBalanceUrlSearch(parseTrialBalanceUrlSearch(next(search))) as never;

  const financeTrialBalanceRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/asientos/balance",
    validateSearch: (search: Record<string, unknown>) => parseTrialBalanceUrlSearch(search),
    search: { middlewares: [trialBalanceSearchMiddleware] },
    component: function FinanceTrialBalanceRouteComp() {
      const search = financeTrialBalanceRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "trialBalance",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/finanzas/asientos/balance",
                search: next,
                replace: true,
              }),
          }}
        />
      );
    },
  });

  const incomeStatementSearchMiddleware: SearchMiddleware<IncomeStatementUrlSearch> = ({
    search,
    next,
  }) => serializeIncomeStatementUrlSearch(parseIncomeStatementUrlSearch(next(search))) as never;

  const financeIncomeStatementRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/asientos/resultados",
    validateSearch: (search: Record<string, unknown>) => parseIncomeStatementUrlSearch(search),
    search: { middlewares: [incomeStatementSearchMiddleware] },
    component: function FinanceIncomeStatementRouteComp() {
      const search = financeIncomeStatementRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "incomeStatement",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/finanzas/asientos/resultados",
                search: next,
                replace: true,
              }),
          }}
        />
      );
    },
  });

  const balanceSheetSearchMiddleware: SearchMiddleware<BalanceSheetUrlSearch> = ({
    search,
    next,
  }) => serializeBalanceSheetUrlSearch(parseBalanceSheetUrlSearch(next(search))) as never;

  const financeBalanceSheetRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/asientos/balance-general",
    validateSearch: (search: Record<string, unknown>) => parseBalanceSheetUrlSearch(search),
    search: { middlewares: [balanceSheetSearchMiddleware] },
    component: function FinanceBalanceSheetRouteComp() {
      const search = financeBalanceSheetRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "balanceSheet",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/finanzas/asientos/balance-general",
                search: next,
                replace: true,
              }),
          }}
        />
      );
    },
  });

  const cashFlowSearchMiddleware: SearchMiddleware<CashFlowUrlSearch> = ({ search, next }) =>
    serializeCashFlowUrlSearch(parseCashFlowUrlSearch(next(search))) as never;

  const financeCashFlowRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/finanzas/asientos/flujo-efectivo",
    validateSearch: (search: Record<string, unknown>) => parseCashFlowUrlSearch(search),
    search: { middlewares: [cashFlowSearchMiddleware] },
    component: function FinanceCashFlowRouteComp() {
      const search = financeCashFlowRoute.useSearch();
      const navigate = useNavigate();
      return (
        <FinanceRouteView
          authGateway={authGateway}
          view={{
            kind: "cashFlow",
            search,
            onNavigateSearch: (next) =>
              void navigate({
                to: "/app/finanzas/asientos/flujo-efectivo",
                search: next,
                replace: true,
              }),
          }}
        />
      );
    },
  });

  const voucherSettingsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/ajustes/voucher",
    component: () => (
      <Suspense
        fallback={<StatePanel kind="loading" title={es.reservations.voucherSettings.loading} />}
      >
        <SettingsPage authGateway={authGateway} />
      </Suspense>
    ),
  });

  const catchAllRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/$",
    component: BusinessNotFoundPage,
  });

  const routeTree = rootRoute.addChildren([
    appLayoutRoute.addChildren([
      homeRoute,
      catalogRoute,
      reservationsRoute,
      reservationsCreateRoute,
      reservationsDetailRoute,
      reservationsEditRoute,
      reservationsReactivateRoute,
      operationsRoute,
      operationsUnplannedRoute,
      operationsCostsRoute,
      operationsRegisterRoute,
      operationsDriversRoute,
      operationsVehiclesRoute,
      operationsDetailRoute,
      financeRatesRoute,
      financePeriodsRoute,
      financeApprovalsRoute,
      financeBillingRoute,
      financeInvoicesRoute,
      financeExceptionsRoute,
      financeInvoiceRoute,
      financeCreditsRoute,
      financeCreditRoute,
      financeReceiptsRoute,
      financeReceiptRoute,
      financeReceivableRoute,
      financeStatementRoute,
      financePaymentTermsRoute,
      suppliersRoute,
      supplierInvoicesRoute,
      supplierChangesRoute,
      supplierInvoiceRoute,
      supplierPaymentsRoute,
      supplierPaymentRoute,
      payablesRoute,
      supplierStatementRoute,
      financeTreasuryRoute,
      financeMovementsRoute,
      financeDepositsRoute,
      financeDepositRoute,
      financeExpensesRoute,
      financeExpenseRoute,
      financeClosingsRoute,
      financeClosingRoute,
      financeReconciliationsRoute,
      financeReconciliationRoute,
      financeEntriesRoute,
      financeTrialBalanceRoute,
      financeIncomeStatementRoute,
      financeBalanceSheetRoute,
      financeCashFlowRoute,
      financeEntryRoute,
      voucherSettingsRoute,
      catchAllRoute,
    ]),
  ]);

  return createRouter({
    routeTree,
    context: { authGateway, queryClient },
    history:
      history ??
      (typeof window !== "undefined"
        ? createBrowserHistory()
        : createMemoryHistory({ initialEntries: ["/app"] })),
    defaultNotFoundComponent: BusinessNotFoundPage,
  });
}
