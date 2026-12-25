import type { Meta, StoryObj } from "@storybook/react-vite";
import type { ReservationVoucher } from "../../api/reservations-api";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";

const meta = {
  id: "apollo-reservationvoucher",
  title: "Reservas/Voucher de cliente",
  component: ReservationVoucherPreview,
} satisfies Meta<typeof ReservationVoucherPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

const transfer: ReservationVoucher = {
  type: "transfer",
  code: "R-0007",
  status: "active",
  revision: 2,
  created_by_name: "Usuario Demostración",
  created_at: "2026-12-01T10:15:00-04:00",
  holder_name: "Camila Herrera",
  holder_phone: "809-555-0101",
  holder_email: "camila@example.invalid",
  language: "es",
  members: ["Mateo Herrera", "Sofía Herrera"],
  adults: 2,
  children: 1,
  infants: 0,
  public_notes: "Recogida en puerta principal con cartel de bienvenida.",
  agency_name: "Viajes Caribe",
  agency_reference: "EXP-2026-884",
  company: {
    trade_name: "Agencia de Ejemplo",
    legal_name: "Agencia de Ejemplo, S.R.L.",
    tax_id: "000-00000-0",
    address: "Calle de Ejemplo 1, Ciudad de Ejemplo",
    phone: "809-555-0100",
    email: "reservas@example.invalid",
    website: "www.example.invalid",
  },
  instructions: ["Si necesita asistencia, contáctenos al 809-555-0100."],
  routes: [
    {
      kind: "departure",
      mode: "private",
      origin_name: "Hotel Bávaro Real",
      origin_zone_name: "Bávaro",
      destination_name: "Aeropuerto Punta Cana",
      destination_zone_name: "Punta Cana",
      scheduled_at: "2026-12-20T14:30:00-04:00",
      flight: "AA 1042",
      flight_departure_at: "2026-12-20T18:05:00-04:00",
      lead_name: null,
      passengers: null,
    },
  ],
};

export const ClientVoucher: Story = { args: { voucher: transfer } };

export const CancelledReservation: Story = {
  args: { voucher: { ...transfer, status: "cancelled" } },
};
