import { expect, test } from "@playwright/test";
import { FINANCE_NOW } from "./finance-fixture";
import { inspect, start } from "./operations-harness";
import {
  branchReader,
  payablesBackend,
  payablesPath,
  readerOnly,
  reservationsUser,
  supplierStatementPath,
} from "./payables-fixture";
import { supplier as eastSupplier } from "./supplier-invoice-fixture";
import { openInvoice1, postedPaymentId } from "./supplier-payment-fixture";

const WIDTHS = [1440, 360];
const finance = { membershipId: readerOnly.id, now: FINANCE_NOW };

test("payables aging and supplier statement pass axe, keyboard, dark theme, and round-trip links at 1440 and 360", async ({
  page,
}) => {
  const backend = payablesBackend({ membership: readerOnly });
  const errors = await start(page, backend, payablesPath, finance);

  await expect(page.getByRole("heading", { level: 1, name: "Por pagar" })).toBeVisible();
  await expect(page.getByText(/desde la fecha de cada factura/)).toBeVisible();
  await expect(page.getByText("Situación al 25 dic 2026.")).toBeVisible();
  await inspect(page, "por-pagar", false, WIDTHS);

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "por-pagar-oscuro", false, WIDTHS);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));

  const supplierLink = page
    .getByRole("row", { name: /Traslados del Este.*Pesos/ })
    .getByRole("link", { name: eastSupplier.name });
  await supplierLink.focus();
  await page.keyboard.press("Enter");

  await expect(
    page.getByRole("heading", { level: 1, name: `Estado de cuenta de ${eastSupplier.name}` }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Anulación de factura, TR-VOID" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Reverso de un pago, TRF-500" })).toBeVisible();
  await expect(page.getByText("COM/2026/0031")).toBeVisible();
  await inspect(page, "estado-cuenta-proveedor", false, WIDTHS);

  await page.getByRole("button", { name: "Dólares" }).press("Enter");
  await expect(
    page.getByRole("region", { name: "Resumen" }).getByText("150.00 USD a favor de la empresa"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Factura sin número" })).toBeVisible();
  await inspect(page, "estado-cuenta-proveedor-favor", false, WIDTHS);

  await page.getByRole("link", { name: "Pago en efectivo" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: /Pago a Traslados del Este/ }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Ver el estado de cuenta" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: `Estado de cuenta de ${eastSupplier.name}` }),
  ).toBeVisible();

  await page.goto(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`);
  await page.getByRole("link", { name: "Ver el estado de cuenta" }).press("Enter");
  await expect(
    page.getByRole("heading", { level: 1, name: `Estado de cuenta de ${eastSupplier.name}` }),
  ).toBeVisible();
  expect(page.url()).toContain(`supplier=${eastSupplier.id}`);
  expect(errors).toEqual([]);
});

test("single-branch user sees branch notices and reservations user is denied without requests", async ({
  page,
}) => {
  const branchBackend = payablesBackend({
    membership: branchReader,
    branchScopedStatement: {
      summary: {
        invoiced: "1500.00",
        voided: "0.00",
        paid: "0.00",
        balance: "1500.00",
        payable: "1000.00",
        unapplied: "0.00",
      },
      movements: [
        {
          type: "invoice",
          id: openInvoice1.invoice_id,
          number: "COM/2026/0031",
          document: openInvoice1.number,
          date: "2026-12-25",
          amount: "1500.00",
          balance: "1500.00",
        },
      ],
    },
  });
  const errors = await start(page, branchBackend, payablesPath, {
    membershipId: branchReader.id,
    now: FINANCE_NOW,
  });
  await expect(page.getByText(/No aparecen las facturas conjuntas/)).toBeVisible();
  await inspect(page, "por-pagar-sucursal", false, WIDTHS);

  await page.goto(`${supplierStatementPath}?supplier=${eastSupplier.id}&currency=DOP`);
  await expect(page.getByText(/el saldo puede no cuadrar con las facturas abiertas/)).toBeVisible();
  await inspect(page, "estado-cuenta-sucursal", false, WIDTHS);
  expect(errors).toEqual([]);

  const deniedBackend = payablesBackend({ membership: reservationsUser });
  const deniedErrors = await start(page, deniedBackend, payablesPath, {
    membershipId: reservationsUser.id,
    now: FINANCE_NOW,
  });
  await expect(page.getByRole("heading", { name: "Sin permiso para esta sección" })).toBeVisible();
  expect(deniedBackend.requests).toEqual([]);
  expect(deniedErrors).toEqual([]);
  void postedPaymentId;
});
