import type { Membership } from "../api/identity-response";
import { es } from "../i18n/es";

export type BusinessSectionId = "home" | "catalog" | "reservations" | "operations";

export type BusinessNavItem = {
  id: BusinessSectionId;
  to: "/app" | "/app/catalogo" | " /app/reservaciones" | "/app/operaciones";
  label: string;
};

export const businessSections = [
  {
    id: "home" as const,
    to: "/app" as const,
    label: es.routes.home.title,
    requiredCapabilities: [] as readonly string[],
  },
  {
    id: "catalog" as const,
    to: "/app/catalogo" as const,
    label: es.routes.catalog.title,
    requiredCapabilities: ["configuration.manage", "catalog.view"] as readonly string[],
  },
  {
    id: "reservations" as const,
    to: "/app/reservaciones" as const,
    label: es.routes.reservations.title,
    requiredCapabilities: ["reservations.view"] as readonly string[],
  },
  {
    id: "operations" as const,
    to: "/app/operaciones" as const,
    label: es.routes.operations.title,
    requiredCapabilities: ["operations.view"] as readonly string[],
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

export function visibleBusinessSections(membership: Membership) {
  return businessSections.filter((section) => hasSectionAccess(membership, section.id));
}
