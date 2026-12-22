import type { Meta, StoryObj } from "@storybook/react-vite";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";

const meta = {
  id: "apollo-reservationvoucher",
  title: "Reservas/Voucher de cliente",
  component: ReservationVoucherPreview,
} satisfies Meta<typeof ReservationVoucherPreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const ClientVoucher: Story = {
  args: {
    voucher: {
      type: "transfer",
      code: "R-0007",
      status: "active",
      revision: 2,
      holder_name: "Camila Herrera",
      members: ["Mateo Herrera", "Sofía Herrera"],
      adults: 2,
      children: 1,
      infants: 0,
      public_notes: "Recogida en puerta principal con cartel de bienvenida.",
      agency_name: "Viajes Caribe",
      agency_reference: "EXP-2026-884",
      routes: [
        {
          kind: "arrival",
          mode: "private",
          origin_name: "Aeropuerto Punta Cana",
          destination_name: "Hotel Bávaro Real",
          scheduled_at: "2026-12-20T14:30:00-04:00",
          flight: "AA 1042",
        },
      ],
    },
  },
};
