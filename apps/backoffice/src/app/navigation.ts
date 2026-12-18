import type { Membership } from "../api/identity-response";
import { es } from "../i18n/es";
import type { CatalogTab } from "../lib/url-filters";

export type BusinessSectionId = "home" | "catalog" | "reservations" | "operations";

export const businessSections = [
  {
    id: "home" as const,
    to: "/app" as const,
    label: es.routes.home.title,
    requiredCapabilities: [] as readonly string[],
    hasScreen: true,
  },
  {
    id: "catalog" as const,
    to: "/app/catalogo" as const,
    label: es.routes.catalog.title,
    requiredCapabilities: [
      "reservations.view",
      "operations.view",
      "sales.view",
      "finance.view",
      "configuration.manage",
    ] as readonly string[],
    hasScreen: true,
  },
  {
    id: "reservations" as const,
    to: "/app/reservaciones" as const,
    label: es.routes.reservations.title,
    requiredCapabilities: ["reservations.view"] as readonly string[],
    hasScreen: false,
  },
  {
    id: "operations" as const,
    to: "/app/operaciones" as const,
    label: es.routes.operations.title,
    requiredCapabilities: ["operations.view"] as readonly string[],
    hasScreen: false,
  },
] as const;

export function hasSectionAccess(membership: Membership, sectionId: BusinessSectionId): boolean {
  const section = businessSections.find((item) => item.id === sectionId);
  if (!section) return false;
  if (section.requiredCapabilities.length === 0) return true;
  return section.requiredCapabilities.some((capability) =>
    membership.capabilities.includes(capability),
  );
}

export function hasCapability(membership: Membership, capability: string): boolean {
  return membership.capabilities.includes(capability);
}

const catalogTabCapabilities: Record<CatalogTab, readonly string[]> = {
  zonas: [
    "reservations.view",
    "operations.view",
    "sales.view",
    "finance.view",
    "configuration.manage",
  ],
  lugares: [
    "reservations.view",
    "operations.view",
    "sales.view",
    "finance.view",
    "configuration.manage",
  ],
  agencias: ["reservations.view", "sales.view", "finance.view", "configuration.manage"],
  proveedores: ["operations.view", "finance.view", "configuration.manage"],
  excursiones: [
    "reservations.view",
    "operations.view",
    "sales.view",
    "finance.view",
    "configuration.manage",
  ],
};

export function hasCatalogTabAccess(membership: Membership, tab: CatalogTab): boolean {
  return catalogTabCapabilities[tab].some((capability) =>
    membership.capabilities.includes(capability),
  );
}

export function visibleBusinessSections(membership: Membership) {
  return businessSections.filter((section) => hasSectionAccess(membership, section.id));
}
