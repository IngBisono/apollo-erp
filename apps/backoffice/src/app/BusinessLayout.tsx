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
  onNavigateExternal: (to: string) => void;
}) {
  const snapshot = useSyncExternalStore(
    authGateway.subscribe,
    authGateway.getSnapshot,
    authGateway.getSnapshot,
  );
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(matchesDesktopBreakpoint);
  const [loggingOut, setLoggingOut] = useState(false);
  const [switchingMembership, setSwitchingMembership] = useState(false);
  const [switchNotice, setSwitchNotice] = useState("");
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

  async function handleMembershipChange(nextId: string) {
    if (!nextId || nextId === membership.id || switchingMembership) return;
    setSwitchingMembership(true);
    setSwitchNotice("");
    try {
      await authGateway.selectMembership(nextId);
      setSwitchNotice(es.routes.home.switchNotice);
    } catch {
      // authGateway handles invalidation & redirect when membership fails.
    } finally {
      setSwitchingMembership(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    await authGateway.logout();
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
                disabled={switchingMembership || loggingOut}
                onChange={(event) => void handleMembershipChange(event.target.value)}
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
          <Button
            pending={loggingOut}
            pendingLabel={es.auth.loggingOut}
            onClick={() => void handleLogout()}
          >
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
          <div className="sidebar-context-summary">
            <p className="eyebrow">{es.shell.sidebarTitle}</p>
            <p className="sidebar-profile-name">{membership.label}</p>
            <p className="muted sidebar-scope">
              {es.shell.operatorLabel}: {membership.scope.operator_id} ·{" "}
              {membership.scope.branch_id ?? es.auth.allOperator}
            </p>
          </div>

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
                onNavigateExternal("/access");
              }}
            >
              <Shield aria-hidden="true" />
              <span>{es.auth.manageAccess}</span>
            </a>
          </div>
        </aside>

        <main id="main" className="business-main" tabIndex={-1}>
          {switchNotice && (
            <p className="status lab-notice" role="status">
              {switchNotice}
            </p>
          )}
          <Outlet />
        </main>
      </div>

      <footer>{es.brand.footer}</footer>
    </RouteFocusContext.Provider>
  );
}
