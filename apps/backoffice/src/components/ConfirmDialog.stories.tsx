import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";

const meta = {
  id: "apollo-confirm-dialog",
  title: "Patrones/Diálogo de confirmación",
  component: ConfirmDialog,
  args: {
    open: false,
    onOpenChange: () => {},
    title: "Confirmar cambio irreversible",
    description: "Esta acción registrará el cambio en la bitácora y no podrá deshacerse.",
    onConfirm: () => {},
  },
} satisfies Meta<typeof ConfirmDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Interactive: Story = {
  render: function ConfirmInteractiveExample() {
    const [open, setOpen] = useState(false);
    const [result, setResult] = useState("");
    return (
      <div className="story-stack">
        <ConfirmDialog
          open={open}
          onOpenChange={setOpen}
          title="Anular asignación pendiente"
          description="El servicio volverá a la cola sin unidad asignada y se notificará al historial operativo."
          confirmLabel="Confirmar anulación"
          cancelLabel="Volver"
          tone="danger"
          trigger={<Button variant="primary">Anular asignación</Button>}
          onConfirm={() => {
            setResult("Acción confirmada desde el diálogo.");
            setOpen(false);
          }}
        />
        {result && (
          <p className="help" role="status">
            {result}
          </p>
        )}
      </div>
    );
  },
};

export const OpenDialog: Story = {
  render: function OpenDialogExample() {
    const [open, setOpen] = useState(true);
    return (
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Confirmar cierre de operación"
        description="Verifica que los datos de recogida y pasajeros estén completos antes de confirmar."
        confirmLabel="Confirmar cierre"
        cancelLabel="Cancelar"
        trigger={<Button>Abrir confirmación</Button>}
        onConfirm={() => setOpen(false)}
      />
    );
  },
};
