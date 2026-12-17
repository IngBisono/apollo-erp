import type { Meta, StoryObj } from "@storybook/react-vite";
import { OperationAttentionBadges } from "./OperationAttentionBadges";

const meta = {
  id: "apollo-operation-attention",
  title: "Operaciones/Indicadores de atención",
  component: OperationAttentionBadges,
} satisfies Meta<typeof OperationAttentionBadges>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllFlags: Story = {
  args: {
    attention: ["unassigned", "route_changed", "next_60", "next_120", "overdue"],
  },
};
