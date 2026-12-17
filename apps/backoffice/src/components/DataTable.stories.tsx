import type { Meta, StoryObj } from "@storybook/react-vite";
import { MapPin } from "lucide-react";
import { useState } from "react";
import { DataTable, type DataTableColumn } from "./DataTable";

type DemoRow = {
  id: string;
  code: string;
  name: string;
  status: string;
};

const sampleRows: readonly DemoRow[] = [
  { id: "1", code: "PUJ-HTL", name: "Aeropuerto Punta Cana — Zona Hotelera", status: "Activa" },
  { id: "2", code: "SDQ-CTR", name: "Aeropuerto Las Américas — Centro", status: "Activa" },
  { id: "3", code: "LRM-BAY", name: "La Romana — Bayahibe", status: "Borrador" },
];

const columns: readonly DataTableColumn<DemoRow>[] = [
  { key: "code", header: "Código", className: "code", render: (row) => row.code },
  { key: "name", header: "Ruta de ejemplo", isRowHeader: true, render: (row) => row.name },
  { key: "status", header: "Estado", render: (row) => row.status },
];

const meta = {
  id: "apollo-table",
  title: "Patrones/Tabla de listado",
  component: DataTable<DemoRow>,
  args: {
    title: "Rutas registradas",
    icon: <MapPin aria-hidden="true" />,
    caption: "Listado sintético de rutas para demostración",
    columns,
    rows: sampleRows,
    getRowKey: (row) => row.id,
    status: "ready",
    emptyTitle: "No hay rutas registradas.",
    emptyDescription: "Ajusta los filtros o crea un registro nuevo.",
  },
} satisfies Meta<typeof DataTable<DemoRow>>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Loaded: Story = {
  render: function LoadedExample() {
    const [page, setPage] = useState(1);
    const pagedRows = page === 1 ? sampleRows.slice(0, 2) : sampleRows.slice(2);
    return (
      <DataTable
        title="Rutas registradas"
        icon={<MapPin aria-hidden="true" />}
        caption="Listado sintético de rutas con paginación"
        columns={columns}
        rows={pagedRows}
        getRowKey={(row) => row.id}
        status="ready"
        emptyTitle="No hay rutas registradas."
        pagination={{
          page,
          pageSize: 2,
          total: sampleRows.length,
          itemLabel: "rutas",
          onPageChange: setPage,
        }}
      />
    );
  },
};

export const Loading: Story = {
  args: {
    status: "loading",
    rows: [],
    loadingTitle: "Cargando rutas…",
    pagination: {
      page: 1,
      pageSize: 2,
      total: 0,
      onPageChange: () => {},
    },
  },
};

export const Empty: Story = {
  args: {
    status: "ready",
    rows: [],
    pagination: {
      page: 1,
      pageSize: 2,
      total: 0,
      itemLabel: "rutas",
      onPageChange: () => {},
    },
  },
};

export const ErrorState: Story = {
  render: function ErrorExample() {
    const [retried, setRetried] = useState(false);
    return (
      <DataTable
        title="Rutas registradas"
        icon={<MapPin aria-hidden="true" />}
        caption="Listado sintético con recuperación de error"
        columns={columns}
        rows={retried ? sampleRows : []}
        getRowKey={(row) => row.id}
        status={retried ? "ready" : "error"}
        emptyTitle="No hay rutas registradas."
        errorTitle="No se pudo cargar el listado."
        errorDescription="El servidor no respondió a tiempo. Vuelve a intentarlo."
        onRetry={() => setRetried(true)}
        pagination={{
          page: 1,
          pageSize: 10,
          total: retried ? sampleRows.length : 0,
          itemLabel: "rutas",
          onPageChange: () => {},
        }}
      />
    );
  },
};
