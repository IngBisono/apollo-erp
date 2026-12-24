import { Link } from "@tanstack/react-router";
import { CalendarDays, List } from "lucide-react";
import { es } from "../../i18n/es";

const copy = es.reservations.views;

/** Both views share one path: without an exact match the router would mark both as current. */
export function ReservationsViewNav({ current }: { current: "calendar" | "list" }) {
  return (
    <nav className="catalog-subnav" aria-label={copy.label}>
      <Link
        to="/app/reservaciones"
        search={{} as never}
        activeOptions={{ exact: true }}
        aria-current={current === "calendar" ? "page" : undefined}
        className="catalog-subnav-link"
      >
        <CalendarDays aria-hidden="true" />
        {copy.calendar}
      </Link>
      <Link
        to="/app/reservaciones"
        search={{ view: "list" } as never}
        activeOptions={{ exact: true }}
        aria-current={current === "list" ? "page" : undefined}
        className="catalog-subnav-link"
      >
        <List aria-hidden="true" />
        {copy.list}
      </Link>
    </nav>
  );
}
