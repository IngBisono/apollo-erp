import { expect, test } from "@playwright/test";
import {
  agencyInvoice,
  createFinanceBackend,
  creditRequest,
  december,
  FINANCE_NOW,
  financeMembership,
  MANAGER_ID,
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
const membership = financeMembership();
const finance = { membershipId: membership.id, now: FINANCE_NOW };
const [first] = agencyInvoice.lines;
const partial = creditRequest(agencyInvoice, [first.service_id]);

test("credit note: from the changes after invoicing to the request, by keyboard", async ({
  page,
}) => {
  const errors = await start(
    page,
    createFinanceBackend(),
    "/app/finanzas/facturas/cambios",
    finance,
  );
  const credit = page.getByRole("link", { name: /^Acreditar este servicio: R-101/ });
  await expect(credit).toBeVisible();
  await inspect(page, "cambios-acreditar", false, WIDTHS);
  await credit.press("Enter");
  await expect(page.getByRole("heading", { name: "Factura VEN/2026/0001" })).toBeFocused();
  await expect(page.getByRole("checkbox", { name: /R-101/ })).toBeChecked();
  await inspect(page, "factura-elegir", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "factura-elegir-oscuro", false, WIDTHS);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

  await page.getByRole("button", { name: "Pedir nota de crédito" }).press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByLabel("Motivo")).toBeFocused();
  await inspect(page, "pedir-nota", true, WIDTHS);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Pedir nota de crédito" })).toBeFocused();
  await page.getByRole("button", { name: "Pedir la anulación" }).press("Enter");
  await expect(dialog.getByText("Nada: la factura queda anulada")).toBeVisible();
  await inspect(page, "pedir-anulacion", true, WIDTHS);
  await dialog.getByLabel("Motivo").fill("Factura duplicada");
  await dialog.getByRole("button", { name: "Enviar solicitud de anulación" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Anular la factura VEN/2026/0001" }),
  ).toBeFocused();
  await expect(page.getByText("La pediste tú: otra persona debe decidirla.")).toBeVisible();
  await inspect(page, "nota-pendiente-propia", false, WIDTHS);
  await page.getByRole("link", { name: "Volver a las notas" }).click();
  await expect(page.getByRole("region", { name: "Notas y solicitudes" })).toContainText(
    "Pendiente",
  );
  await inspect(page, "notas", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("credit note: another person reviews all of it, approves and the invoice shows it", async ({
  page,
}) => {
  const errors = await start(
    page,
    createFinanceBackend({ notes: [partial], userId: MANAGER_ID }),
    "/app/finanzas/aprobaciones",
    finance,
  );
  const review = page.getByRole("link", { name: /^Revisar y decidir/ });
  await expect(review).toBeVisible();
  await inspect(page, "aprobaciones-nota", false, WIDTHS);
  await review.press("Enter");
  const decision = page.getByRole("region", { name: "Decisión" });
  await expect(decision.getByRole("button", { name: "Aprobar" })).toBeEnabled();
  await inspect(page, "nota-por-decidir", false, WIDTHS);
  await decision.getByRole("button", { name: "Aprobar" }).press("Enter");
  await inspect(page, "nota-aprobar", true, WIDTHS);
  await page.getByRole("alertdialog").getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Nota de crédito NCR/2026/0001" })).toBeVisible();
  await inspect(page, "nota-aprobada", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "nota-aprobada-oscuro", false, WIDTHS);
  await page
    .getByRole("region", { name: "Resumen de la nota" })
    .getByRole("link", { name: "VEN/2026/0001" })
    .click();
  await expect(page.getByRole("link", { name: "Acreditado con NCR/2026/0001" })).toBeVisible();
  await inspect(page, "factura-acreditada", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("credit note download: file, loading and error", async ({ page }) => {
  const issued = creditRequest(agencyInvoice, [first.service_id], {
    status: "issued",
    number: "NCR/2026/0001",
    note_date: "2026-12-25",
    approval_revision: 2,
    decided_by_user_id: MANAGER_ID,
    decided_by_name: "Marta Sintética",
    decided_at: "2026-12-25T13:45:00+00:00",
  });
  const backend = createFinanceBackend({ notes: [issued] });
  await start(page, backend, `/app/finanzas/notas/${issued.id}`, finance);
  const button = page.getByRole("button", { name: "Descargar PDF" });
  await expect(button).toBeVisible();
  const saved = page.waitForEvent("download");
  await button.press("Enter");
  expect((await saved).suggestedFilename()).toBe("nota-de-credito-NCR-2026-0001.pdf");
  await inspect(page, "nota-pdf", false, WIDTHS);

  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/finance/credit-notes/*/pdf", async (route) => {
    await held;
    await route.fallback();
  });
  backend.beforeNextWrite(() => "lose-reply");
  await button.click();
  await expect(page.getByRole("button", { name: "Preparando PDF…" })).toBeDisabled();
  await inspect(page, "nota-pdf-preparando", false, WIDTHS);
  release();
  await expect(page.getByRole("alert")).toBeVisible();
  await inspect(page, "nota-pdf-error", false, WIDTHS);
  await expect(button).toBeEnabled();
});

test("credit note: a closed month is explained and the note cannot be approved", async ({
  page,
}) => {
  await start(
    page,
    createFinanceBackend({
      notes: [partial],
      periods: [{ ...december, status: "closed" }],
      userId: MANAGER_ID,
    }),
    `/app/finanzas/notas/${partial.id}`,
    finance,
  );
  const decision = page.getByRole("region", { name: "Decisión" });
  await expect(decision.getByRole("button", { name: "Aprobar" })).toBeDisabled();
  await expect(decision.getByRole("link", { name: "Ir a los meses contables" })).toBeVisible();
  await inspect(page, "nota-mes-cerrado", false, WIDTHS);
});
