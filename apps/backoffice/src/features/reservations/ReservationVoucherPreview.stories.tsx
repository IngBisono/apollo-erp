import type { Meta, StoryObj } from "@storybook/react";
import { ReservationVoucherPreview } from "./ReservationVoucherPreview";

const meta: Meta<typeof ReservationVoucherPreview> = {
  title: "Apollo/ReservationVoucher",
  component: ReservationVoucherPreview,
};

export default meta;
type Story = StoryObj<typeof ReservationVoucherPreview>;

export const ClientVoucher: Story = {
  args: {
    voucher: {
      code: "R-0007",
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
          classification: "arrival",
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
