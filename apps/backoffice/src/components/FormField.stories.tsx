import type { Meta, StoryObj } from "@storybook/react-vite";
import { FormField } from "./FormField";

const meta = {
  id: "apollo-field",
  title: "Controles/Campo",
  component: FormField,
  args: {
    label: "Código",
    hint: "De 2 a 12 letras, números o guiones.",
    required: true,
    minLength: 2,
    maxLength: 12,
  },
} satisfies Meta<typeof FormField>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Invalid: Story = {
  args: { defaultValue: "?", error: "Usa letras, números o guiones." },
};
export const Disabled: Story = { args: { disabled: true, defaultValue: "SINTETICO" } };
