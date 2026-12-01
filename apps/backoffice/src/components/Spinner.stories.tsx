import type { Meta, StoryObj } from "@storybook/react-vite";
import { Spinner } from "./Spinner";

const meta = {
  id: "apollo-spinner",
  title: "Información/Indicador de carga",
  component: Spinner,
} satisfies Meta<typeof Spinner>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Decorative: Story = {
  args: { decorative: true },
  render: () => (
    <p role="status">
      <Spinner decorative /> Actualizando información…
    </p>
  ),
};
