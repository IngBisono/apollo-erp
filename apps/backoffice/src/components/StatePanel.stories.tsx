import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { StatePanel } from "./StatePanel";

const meta = {
  id: "apollo-state",
  title: "Información/Estado",
  component: StatePanel,
} satisfies Meta<typeof StatePanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = { args: { kind: "loading", title: "Cargando información…" } };
export const Empty: Story = {
  args: {
    kind: "empty",
    title: "Sin resultados",
    description: "Prueba otro criterio de búsqueda.",
  },
};
export const Failure: Story = {
  args: {
    kind: "error",
    title: "No se pudo cargar",
    description: "Revisa tu conexión y vuelve a intentarlo.",
  },
};

export const Retry: Story = {
  args: { kind: "error", title: "No se pudo cargar" },
  render: function RetryExample() {
    const [retried, setRetried] = useState(false);
    return (
      <StatePanel
        kind={retried ? "loading" : "error"}
        title={retried ? "Reintento solicitado" : "No se pudo cargar"}
        onRetry={() => setRetried(true)}
      />
    );
  },
};
