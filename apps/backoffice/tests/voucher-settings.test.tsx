// @vitest-environment jsdom
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIdentityApi } from "../src/api/identity-api";
import { createSessionApi } from "../src/api/session-api";
import { createApolloAuthGateway } from "../src/app/auth-gateway";
import { BusinessApp } from "../src/app/BusinessApp";
import {
  prepareVoucherSettings,
  voucherSettingsToFormValues,
} from "../src/features/reservations/voucher-settings-helpers";
import { voucherDetails } from "./voucher-fixture";
import {
  createVoucherSettingsServer,
  NEW_LOGO,
  reservationsOnlyMembership,
  SAVED_LOGO,
  voucherSettingsMembership,
} from "./voucher-settings-fixture";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open(
  prepare: (server: ReturnType<typeof createVoucherSettingsServer>) => void = () => {},
  membership: Parameters<typeof createVoucherSettingsServer>[0] = voucherSettingsMembership,
) {
  const server = createVoucherSettingsServer(membership);
  prepare(server);
  vi.stubGlobal("fetch", async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(
      input instanceof Request ? input : new URL(String(input), window.location.origin),
      init,
    );
    const { status, json } = server.respond(
      request.method,
      new URL(request.url).pathname,
      request.method === "GET" ? undefined : await request.json(),
    );
    return new Response(JSON.stringify(json), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  });
  const path = "/app/ajustes/voucher";
  const navigate = vi.fn();
  render(
    <BusinessApp
      authGateway={createApolloAuthGateway({
        sessionApi: createSessionApi(),
        identityApi: createIdentityApi(),
        navigate,
        getCurrentPath: () => path,
      })}
      onNavigateExternal={navigate}
      currentPath={path}
      history={createMemoryHistory({ initialEntries: [path] })}
    />,
  );
  return server;
}

const field = (name: string | RegExp) => screen.findByRole("textbox", { name });
const preview = () => screen.getByRole("article", { name: "R-EJEMPLO" });
const submit = () => userEvent.click(screen.getByRole("button", { name: "Guardar ajustes" }));
const file = (content: string, name = "logo.png") =>
  new File([Uint8Array.from(atob(content), (char) => char.charCodeAt(0))], name);

describe("prepareVoucherSettings", () => {
  const saved = voucherSettingsToFormValues({
    revision: 1,
    saved_at: null,
    company: {
      trade_name: "Agencia",
      legal_name: "Agencia, S.R.L.",
      tax_id: "000",
      address: "",
      phone: "809-555-0100",
      email: "",
      website: "",
    },
    instructions: { transfer: ["Uno", "Dos"], excursion: ["Tres"] },
    logo: SAVED_LOGO,
  });
  const errorsOf = (change: Partial<typeof saved>) =>
    prepareVoucherSettings({ ...saved, ...change }, SAVED_LOGO).fieldErrors;

  it("turns the text into ordered lines without blanks", () => {
    const { body, fieldErrors } = prepareVoucherSettings(
      {
        ...saved,
        instructions: { transfer: "  Dos \r\n\n\tUno\t{phone} ", excursion: "Tres" },
      },
      SAVED_LOGO,
    );
    expect(fieldErrors).toEqual({});
    expect(body.instructions.transfer).toEqual(["Dos", "Uno {phone}"]);
  });

  it("only sends an image when it changed", () => {
    const logoOf = (logo: string | null) =>
      prepareVoucherSettings({ ...saved, logo }, SAVED_LOGO).body.logo;
    expect(logoOf(SAVED_LOGO)).toEqual({ action: "keep" });
    expect(logoOf(null)).toEqual({ action: "remove" });
    expect(logoOf(NEW_LOGO)).toEqual({ action: "replace", content: NEW_LOGO });
  });

  it.each([
    ["", "Escribe al menos una indicación."],
    [Array(13).fill("Línea").join("\n"), "Hay 13 indicaciones y el máximo es 12."],
    [`Uno\n${"x".repeat(301)}`, "La indicación 2 supera los 300 caracteres."],
    ["Uno\nLlame a {nombre}", "La indicación 2 tiene llaves: solo se admite {phone}."],
  ])("explains which instruction cannot be printed", (transfer, message) => {
    expect(errorsOf({ instructions: { transfer, excursion: "Tres" } })).toEqual({
      "instructions.transfer": message,
    });
  });

  it("requires the company details but not the optional ones", () => {
    expect(errorsOf({ company: { ...saved.company, tax_id: "  ", email: "sin-arroba" } })).toEqual({
      "company.tax_id": "Este dato es obligatorio.",
      "company.email": "Escribe un correo válido.",
    });
  });
});

describe("Voucher settings screen", () => {
  it("starts from the installation values, previews the form and saves the first revision", async () => {
    const server = await open();
    const name = await field(/^Nombre comercial/);
    expect(screen.getByText(/^Todavía no hay ajustes guardados/)).toBeTruthy();
    expect(
      within(preview()).getByText("Llame al 809-555-0100 si no encuentra a su chofer."),
    ).toBeTruthy();

    await userEvent.clear(name);
    await userEvent.type(name, "Agencia Renovada");
    fireEvent.change(await field(/^Teléfono/), { target: { value: "809-555-0199" } });
    expect(within(preview()).getByText("Agencia Renovada")).toBeTruthy();
    expect(
      within(preview()).getByText("Llame al 809-555-0199 si no encuentra a su chofer."),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Excursión" }));
    expect(within(preview()).getByText("Preséntese 10 minutos antes.")).toBeTruthy();

    await submit();
    expect(await screen.findByText(/^Ajustes guardados \(revisión 1\)/)).toBeTruthy();
    expect(server.saves).toEqual([
      expect.objectContaining({
        expected_revision: 0,
        company: expect.objectContaining({ trade_name: "Agencia Renovada" }),
        logo: { action: "keep" },
      }),
    ]);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Datos y textos" }));
    expect(screen.getByText(/^Revisión 1, guardada/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Descartar cambios" })).toBeNull();
  });

  it("does not send invalid values and takes the user to the first one", async () => {
    const server = await open();
    const tax = await field(/^RNC/);
    await userEvent.clear(tax);
    await submit();
    expect(await screen.findByText("Este dato es obligatorio.")).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(tax));
    expect(tax.getAttribute("aria-invalid")).toBe("true");
    expect(server.saves).toEqual([]);
  });

  it("accepts an image by its content, explains a rejected one and confirms its removal", async () => {
    const server = await open((s) =>
      s.saveElsewhere({ logo: { action: "replace", content: SAVED_LOGO } }),
    );
    const input = await screen.findByLabelText("Cambiar logo");
    fireEvent.change(input, { target: { files: [file(btoa("<svg></svg>"))] } });
    expect(await screen.findByText(/^No se pudo usar la imagen/)).toBeTruthy();
    expect(screen.getByRole("img", { name: "Logo que se imprimirá" }).getAttribute("src")).toBe(
      `data:image/png;base64,${SAVED_LOGO}`,
    );

    fireEvent.change(input, { target: { files: [file(NEW_LOGO, "foto.txt")] } });
    await waitFor(() =>
      expect(preview().querySelector("img")?.getAttribute("src")).toBe(
        `data:image/png;base64,${NEW_LOGO}`,
      ),
    );
    expect(screen.queryByText(/^No se pudo usar la imagen/)).toBeNull();
    server.failNext(422, "validation_failed", "logo");
    await submit();
    expect(await screen.findByText(/^No se pudo usar la imagen/)).toBeTruthy();
    expect(server.saves).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Quitar logo" }));
    const dialog = await screen.findByRole("alertdialog", { name: "¿Quitar el logo?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.getByRole("img", { name: "Logo que se imprimirá" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Quitar logo" }));
    await userEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Quitar logo" }),
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Elegir logo")));
    expect(preview().querySelector("img")).toBeNull();
    await submit();
    await screen.findByText(/^Ajustes guardados \(revisión 2\)/);
    expect(server.saves[0].logo).toEqual({ action: "remove" });
  });

  it("keeps the draft on a conflict and compares it with the saved revision", async () => {
    const server = await open();
    const name = await field(/^Nombre comercial/);
    await userEvent.type(name, " Norte");
    server.saveElsewhere({
      company: { ...voucherDetails.company, trade_name: "Agencia de Otra Persona" },
    });
    await submit();
    const row = await screen.findByRole("row", { name: /^Nombre comercial/ });
    expect(row.textContent).toContain("Agencia de Otra Persona");
    expect(row.textContent).toContain("Agencia de Ejemplo Norte");
    expect((name as HTMLInputElement).value).toBe("Agencia de Ejemplo Norte");
    await userEvent.click(
      screen.getByRole("button", { name: "Descartar lo escrito y cargar última versión" }),
    );
    expect(await screen.findByText("Se cargó la última versión guardada.")).toBeTruthy();
    expect(((await field(/^Nombre comercial/)) as HTMLInputElement).value).toBe(
      "Agencia de Otra Persona",
    );
  });

  it("repeats an uncertain save with the same operation id", async () => {
    const server = await open();
    await userEvent.type(await field(/^Nombre comercial/), " Sur");
    server.failNext(503, "unavailable");
    await submit();
    await userEvent.click(await screen.findByRole("button", { name: /Reintentar/ }));
    await screen.findByText(/^Ajustes guardados/);
    // The first attempt never reached the settings; both carried the same operation.
    expect(server.operations).toHaveLength(2);
    expect(new Set(server.operations).size).toBe(1);
  });

  it("shows an empty history, and then who changed what", async () => {
    const server = await open();
    await field(/^Nombre comercial/);
    await userEvent.click(screen.getByRole("button", { name: "Historial" }));
    expect(await screen.findByText("Sin cambios registrados todavía")).toBeTruthy();
    fireEvent.change(await field(/^Dirección/), { target: { value: "" } });
    await submit();
    expect(await screen.findByRole("cell", { name: "Usuario Sintético" })).toBeTruthy();
    expect(screen.getByText("Dirección: Vacío")).toBeTruthy();
    expect(screen.getByText("Logo: Sin logo")).toBeTruthy();
    expect(server.requests.at(-1)).toMatch(/history$/);
  });

  it("shows a load failure and retries", async () => {
    await open((server) => server.failNext(503, "unavailable"));
    expect(await screen.findByText("No se pudieron cargar los ajustes del voucher.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await field(/^Nombre comercial/)).toBeTruthy();
  });

  it("is neither listed nor requested without the permission", async () => {
    const server = await open(undefined, reservationsOnlyMembership);
    expect(
      await screen.findByRole("heading", { name: "Sin permiso para esta sección" }),
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Ajustes" })).toBeNull();
    expect(server.requests).toEqual([]);
  });
});
