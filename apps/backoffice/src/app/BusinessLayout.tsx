import { Link, Outlet, useLocation } from "@tanstack/react-router";
import {
  BookOpen,
  CalendarCheck,
  Home,
  Layers3,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  Truck,
} from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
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

const RouteFocusContext = createContext<{ shouldFocusHeading: boolean }>({
  shouldFocusHeading: false,
});

export function useRouteMetadata(title: string) {
  const { shouldFocusHeading } = useContext(RouteFocusContext);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = `${title} · ${es.routes.titleSuffix}`;
  }, [title]);

  useEffect(() => {
    if (shouldFocusHeading) {
      headingRef.current?.focus();
    }
  }, [shouldFocusHeading]);

  return headingRef;
}

const sectionIcons: Record<BusinessSectionId, typeof Home> = {
  home: Home,
  catalog: BookOpen,
  reservations: CalendarCheck,
  operations: Truck,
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
  const previousPathRef = useRef<string | null>(null);
  const [shouldFocusHeading, setShouldFocusHeading] = useState(false);

  useEffect(() => {
    if (previousPathRef.current === null) {
      previousPathRef.current = location.pathname;
      setShouldFocusHeading(false);
      return;
    }
    if (previousPathRef.current !== location.pathname) {
      previousPathRef.current = location.pathname;
      setShouldFocusHeading(true);
      if (!matchesDesktopBreakpoint()) {
        setSidebarOpen(false);
      }
    }
  }, [location.pathname]);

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
    unsaved.requestLeaveConfirmation(() => {
      void performMembershipChange(nextId);
    });
  }

  function handleLogout() {
    unsaved.requestLeaveConfirmation(() => {
      void authGateway.logout();
    });
  }

  return (
    <RouteFocusContext.Provider value={{ shouldFocusHeading }}>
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
