import type { QueryClient } from "@tanstack/react-query";
import {
  createBrowserHistory,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import type { AuthGateway } from "./auth-gateway";
import { BusinessLayout } from "./BusinessLayout";
import { HomePage } from "./pages/HomePage";
import { BusinessNotFoundPage, SectionUnavailablePage } from "./pages/SectionUnavailablePage";

type RouterContext = {
  authGateway: AuthGateway;
  queryClient: QueryClient;
};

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
    component: () => <SectionUnavailablePage sectionId="catalog" authGateway={authGateway} />,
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
