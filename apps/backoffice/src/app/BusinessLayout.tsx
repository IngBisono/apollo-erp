import { Link, Outlet, useLocation } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarCheck,
  Home,
  Layers3,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Shield,
  Truck,
  Wallet,
} from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "../components/Button";
import { profiles } from "../features/identity/context-navigation";
import { es } from "../i18n/es";
import { AppearanceControl } from "../theme/AppearanceControl";
import type { AuthGateway } from "./auth-gateway";
import { type BusinessSectionId, visibleBusinessSections } from "./navigation";
import { UnsavedChangesProvider, useUnsavedChangesController } from "./unsaved-changes";

const RouteFocusContext = createContext<{
  pendingFocusPath: string | null;
  markRouteFocusConsumed: (pathname: string) => void;
}>({
  pendingFocusPath: null,
  markRouteFocusConsumed: () => {},
});

export function useRouteMetadata(title: string) {
  const { pendingFocusPath, markRouteFocusConsumed } = useContext(RouteFocusContext);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Before the focus effect below: a screen reader must not announce the heading under the old title.
  useLayoutEffect(() => {
    document.title = `${title} · ${es.routes.titleSuffix}`;
  }, [title]);

  useLayoutEffect(() => {
    if (pendingFocusPath && headingRef.current) {
      headingRef.current.focus();
      markRouteFocusConsumed(pendingFocusPath);
    }
  }, [pendingFocusPath, markRouteFocusConsumed]);

  return headingRef;
}

const sectionIcons: Record<BusinessSectionId, typeof Home> = {
  home: Home,
  catalog: BookOpen,
  reservations: CalendarCheck,
  operations: Truck,
  finance: Wallet,
  settings: Settings,
};

function matchesDesktopBreakpoint(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return true;
  return window.matchMedia("(min-width: 901px)").matches;
}

export function BusinessLayout({
  authGateway,
  onNavigateExternal,
}: {
  authGateway: AuthGateway;
  onNavigateExternal: (to: string, options?: { replace?: boolean }) => void;
}) {
  return (
    <UnsavedChangesProvider>
      <BusinessLayoutInner authGateway={authGateway} onNavigateExternal={onNavigateExternal} />
    </UnsavedChangesProvider>
  );
}

function BusinessLayoutInner({
  authGateway,
  onNavigateExternal,
}: {
  authGateway: AuthGateway;
  onNavigateExternal: (to: string, options?: { replace?: boolean }) => void;
}) {
  const unsaved = useUnsavedChangesController();
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(matchesDesktopBreakpoint);
  const [switchingMembership, setSwitchingMembership] = useState(false);
  const [switchNotice, setSwitchNotice] = useState("");
  const [switchError, setSwitchError] = useState("");
  const sidebarId = useId();
  const membershipSelectId = useId();
  const toggleButtonRef = useRef<HTMLButtonElement>(null);
  const membershipSelectRef = useRef<HTMLSelectElement>(null);
  const restoreSelectFocusRef = useRef(false);
  const lastPathnameRef = useRef<string | null>(null);
  const pendingFocusPathRef = useRef<string | null>(null);
  const consumedPathRef = useRef<string | null>(null);

  const isNewRouteNavigation =
    lastPathnameRef.current !== null && lastPathnameRef.current !== location.pathname;
  const pendingFocusPath = isNewRouteNavigation ? location.pathname : pendingFocusPathRef.current;

  const markRouteFocusConsumed = useCallback((pathname: string) => {
    consumedPathRef.current = pathname;
    if (pendingFocusPathRef.current === pathname) {
      pendingFocusPathRef.current = null;
    }
  }, []);

  useLayoutEffect(() => {
    if (lastPathnameRef.current === null) {
      lastPathnameRef.current = location.pathname;
      return;
    }
    if (lastPathnameRef.current !== location.pathname) {
      lastPathnameRef.current = location.pathname;
      // Preserve pending focus only if the route's heading did not already mount and consume it
      // (for example, a React.lazy route suspended on first render).
      if (consumedPathRef.current !== location.pathname) {
        pendingFocusPathRef.current = location.pathname;
      }
      consumedPathRef.current = null;
      if (!matchesDesktopBreakpoint()) {
        setSidebarOpen(false);
      }
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!switchingMembership && restoreSelectFocusRef.current) {
      restoreSelectFocusRef.current = false;
      const active = document.activeElement;
      if (!active || active === document.body || active === membershipSelectRef.current) {
        membershipSelectRef.current?.focus();
      }
    }
  }, [switchingMembership]);

  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 901px)");
    if (!media) return;
    const onChange = (event: MediaQueryListEvent) => {
      setSidebarOpen(event.matches);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  if (snapshot.status !== "ready") {
    return null;
  }

  const { identity, membership } = snapshot;
  const sections = visibleBusinessSections(membership);

  async function performMembershipChange(nextId: string) {
    setSwitchingMembership(true);
    setSwitchNotice("");
    setSwitchError("");
    try {
      const selected = await authGateway.selectMembership(nextId);
      const current = authGateway.getSnapshot();
      if (
        selected.id === nextId &&
        current.status === "ready" &&
        current.membership.id === nextId
      ) {
        setSwitchNotice(es.routes.home.switchNotice);
      }
    } catch (error) {
      // Transient failure preserves the previous profile; superseded/auth failures do not show a transient error.
      const isAbort = error instanceof Error && error.name === "AbortError";
      if (!isAbort && authGateway.getSnapshot().status === "ready") {
        setSwitchError(es.auth.switchMembershipTransientError);
      }
    } finally {
      setSwitchingMembership(false);
    }
  }

  function handleMembershipChange(nextId: string) {
    if (!nextId || nextId === membership.id || switchingMembership) return;
    const initiatedFromSelect = document.activeElement === membershipSelectRef.current;
    unsaved.requestLeaveConfirmation(() => {
      restoreSelectFocusRef.current = initiatedFromSelect;
      void performMembershipChange(nextId);
    });
  }

  function handleLogout() {
    unsaved.requestLeaveConfirmation(() => {
      void authGateway.logout();
    });
  }

  return (
    <RouteFocusContext.Provider value={{ pendingFocusPath, markRouteFocusConsumed }}>
      <a href="#main" className="skip-link">
        {es.brand.skipToContent}
      </a>
      <header className="app-header business-header">
        <div className="business-header-left">
          <Button
            ref={toggleButtonRef}
            className="sidebar-toggle"
            aria-expanded={sidebarOpen}
            aria-controls={sidebarId}
            aria-label={sidebarOpen ? es.shell.toggleSidebarClose : es.shell.toggleSidebarOpen}
            onClick={() => setSidebarOpen((open) => !open)}
          >
            {sidebarOpen ? (
              <PanelLeftClose aria-hidden="true" />
            ) : (
              <PanelLeftOpen aria-hidden="true" />
            )}
          </Button>
          <span className="brand">
            <Layers3 aria-hidden="true" /> {es.brand.name}{" "}
            <span className="brand-detail">/ {es.brand.detail}</span>
          </span>
        </div>

        <div className="header-tools">
          {identity.memberships.length > 1 ? (
            <label className="appearance-control" htmlFor={membershipSelectId}>
              {es.auth.switchMembershipLabel}
              <select
                ref={membershipSelectRef}
                id={membershipSelectId}
                className="input"
                value={membership.id}
                disabled={switchingMembership}
                onChange={(event) => handleMembershipChange(event.target.value)}
              >
                {identity.memberships.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label} · {item.scope.branch_id ?? es.auth.allOperator}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="environment">
              {profiles[membership.profile]} · {membership.scope.branch_id ?? es.auth.allOperator}
            </span>
          )}
          <AppearanceControl />
          <Button onClick={handleLogout}>
            <LogOut aria-hidden="true" />
            {es.auth.logout}
          </Button>
        </div>
      </header>

      <div className={sidebarOpen ? "business-shell" : "business-shell sidebar-collapsed"}>
        <aside
          id={sidebarId}
          className="business-sidebar"
          hidden={!sidebarOpen}
          onKeyDown={(event) => {
            if (event.key === "Escape" && sidebarOpen) {
              setSidebarOpen(false);
              toggleButtonRef.current?.focus();
            }
          }}
        >
          <p className="eyebrow">{es.shell.sidebarTitle}</p>

          <nav aria-label={es.shell.navigationLabel} className="sidebar-nav">
            {sections.map((section) => {
              const Icon = sectionIcons[section.id];
              return (
                <Link
                  key={section.id}
                  to={section.to}
                  className="sidebar-link"
                  activeProps={{ className: "sidebar-link is-active", "aria-current": "page" }}
                  activeOptions={{ exact: section.to === "/app" }}
                >
                  <Icon aria-hidden="true" />
                  <span>{section.label}</span>
                </Link>
              );
            })}
            {sections.length <= 1 && (
              <p className="help sidebar-empty">{es.shell.noVisibleSections}</p>
            )}
          </nav>

          <div className="sidebar-footer">
            <a
              href="/access"
              className="sidebar-secondary-link"
              onClick={(event) => {
                event.preventDefault();
                unsaved.requestLeaveConfirmation(() => {
                  onNavigateExternal("/access");
                });
              }}
            >
              <Shield aria-hidden="true" />
              <span>{es.auth.manageAccess}</span>
            </a>
          </div>
        </aside>

        <main id="main" className="business-main" tabIndex={-1}>
          {switchError && (
            <p className="error" role="alert">
              {switchError}
            </p>
          )}
          {switchNotice && (
            <p className="status lab-notice" role="status">
              {switchNotice}
            </p>
          )}
          <div
            key={`${membership.id}:${membership.revision}`}
            className="business-content-boundary"
          >
            <Outlet />
          </div>
        </main>
      </div>

      <footer>{es.brand.footer}</footer>
    </RouteFocusContext.Provider>
  );
}
