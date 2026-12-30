import type { Membership } from "../api/identity-response";
import { es } from "../i18n/es";
import type { CatalogTab } from "../lib/url-filters";

export type BusinessSectionId =
  | "home"
  | "catalog"
  | "reservations"
  | "operations"
  | "finance"
  | "settings";

const CATALOG_ALL_CAPABILITIES = [
  "reservations.view",
  "operations.view",
  "sales.view",
  "finance.view",
  "configuration.manage",
] as const;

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
    requiredCapabilities: CATALOG_ALL_CAPABILITIES,
    hasScreen: true,
  },
  {
    id: "reservations" as const,
    to: "/app/reservaciones" as const,
    label: es.routes.reservations.title,
    requiredCapabilities: ["reservations.view"] as readonly string[],
    hasScreen: true,
  },
  {
    id: "operations" as const,
    to: "/app/operaciones" as const,
    label: es.routes.operations.title,
    requiredCapabilities: ["operations.view"] as readonly string[],
    hasScreen: true,
  },
  {
    id: "finance" as const,
    to: "/app/finanzas" as const,
    label: es.routes.finance.title,
    requiredCapabilities: ["finance.view"] as readonly string[],
    hasScreen: true,
  },
  {
    id: "settings" as const,
    to: "/app/ajustes/voucher" as const,
    label: es.routes.settings.title,
    requiredCapabilities: ["reservations.voucher_settings"] as readonly string[],
    hasScreen: true,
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

const RATE_CAPABILITIES = [
  "reservations.view",
  "sales.view",
  "finance.view",
  "configuration.manage",
] as const;

const catalogTabCapabilities: Record<CatalogTab, readonly string[]> = {
  zonas: CATALOG_ALL_CAPABILITIES,
  lugares: CATALOG_ALL_CAPABILITIES,
  agencias: ["reservations.view", "sales.view", "finance.view", "configuration.manage"],
  proveedores: [
    "reservations.view",
    "reservations.write",
    "operations.view",
    "operations.dispatch",
    "finance.view",
    "configuration.manage",
  ],
  tarifas: RATE_CAPABILITIES,
  "tarifas-excursion": RATE_CAPABILITIES,
  "tarifas-proveedor": ["operations.costs", "finance.payable"],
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
