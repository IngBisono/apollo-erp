import type { SupplierRate } from "../src/api/supplier-rates-api";

export const supplierIds = {
  transport: "77777777-0000-4000-8000-000000000001",
  boats: "77777777-0000-4000-8000-000000000002",
  retired: "77777777-0000-4000-8000-000000000003",
};

function supplier(id: string, name: string, services: string[], available = true) {
  return {
    id,
    partner_id: 11,
    active: available,
    revision: 1,
    services,
    name,
    email: null,
    phone: null,
    tax_id: null,
    partner_version: "1",
    partner_status: "available",
    available,
  };
}

export const suppliers = [
  supplier(supplierIds.transport, "Transporte Ficticio", ["transport"]),
  supplier(supplierIds.boats, "Lanchas de Prueba", ["excursion"]),
  supplier(supplierIds.retired, "Buses Retirados", ["transport"], false),
];

export const airport = {
  id: "11111111-0000-4000-8000-000000000001",
  type: "airport",
  code: "PUJ",
  name: "Aeropuerto de Punta Cana",
  active: true,
  revision: 1,
  assignment: null,
};
export const zone = {
  id: "22222222-0000-4000-8000-000000000001",
  code: "BAV",
  name: "Bávaro",
  active: true,
  revision: 1,
};
export const shift = {
  id: "aaaaaaaa-0000-4000-8000-000000000001",
  name: "Mañana",
  departure_time: "08:00",
  active: true,
};
export const excursion = {
  id: "eeeeeeee-0000-4000-8000-000000000001",
  name: "Isla Saona",
  description: null,
  active: true,
  duration_minutes: null,
  transport_included: false,
  children_allowed: true,
  infants_allowed: true,
  min_passengers: null,
  max_passengers: null,
  weekdays: [1, 2, 3, 4, 5, 6, 7],
  seasons: [],
  closed_dates: [],
  shifts: [shift],
  revision: 1,
};

export const vanRate = {
  kind: "transfer",
  id: "44444444-4444-4444-8444-444444444441",
  supplier_id: supplierIds.transport,
  origin_id: airport.id,
  zone_id: zone.id,
  mode: "private",
  vehicle: "Van",
  max_passengers: 6,
  charge_unit: "service",
  currency: "USD",
  amount: "30.00",
  child_amount: null,
  infant_amount: null,
  starts_on: "2026-12-01",
  ends_on: null,
  active: true,
  applies_both_directions: true,
  revision: 2,
} as const satisfies SupplierRate;

export const seatRate = {
  ...vanRate,
  id: "44444444-4444-4444-8444-444444444442",
  mode: "shared",
  vehicle: "Minibús",
  max_passengers: 20,
  charge_unit: "person",
  currency: "DOP",
  amount: "450.00",
  infant_amount: "0.00",
} as const satisfies SupplierRate;

export const retiredSupplierRate = {
  ...vanRate,
  id: "44444444-4444-4444-8444-444444444443",
  supplier_id: supplierIds.retired,
  vehicle: "Autobús",
  amount: "28.00",
} as const satisfies SupplierRate;

export const boatRate = {
  kind: "excursion",
  id: "44444444-4444-4444-8444-444444444444",
  supplier_id: supplierIds.boats,
  excursion_id: excursion.id,
  shift_id: null,
  charge_unit: "person",
  currency: "USD",
  amount: "55.00",
  child_amount: "25.00",
  infant_amount: null,
  max_passengers: null,
  unit_name: null,
  unit_capacity: null,
  starts_on: "2026-12-01",
  ends_on: null,
  active: true,
  revision: 1,
} as const satisfies SupplierRate;
