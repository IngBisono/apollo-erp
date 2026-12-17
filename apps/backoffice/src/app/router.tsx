import type { QueryClient } from "@tanstack/react-query";
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
  stripSearchParams,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import { lazy, Suspense } from "react";
import { StatePanel } from "../components/StatePanel";
import { es } from "../i18n/es";
import { defaultCatalogUrlSearch, parseCatalogUrlSearch } from "../lib/url-filters";
import type { AuthGateway } from "./auth-gateway";
import { BusinessLayout } from "./BusinessLayout";
import { HomePage } from "./pages/HomePage";
import { BusinessNotFoundPage, SectionUnavailablePage } from "./pages/SectionUnavailablePage";

const CatalogPage = lazy(() =>
  import("./pages/CatalogPage").then((module) => ({ default: module.CatalogPage })),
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
    component: () => <SectionUnavailablePage sectionId="reservations" authGateway={authGateway} />,
  });

  const operationsRoute = createRoute({
    getParentRoute: () => appLayoutRoute,
    path: "/operaciones",
    component: () => <SectionUnavailablePage sectionId="operations" authGateway={authGateway} />,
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
      operationsRoute,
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
