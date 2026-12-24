import { Link } from "@tanstack/react-router";
import { Bus, List, Users } from "lucide-react";
import { es } from "../../i18n/es";
import { defaultFleetUrlSearch, serializeFleetUrlSearch } from "../../lib/url-filters";

const copy = es.operations.views;

export function OperationsViewNav({ current }: { current: "board" | "drivers" | "vehicles" }) {
  return (
    <nav className="catalog-subnav" aria-label={copy.label}>
      <Link
        to="/app/operaciones"
        activeOptions={{ exact: true }}
        aria-current={current === "board" ? "page" : undefined}
        className="catalog-subnav-link"
      >
        <List aria-hidden="true" />
        <span>{copy.board}</span>
      </Link>
      <Link
        to="/app/operaciones/choferes"
        search={serializeFleetUrlSearch(defaultFleetUrlSearch)}
        activeOptions={{ exact: true }}
        aria-current={current === "drivers" ? "page" : undefined}
        className="catalog-subnav-link"
      >
        <Users aria-hidden="true" />
        <span>{copy.drivers}</span>
      </Link>
      <Link
        to="/app/operaciones/vehiculos"
        search={serializeFleetUrlSearch(defaultFleetUrlSearch)}
        activeOptions={{ exact: true }}
        aria-current={current === "vehicles" ? "page" : undefined}
        className="catalog-subnav-link"
      >
        <Bus aria-hidden="true" />
        <span>{copy.vehicles}</span>
      </Link>
    </nav>
  );
}
