import { Link } from "@tanstack/react-router";
import { AlertTriangle, Bus, HandCoins, List, Users } from "lucide-react";
import type { Membership } from "../../api/identity-response";
import { hasCapability } from "../../app/navigation";
import { es } from "../../i18n/es";
import {
  defaultFleetUrlSearch,
  defaultUnplannedUrlSearch,
  serializeFleetUrlSearch,
  serializeUnplannedUrlSearch,
} from "../../lib/url-filters";

const copy = es.operations.views;

export function OperationsViewNav({
  current,
  membership,
}: {
  current: "board" | "drivers" | "vehicles" | "unplanned" | "costs";
  membership: Membership;
}) {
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
      <Link
        to="/app/operaciones/sin-regularizar"
        search={serializeUnplannedUrlSearch(defaultUnplannedUrlSearch) as never}
        activeOptions={{ exact: true }}
        aria-current={current === "unplanned" ? "page" : undefined}
        className="catalog-subnav-link"
      >
        <AlertTriangle aria-hidden="true" />
        <span>{copy.unplanned}</span>
      </Link>
      {hasCapability(membership, "operations.costs") && (
        <Link
          to="/app/operaciones/costos"
          aria-current={current === "costs" ? "page" : undefined}
          className="catalog-subnav-link"
        >
          <HandCoins aria-hidden="true" />
          <span>{copy.costs}</span>
        </Link>
      )}
    </nav>
  );
}
