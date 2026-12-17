// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "../src/components/Button";
import { ConfirmDialog } from "../src/components/ConfirmDialog";
import { DataTable, type DataTableColumn } from "../src/components/DataTable";
import { FilterBar } from "../src/components/FilterBar";
import { FormField } from "../src/components/FormField";
import {
  FormErrorSummary,
  useServerValidatedForm,
  ValidatedForm,
} from "../src/components/ValidatedForm";
import { es } from "../src/i18n/es";
import { ApiRequestError, isRevisionConflictError } from "../src/lib/server-errors";
import {
  defaultUrlListFilters,
  parseUrlListFilters,
  toUrlQueryString,
  type UrlListFilters,
} from "../src/lib/url-filters";

afterEach(cleanup);

type Row = { id: string; code: string; name: string };
const columns: readonly DataTableColumn<Row>[] = [
  { key: "code", header: "Código", className: "code", render: (row) => row.code },
  { key: "name", header: "Nombre", isRowHeader: true, render: (row) => row.name },
];

describe("DataTable", () => {
  it("supports loading, error with retry, empty, and paginated loaded states", async () => {
    const onRetry = vi.fn();
    const onPageChange = vi.fn();
    const view = render(
      <DataTable
        title="Rutas"
        caption="Rutas de prueba"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        status="loading"
        emptyTitle="Sin rutas"
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Cargando");

    view.rerender(
      <DataTable
        title="Rutas"
        caption="Rutas de prueba"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        status="error"
        errorTitle="Error al cargar"
        onRetry={onRetry}
        emptyTitle="Sin rutas"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    view.rerender(
      <DataTable
        title="Rutas"
        caption="Rutas de prueba"
        columns={columns}
        rows={[]}
        getRowKey={(row) => row.id}
        status="ready"
        emptyTitle="Sin rutas"
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("Sin rutas");

    view.rerender(
      <DataTable
        title="Rutas"
        caption="Rutas de prueba"
        columns={columns}
        rows={[{ id: "1", code: "PUJ-1", name: "Aeropuerto — Zona Este" }]}
        getRowKey={(row) => row.id}
        status="ready"
        emptyTitle="Sin rutas"
        pagination={{ page: 1, pageSize: 1, total: 2, itemLabel: "rutas", onPageChange }}
      />,
    );
    expect(screen.getByText("2 rutas · Página 1", { exact: false })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Página anterior" }).hasAttribute("disabled")).toBe(
      true,
    );
    await userEvent.click(screen.getByRole("button", { name: "Página siguiente" }));
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(2);
  });
});

type FilterHarnessProps = { onChange: (next: UrlListFilters) => void };

function FilterHarness({ onChange }: FilterHarnessProps) {
  const [filters, setFilters] = useState<UrlListFilters>({
    q: "",
    status: "all",
    page: 4,
  });
  return (
    <FilterBar
      values={filters}
      onChange={(next) => {
        setFilters(next);
        onChange(next);
      }}
    />
  );
}

type FormFields = { code: string; name: string };
const allowedFormFields = new Set<keyof FormFields>(["code", "name"]);

function ServerFormHarness({ onReloadLatest }: { onReloadLatest: () => void }) {
  const [mode, setMode] = useState<"422" | "409" | "uncertain">("422");
  const controller = useServerValidatedForm<FormFields>({
    defaultValues: { code: "BAD", name: "Nombre original" },
    allowedFields: allowedFormFields,
    expectedRevision: 5,
    onSubmitCommand: async () => {
      if (mode === "uncertain") {
        throw new ApiRequestError(503, "service_unavailable", "Temporal", { uncertain: true });
      }
      if (mode === "422") {
        throw new ApiRequestError(422, "validation_failed", "Revisa los campos", {
          fieldErrors: {
            code: "El código ya está en uso.",
            unknown_field: "Error general del servidor.",
          },
          uncertain: false,
        });
      }
      throw new ApiRequestError(409, "conflict", "Conflicto", {
        currentRevision: 6,
        uncertain: false,
      });
    },
  });
  const {
    form: {
      register,
      formState: { errors },
    },
  } = controller;

  return (
    <div>
      <Button onClick={() => setMode("409")}>Simular 409</Button>
      <Button onClick={() => setMode("uncertain")}>Simular incierto</Button>
      <ValidatedForm controller={controller} onReloadLatest={onReloadLatest}>
        <FormField label="Código" error={errors.code?.message} {...register("code")} />
        <FormField label="Nombre" error={errors.name?.message} {...register("name")} />
        <Button type="submit" variant="primary">
          Guardar
        </Button>
      </ValidatedForm>
    </div>
  );
}

function ConfirmDialogHarness({ onConfirmed }: { onConfirmed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      title="Confirmar acción"
      description="¿Deseas continuar con esta operación?"
      confirmLabel="Sí, confirmar"
      cancelLabel="No, volver"
      trigger={<Button>Abrir diálogo</Button>}
      onConfirm={() => {
        onConfirmed();
        setOpen(false);
      }}
    />
  );
}

describe("URL filters", () => {
  it("parses, serializes, updates, and clears URL query params while resetting page to 1", async () => {
    expect(parseUrlListFilters("?q=%20PUJ%20&status=active&page=3")).toEqual({
      q: "PUJ",
      status: "active",
      page: 3,
    });
    expect(parseUrlListFilters("?status=invalid&page=-5")).toEqual(defaultUrlListFilters);
    expect(toUrlQueryString({ q: "PUJ", status: "all", page: 1 })).toBe("?q=PUJ");

    const changed = vi.fn();
    render(<FilterHarness onChange={changed} />);
    await userEvent.type(screen.getByLabelText("Buscar"), "SDQ");
    await userEvent.click(screen.getByRole("button", { name: "Aplicar filtros" }));
    expect(changed).toHaveBeenLastCalledWith({ q: "SDQ", status: "all", page: 1 });
    await userEvent.selectOptions(screen.getByLabelText("Estado"), "active");
    expect(changed).toHaveBeenLastCalledWith({ q: "SDQ", status: "active", page: 1 });
    await userEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    expect(changed).toHaveBeenLastCalledWith(defaultUrlListFilters);
  });
});

describe("React Hook Form server validation and 409 conflict preservation", () => {
  it("renders 422 server field errors beside each field and preserves input on 409 conflict", async () => {
    const reloadSpy = vi.fn();
    render(<ServerFormHarness onReloadLatest={reloadSpy} />);
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    const codeInput = await screen.findByLabelText("Código");
    expect(codeInput.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("El código ya está en uso.")).toBeTruthy();
    expect(screen.getByText("Error general del servidor.")).toBeTruthy();

    // Edit text and trigger 409 conflict: typed content must remain intact!
    const nameInput = screen.getByLabelText<HTMLInputElement>("Nombre");
    await userEvent.clear(nameInput);
    await userEvent.type(nameInput, "Nombre editado sin perder");
    await userEvent.click(screen.getByRole("button", { name: "Simular 409" }));
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(es.patterns.conflict.title);
    expect(alert.textContent).toContain("revisión 5");
    expect(alert.textContent).toContain("6");
    expect(nameInput.value).toBe("Nombre editado sin perder");

    await userEvent.click(
      screen.getByRole("button", { name: "Descartar lo escrito y cargar última versión" }),
    );
    expect(reloadSpy).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Simular incierto" }));
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    const uncertainAlert = await screen.findByRole("alert");
    expect(uncertainAlert.textContent).toContain("Resultado incierto");
  });

  it("distinguishes revision conflicts from other 409 errors like operation_id reuse", () => {
    expect(
      isRevisionConflictError(
        new ApiRequestError(409, "conflict", "Conflicto de revisión", { currentRevision: 2 }),
      ),
    ).toBe(true);
    expect(
      isRevisionConflictError(new ApiRequestError(409, "revision_conflict", "Revisión obsoleta")),
    ).toBe(true);
    expect(
      isRevisionConflictError(
        new ApiRequestError(409, "operation_conflict", "Identificador de operación reutilizado"),
      ),
    ).toBe(false);
    expect(
      isRevisionConflictError(
        new ApiRequestError(409, "membership_conflict", "Conflicto de membresía"),
      ),
    ).toBe(false);
  });

  it("renders duplicate identical messages in FormErrorSummary without React key warnings", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      render(<FormErrorSummary errors={["Error repetido", "Error repetido"]} />);
      const items = screen.getAllByText("Error repetido");
      expect(items).toHaveLength(2);
      const duplicateKeyWarnings = errorSpy.mock.calls.filter((call) =>
        String(call[0]).includes("two children with the same key"),
      );
      expect(duplicateKeyWarnings).toHaveLength(0);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("ConfirmDialog", () => {
  it("opens accessible Radix alertdialog, handles cancel and confirms action", async () => {
    const confirmed = vi.fn();
    render(<ConfirmDialogHarness onConfirmed={confirmed} />);
    const trigger = screen.getByRole("button", { name: "Abrir diálogo" });
    await userEvent.click(trigger);

    const dialog = await screen.findByRole("alertdialog", { name: "Confirmar acción" });
    expect(dialog).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "No, volver" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(confirmed).not.toHaveBeenCalled();

    await userEvent.click(trigger);
    await screen.findByRole("alertdialog");
    await userEvent.click(screen.getByRole("button", { name: "Sí, confirmar" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(confirmed).toHaveBeenCalledTimes(1);
  });
});
