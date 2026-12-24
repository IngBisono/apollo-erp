import { expect, test } from "@playwright/test";
import { inspect, start } from "./operations-harness";
import {
  createUnplannedBackend,
  GO_SHOW_ID,
  goShowService,
  NOW,
  opsMembership,
  reservationService,
  type UnplannedBackend,
} from "./unplanned-fixture";

test("go-show from the day board to its reservation", async ({ page }) => {
  const backend = createUnplannedBackend({
    services: [
      reservationService(),
      reservationService({
        id: "aaaa1112-1111-4111-8111-111111111111",
        mission_id: "bbbb1112-1111-4111-8111-111111111111",
        route_id: "dddd1112-1111-4111-8111-111111111111",
        code: "R-0102",
        holder_name: "Lucía Domínguez de la Concepción",
        scheduled_at: "2026-12-20T16:30:00-04:00",
      }),
    ],
  });
  const errors = await start(page, backend, "/app/operaciones");

  await page.getByRole("link", { name: "Registrar servicio no previsto" }).click();
  await expect(page.getByRole("heading", { name: "Registrar servicio no previsto" })).toBeFocused();
  await inspect(page, "registro-vacio");
  await page.getByRole("button", { name: "Revisar datos" }).click();
  await expect(page.getByRole("radio", { name: /Go-show/ })).toBeFocused();
  await inspect(page, "registro-errores");

  // Choices by keyboard, as in a busy counter.
  await page.keyboard.press("Space");
  await expect(page.getByRole("radio", { name: /Go-show/ })).toBeChecked();
  await page.getByLabel("Nombre del encargado").fill("Pasajera Sintética");
  await page.getByLabel("Teléfono (opcional)").fill("+1 809 555 0101");
  await page.getByLabel("Adultos").fill("2");
  await page.getByLabel("Lugar de origen").selectOption({ label: "Aeropuerto Punta Cana" });
  await page.getByLabel("Lugar de destino").selectOption({ label: "Hotel Sol Bávaro" });
  await page.getByRole("button", { name: /Usar fecha y hora actual/ }).click();
  await page.getByLabel("Autorizado por (según quien registra)").fill("Supervisión de turno");
  await page.getByLabel("Motivo declarado de la autorización").fill("El vuelo ya está en pista");
  await page.getByRole("radio", { name: "Hay evidencia" }).check();
  await page.getByRole("checkbox", { name: "Voucher" }).check();
  await page.getByLabel(/Agencia que dice tener/).fill("Agencia Declarada");
  await inspect(page, "registro-completo");
  await page.getByRole("button", { name: "Revisar datos" }).click();
  await expect(page.getByRole("heading", { name: "Confirma los datos" })).toBeFocused();
  await inspect(page, "registro-confirmacion");
  await page.getByRole("button", { name: "Confirmar y registrar" }).click();

  await expect(page.getByText("Agencia Declarada (sin verificar)")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/operaciones\/[0-9a-f-]{36}$/);
  await inspect(page, "detalle-sin-enlazar");

  await page.getByRole("button", { name: "Asignar", exact: true }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("radio", { name: /Luis Soto/ }).click();
  await dialog.getByRole("radio", { name: /Van 04/ }).click();
  await dialog.getByRole("button", { name: "Guardar" }).click();
  await page.getByRole("button", { name: "Iniciar" }).click();
  await page.getByRole("button", { name: "Completar" }).click();
  await dialog.getByRole("button", { name: "Completar" }).click();
  await expect(page.getByText(/lo prestado es lo declarado/)).toBeVisible();

  await page.getByRole("button", { name: "Investigar" }).click();
  await expect(dialog.getByRole("textbox", { name: /Motivo/ })).toBeFocused();
  await page.keyboard.type("Llamar a la agencia");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Pasó a investigación")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Regularización", exact: true })).toBeFocused();

  await page.getByRole("button", { name: "Enlazar con una reserva" }).click();
  await expect(dialog.getByRole("radio")).toHaveCount(2);
  await inspect(page, "enlazar-candidatas", true);
  await dialog.getByRole("radio", { name: /R-0101/ }).check();
  await dialog.getByRole("textbox", { name: /Motivo/ }).fill("Era su reserva");
  await dialog.getByRole("button", { name: "Enlazar con una reserva" }).click();
  await expect(page.getByText(/difiere de la reserva en: fecha y hora, pasajeros/)).toBeVisible();
  await expect(page.getByText("Enlazado con una reserva")).toBeVisible();
  await inspect(page, "detalle-enlazado-historial");

  await page.getByRole("button", { name: "Deshacer enlace" }).click();
  await inspect(page, "deshacer-enlace", true);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Deshacer enlace" })).toBeFocused();

  expect(errors).toEqual([]);
});

test("reject and reopen from the tray, by keyboard", async ({ page }) => {
  const backend = createUnplannedBackend({
    services: [
      goShowService(),
      goShowService({
        id: "aaaa7777-7777-4777-8777-777777777702",
        mission_id: "bbbb7777-7777-4777-8777-777777777702",
        origin: "agency_urgent",
        scheduled_at: "2026-12-19T10:00:00-04:00",
        business_date: "2026-12-19",
        regularization: { status: "investigating", resolution: null, revision: 2 },
      }),
    ],
  });
  const errors = await start(page, backend, "/app/operaciones");
  await expect(page.getByText("Regularización: Pendiente")).toBeVisible();
  await inspect(page, "tablero");
  await page.getByRole("link", { name: "Sin regularizar" }).click();
  await expect(page.getByRole("heading", { name: "Servicios sin regularizar" })).toBeFocused();
  await expect(page.getByText(/primero los pendientes y en investigación/)).toBeVisible();
  await inspect(page, "bandeja");

  await page.getByLabel("Regularización").selectOption("pending");
  await expect(page).toHaveURL(/sin-regularizar\?regularization_status=pending$/);
  await page.getByRole("link", { name: "Detalle" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`${GO_SHOW_ID}$`));

  await page.getByRole("button", { name: "Enlazar con una reserva" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("No hay rutas para enlazar en esa fecha")).toBeVisible();
  await inspect(page, "enlazar-vacio", true);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Rechazar" }).click();
  await dialog.getByRole("textbox", { name: /Resolución/ }).fill("No se presta");
  await dialog.getByRole("textbox", { name: /Motivo/ }).fill("Nadie lo respalda");
  await inspect(page, "rechazo", true);
  await dialog.getByRole("button", { name: "Rechazar" }).click();
  await expect(page.getByText("Resolución: No se presta")).toBeVisible();
  await expect(page.getByRole("button", { name: "Asignar", exact: true })).toHaveCount(0);
  await inspect(page, "detalle-rechazado");

  await page.getByRole("button", { name: "Volver a investigación" }).click();
  await dialog.getByRole("textbox", { name: /Motivo/ }).fill("Apareció el voucher");
  await dialog.getByRole("button", { name: "Volver a investigación" }).click();
  await expect(page.getByText("Se reabrió la investigación")).toBeVisible();
  await expect(page.getByRole("button", { name: "Asignar", exact: true })).toBeVisible();
  await inspect(page, "historial");

  expect(errors).toEqual([]);
});
