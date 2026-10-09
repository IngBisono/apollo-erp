import type { Area, Membership } from "../../api/identity-response";

export const profiles: Record<Membership["profile"], string> = {
  administrator: "Administración general",
  reservations: "Reservaciones",
  operations: "Operaciones",
  sales: "Ventas",
  finance: "Finanzas",
};

export const areas: ReadonlyArray<{ id: Area; label: string; capability: string }> = [
  { id: "reservations", label: "Reservaciones", capability: "reservations.view" },
  { id: "operations", label: "Operaciones", capability: "operations.view" },
  { id: "sales", label: "Ventas", capability: "sales.view" },
  { id: "finance", label: "Finanzas", capability: "finance.view" },
  { id: "administration", label: "Administración", capability: "administration.view" },
];
