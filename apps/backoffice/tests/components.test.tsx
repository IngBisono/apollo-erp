// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Button } from "../src/components/Button";
import { FormField } from "../src/components/FormField";
import { Spinner } from "../src/components/Spinner";
import { StatePanel } from "../src/components/StatePanel";

afterEach(cleanup);

it("names a standalone spinner and keeps decorative indicators silent", () => {
  const view = render(<Spinner />);
  expect(screen.getByRole("status", { name: "Cargando" })).toBeTruthy();
  view.rerender(<Spinner aria-label="Sincronizando" />);
  expect(screen.getByRole("status", { name: "Sincronizando" })).toBeTruthy();
  view.rerender(<Spinner decorative aria-label="No anunciar" />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(document.querySelector('[data-slot="spinner"]')?.getAttribute("aria-hidden")).toBe("true");
});

it("loading panels announce once and pending buttons keep their visible name", () => {
  const view = render(<StatePanel kind="loading" title="Cargando datos…" />);
  expect(screen.getAllByRole("status")).toHaveLength(1);
  view.rerender(<Button pending>Guardar cambios</Button>);
  expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeTruthy();
  expect(screen.queryByRole("status")).toBeNull();
});

it("uses a non-submit default and suppresses clicks while pending or disabled", async () => {
  const clicked = vi.fn();
  const view = render(<Button onClick={clicked}>Guardar</Button>);
  const button = screen.getByRole("button", { name: "Guardar" });
  expect(button.getAttribute("type")).toBe("button");
  await userEvent.click(button);
  expect(clicked).toHaveBeenCalledTimes(1);
  view.rerender(
    <Button pending pendingLabel="Guardando…" onClick={clicked}>
      Guardar
    </Button>,
  );
  expect(button.getAttribute("aria-busy")).toBe("true");
  await userEvent.click(button);
  expect(clicked).toHaveBeenCalledTimes(1);
  view.rerender(
    <Button disabled onClick={clicked}>
      Guardar
    </Button>,
  );
  await userEvent.click(button);
  expect(clicked).toHaveBeenCalledTimes(1);
});

it("preserves native submit and fieldset disabling semantics", async () => {
  const submitted = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());
  const view = render(
    <form onSubmit={submitted}>
      <Button type="submit">Enviar</Button>
    </form>,
  );
  await userEvent.click(screen.getByRole("button"));
  expect(submitted).toHaveBeenCalledTimes(1);
  view.rerender(
    <form onSubmit={submitted}>
      <fieldset disabled>
        <Button type="submit">Enviar</Button>
      </fieldset>
    </form>,
  );
  await userEvent.click(screen.getByRole("button"));
  expect(submitted).toHaveBeenCalledTimes(1);
});

it("binds unique labels and preserves external descriptions, native constraints and validation", () => {
  const view = render(
    <>
      <p id="outside">Dato sintético</p>
      <FormField
        label="Código"
        required
        minLength={2}
        hint="Dos letras"
        error="Revisa el código"
        aria-describedby="outside"
      />
      <FormField label="Referencia" />
    </>,
  );
  const code = screen.getByLabelText<HTMLInputElement>("Código");
  const reference = screen.getByLabelText<HTMLInputElement>("Referencia");
  expect(code.id).not.toBe(reference.id);
  expect(code.required).toBe(true);
  expect(code.minLength).toBe(2);
  expect(code.getAttribute("aria-invalid")).toBe("true");
  expect(
    code
      .getAttribute("aria-describedby")
      ?.split(" ")
      .map((id) => document.getElementById(id)?.textContent),
  ).toEqual(["Dato sintético", "Dos letras", "Revisa el código"]);
  view.rerender(<FormField label="Código" id="fixed" />);
  expect(screen.getByLabelText("Código").hasAttribute("aria-describedby")).toBe(false);
  expect(screen.getByLabelText("Código").hasAttribute("aria-invalid")).toBe(false);
});

it("announces errors and allows retry without turning status messages into controls", async () => {
  const retry = vi.fn();
  const view = render(<StatePanel kind="error" title="No se pudo cargar" onRetry={retry} />);
  expect(screen.getByRole("alert").textContent).toBe("No se pudo cargar");
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(retry).toHaveBeenCalledTimes(1);
  view.rerender(<StatePanel kind="loading" title="Cargando…" onRetry={retry} />);
  expect(screen.getByRole("status").textContent).toBe("Cargando…");
  expect(screen.queryByRole("button")).toBeNull();
  view.rerender(<StatePanel kind="empty" title="Sin resultados" />);
  expect(screen.getByRole("status").textContent).toBe("Sin resultados");
});
