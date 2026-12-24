import type { ReservationVoucher } from "../src/api/reservations-api";

/** Synthetic details that every voucher carries besides the reservation itself. */
export const voucherDetails = {
  created_by_name: "Usuario Sintético",
  created_at: "2026-12-01T10:15:00-04:00",
  holder_phone: null,
  holder_email: null,
  language: null,
  company: {
    trade_name: "Agencia de Ejemplo",
    legal_name: "Agencia de Ejemplo, S.R.L.",
    tax_id: "000-00000-0",
    address: "Calle de Ejemplo 1, Ciudad de Ejemplo",
    phone: "809-555-0100",
    email: "reservas@example.invalid",
    website: "www.example.invalid",
  },
  instructions: [
    "Si necesita asistencia, contáctenos al 809-555-0100.",
    "Para evitar estafas, no compre actividades a otras personas en el hotel.",
  ],
} satisfies Partial<ReservationVoucher>;
