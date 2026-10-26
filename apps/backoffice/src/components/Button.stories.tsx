import type { Meta, StoryObj } from "@storybook/react-vite";
import { Button } from "./Button";

const meta = {
  id: "apollo-button",
  title: "Controles/Botón",
  component: Button,
  args: { children: "Guardar cambios" },
} satisfies Meta<typeof Button>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Primary: Story = { args: { variant: "primary" } };
export const Pending: Story = {
  args: { variant: "primary", pending: true, pendingLabel: "Guardando…" },
};
export const Disabled: Story = { args: { disabled: true } };
