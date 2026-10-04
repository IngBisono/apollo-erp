// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ZonesApi } from "../src/api/zones-v1";

afterEach(cleanup);
function stub(): ZonesApi {
  return {
    list: vi.fn().mockResolvedValue({ data: [], page: 1, total: 0 }),
    create: vi.fn().mockResolvedValue({ id: "new", code: "TEST", name: "Demo", version: 1 }),
    update: vi.fn(),
  };
}

it("shows loading, empty, errors and retry", async () => {
  const api = stub();
  vi.mocked(api.list).mockRejectedValueOnce(new Error("unavailable"));
  render(<App api={api} />);
  expect(screen.getByText("Cargando zonas…")).toBeTruthy();
  expect(await screen.findByRole("alert")).toBeTruthy();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("No hay zonas en esta página.")).toBeTruthy();
});

it("creates through the API and restores focus; a failed refresh does not repeat the write", async () => {
  const api = stub();
  render(<App api={api} />);
  await screen.findByText("No hay zonas en esta página.");
  const open = screen.getByRole("button", { name: "Nueva zona" });
  await userEvent.click(open);
  expect(document.activeElement?.textContent).toBe("Nueva zona");
  await userEvent.type(screen.getByLabelText(/Código/), "test");
  await userEvent.type(screen.getByLabelText(/Nombre/), "Demo");
  vi.mocked(api.list).mockRejectedValue(new Error("refresh unavailable"));
  await userEvent.click(screen.getByRole("button", { name: "Guardar zona" }));
  await screen.findByText("Zona guardada en el laboratorio.");
  expect(api.create).toHaveBeenCalledExactlyOnceWith({ code: "TEST", name: "Demo" });
  expect(document.activeElement).toBe(open);
  expect(await screen.findByRole("alert")).toBeTruthy();
});

it("preserves input on uncertain writes and prevents repeated submits while saving", async () => {
  const api = stub();
  let rejectWrite: (reason: Error) => void = () => {};
  vi.mocked(api.create).mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectWrite = reject;
      }),
  );
  render(<App api={api} />);
  await userEvent.click(screen.getByRole("button", { name: "Nueva zona" }));
  const code = screen.getByLabelText<HTMLInputElement>(/Código/);
  await userEvent.type(code, "TEST");
  await userEvent.type(screen.getByLabelText(/Nombre/), "Demo");
  await userEvent.click(screen.getByRole("button", { name: "Guardar zona" }));
  fireEvent.submit(
    screen.getByRole("button", { name: "Guardando…" }).closest("form") as HTMLFormElement,
  );
  expect(api.create).toHaveBeenCalledTimes(1);
  rejectWrite(new Error("timeout"));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("No se pudo confirmar"),
  );
  expect(code.value).toBe("TEST");
});
