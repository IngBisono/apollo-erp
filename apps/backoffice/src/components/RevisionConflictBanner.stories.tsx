import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { RevisionConflictBanner } from "./RevisionConflictBanner";

const meta = {
  id: "apollo-conflict",
  title: "Patrones/Conflicto al guardar cambios",
  component: RevisionConflictBanner,
  args: {
    expectedRevision: 3,
    currentRevision: 4,
    focusOnMount: false,
  },
} satisfies Meta<typeof RevisionConflictBanner>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: function ConflictExample() {
    const [status, setStatus] = useState("");
    return (
      <div className="story-stack">
        <RevisionConflictBanner
          expectedRevision={3}
          currentRevision={4}
          comparison={[
            { label: "Código", serverValue: "PUJ-NORTE", draftValue: "PUJ-NORTE" },
            { label: "Nombre", serverValue: "Bávaro Norte (v4)", draftValue: "Mi borrador local" },
          ]}
          focusOnMount={false}
          onReloadLatest={() => setStatus("Última versión cargada descartando el borrador.")}
          onDismiss={() => setStatus("Edición manual conservada.")}
        />
        {status && (
          <p className="help" role="status">
            {status}
          </p>
        )}
      </div>
    );
  },
};
