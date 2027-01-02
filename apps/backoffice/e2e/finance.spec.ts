import { expect, type Page, test } from "@playwright/test";
import {
  createFinanceBackend,
  dollarEntry,
  exchangeRate,
  FINANCE_NOW,
  financeFailure,
  financeMembership,
  MANAGER_ID,
  pesoEntry,
  unusedRate,
  usedRate,
} from "./finance-fixture";
import { inspect, start } from "./operations-harness";

const WIDTHS = [1440, 360];
const finance = { membershipId: financeMembership().id, now: FINANCE_NOW };

test("daily rate: missing, proposed, approved, frozen and its history", async ({ page }) => {
  const backend = createFinanceBackend();
  const errors = await start(page, backend, "/app/finanzas", finance);
  const today = page.getByRole("region", { name: /^Hoy, / });
  await expect(today.getByText(/Falta la tasa de hoy/)).toBeVisible();
  await expect(page).toHaveTitle("Tasa del dólar · Apollo Backoffice");
  await inspect(page, "tasas-falta-hoy", false, WIDTHS);

  // By keyboard, from the button to the saved rate.
  await today.getByRole("button", { name: "Proponer la tasa de hoy" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Proponer una tasa" })).toBeFocused();
  await page.getByLabel("Pesos por dólar").fill("61,12");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Pesos por dólar")).toBeFocused();
  await inspect(page, "tasas-proponer-error", false, WIDTHS);
  await page.getByLabel("Pesos por dólar").fill("61.12345678");
  await page.keyboard.press("Enter");
  await expect(today.getByText("RD$ 61.12345678")).toBeVisible();
  await expect(today.getByText(/falta aprobarla/)).toBeVisible();
  await inspect(page, "tasas-propuesta", false, WIDTHS);

  await today.getByRole("button", { name: "Aprobar" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("RD$ 61.12345678");
  await inspect(page, "tasas-aprobar", true, WIDTHS);
  await page.getByRole("alertdialog").getByRole("button", { name: "Aprobar" }).click();
  await expect(page.getByText(/Se aprobó RD\$\s61.12345678/)).toBeVisible();
  await expect(today.getByText("Aprobada")).toBeVisible();

  const used = page.getByRole("row", { name: /24 dic 2026/ });
  await used.getByRole("button", { name: "Corregir" }).click();
  await expect(page.getByText(/ya se usó en un asiento/)).toBeVisible();
  await inspect(page, "tasas-usada", false, WIDTHS);
  await page.getByRole("button", { name: "Cerrar", exact: true }).click();
  await expect(used.getByRole("button", { name: "Corregir" })).toBeFocused();

  await page
    .getByRole("row", { name: /25 dic 2026/ })
    .getByRole("button", { name: "Historial" })
    .click();
  await expect(page.getByText("Propuesta: RD$ 61.12345678")).toBeVisible();
  await inspect(page, "tasas-historial", false, WIDTHS);

  await page.getByLabel("Desde").fill("2026-12-24");
  await expect(page).toHaveURL(/\/app\/finanzas\?from=2026-12-24$/);
  await expect(page.getByRole("row", { name: /23 dic 2026/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a rate changed by someone else keeps what was typed", async ({ page }) => {
  const backend = createFinanceBackend({ rates: [exchangeRate(), usedRate, unusedRate] });
  await start(page, backend, "/app/finanzas", finance);
  const row = page.getByRole("row", { name: /25 dic 2026/ });
  await row.getByRole("button", { name: "Corregir" }).click();
  await page.getByLabel("Pesos por dólar").fill("61.5");
  backend.beforeNextWrite(() => {
    const index = backend.state.rates.findIndex((rate) => rate.id === exchangeRate().id);
    backend.state.rates[index] = exchangeRate({ rate: "61.40000000", revision: 2 });
    return undefined;
  });
  await page.getByRole("button", { name: "Guardar corrección" }).click();
  await expect(page.getByText("El registro cambió mientras lo editabas")).toBeVisible();
  await expect(page.getByRole("cell", { name: "RD$ 61.40000000" }).first()).toBeVisible();
  await expect(page.getByLabel("Pesos por dólar")).toHaveValue("61.5");
  await inspect(page, "tasas-conflicto", false, WIDTHS);
});

test("months: close, ask for a reopening and retry the same operation", async ({ page }) => {
  const backend = createFinanceBackend();
  await start(page, backend, "/app/finanzas", finance);
  await page.getByRole("link", { name: "Meses contables" }).click();
  await expect(page.getByRole("heading", { name: "Meses contables" })).toBeFocused();
  await expect(page.getByText("Reapertura pedida: otra persona debe decidir")).toBeVisible();
  await inspect(page, "meses-lista", false, WIDTHS);

  await page.getByRole("button", { name: "Abrir mes" }).click();
  await page.getByLabel("Mes", { exact: true }).fill("2027-01");
  await inspect(page, "meses-abrir", false, WIDTHS);
  await page.getByRole("button", { name: "Abrir mes" }).last().press("Enter");
  await expect(page.getByRole("row", { name: /enero de 2027/ })).toBeVisible();

  const december = page.getByRole("row", { name: /diciembre de 2026/ });
  const dialog = page.getByRole("alertdialog");
  await december.getByRole("button", { name: "Cerrar mes" }).click();
  await expect(dialog).toContainText("Nadie podrá registrar movimientos");
  await inspect(page, "meses-cerrar", true, WIDTHS);
  await page.keyboard.press("Escape");
  await expect(december.getByRole("button", { name: "Cerrar mes" })).toBeFocused();
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Cerrar mes" }).click();
  await expect(december.getByText("Cerrado")).toBeVisible();

  await december.getByRole("button", { name: "Pedir reapertura" }).click();
  await expect(dialog.getByLabel("Motivo")).toBeFocused();
  await page.keyboard.type("Falta la factura de un proveedor");
  backend.beforeNextWrite(() => "lose-reply");
  await dialog.getByRole("button", { name: "Pedir reapertura" }).click();
  await expect(dialog.getByText("Resultado incierto en el envío anterior")).toBeVisible();
  await inspect(page, "meses-reapertura-incierta", true, WIDTHS);
  await dialog.getByRole("button", { name: "Reintentar envío original" }).click();
  await expect(page.getByText(/Se pidió la reapertura de diciembre de 2026/)).toBeVisible();
  const [first, second] = backend.writes.slice(-2);
  expect(second).toEqual(first);
});

test("empty, failing, read only, denied and dark", async ({ page }) => {
  const backend = createFinanceBackend({
    membership: financeMembership({ capabilities: ["finance.view"] }),
    rates: [],
    periods: [],
    approvals: [],
  });
  const handle = backend.handle.bind(backend);
  let failing = true;
  backend.handle = (method, url, body) =>
    failing && url.pathname.includes("/finance/")
      ? financeFailure(503, "service_unavailable", "Servicio no disponible.")
      : handle(method, url, body);
  await start(page, backend, "/app/finanzas", finance);
  await expect(page.getByText("No se pudo consultar la tasa de hoy")).toBeVisible();
  await inspect(page, "tasas-error", false, WIDTHS);
  failing = false;
  // Each panel recovers on its own, and the first button stays until its answer arrives.
  for (const name of [/^Hoy,/, "Tasas por día"]) {
    await page.getByRole("region", { name }).getByRole("button", { name: "Reintentar" }).click();
  }
  await expect(page.getByText("Todavía no hay tasas")).toBeVisible();
  await expect(page.getByRole("button", { name: /Proponer/ })).toHaveCount(0);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "tasas-solo-lectura-oscuro", false, WIDTHS);
  await page.getByRole("link", { name: "Meses contables" }).click();
  await expect(page.getByText("Todavía no se ha abierto ningún mes")).toBeVisible();
  await inspect(page, "meses-vacio-oscuro", false, WIDTHS);
});

test("without finance.view the section is not offered", async ({ page }) => {
  const backend = createFinanceBackend({
    membership: financeMembership({
      profile: "reservations",
      capabilities: ["reservations.view"],
    }),
  });
  await start(page, backend, "/app/finanzas/meses", finance);
  await expect(page.getByRole("heading", { name: "Sin permiso para esta sección" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Finanzas" })).toHaveCount(0);
  expect(backend.requests).toEqual([]);
  await inspect(page, "sin-permiso", false, WIDTHS);
});

test("approvals: the requester waits and another person decides", async ({ page }) => {
  await start(page, createFinanceBackend(), "/app/finanzas/aprobaciones", finance);
  await expect(page.getByText("La pediste tú: otra persona debe decidirla.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aprobar", exact: true })).toHaveCount(0);
  await inspect(page, "aprobaciones-propia", false, WIDTHS);
});

test("approvals: decide by keyboard and read the decided ones", async ({ page }) => {
  const backend = createFinanceBackend({ userId: MANAGER_ID });
  const errors = await start(page, backend, "/app/finanzas/aprobaciones", finance);
  const row = page.getByRole("row", { name: /Reabrir octubre de 2026/ });
  await inspect(page, "aprobaciones-pendientes", false, WIDTHS);
  await row.getByRole("button", { name: "Aprobar" }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Falta registrar la factura");
  await inspect(page, "aprobaciones-confirmar", true, WIDTHS);
  await dialog.getByRole("button", { name: "Aprobar" }).press("Enter");
  await expect(page.getByText("Se aprobó: Reabrir octubre de 2026.")).toBeVisible();
  await expect(page.getByText("No hay solicitudes pendientes")).toBeVisible();
  await page.getByRole("button", { name: "Aprobadas" }).click();
  await expect(row.getByText("Marta Sintética")).toBeVisible();
  await inspect(page, "aprobaciones-decididas", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("entries: from a used rate to the entry that used it", async ({ page }) => {
  const errors = await start(page, createFinanceBackend(), "/app/finanzas", finance);
  await page
    .getByRole("row", { name: /24 dic 2026/ })
    .getByRole("button", { name: "Corregir" })
    .click();
  await page.getByRole("link", { name: "Ver los asientos de ese día" }).click();
  await expect(page).toHaveURL(/asientos\?from=2026-12-24&to=2026-12-24$/);
  await expect(page.getByRole("heading", { name: "Asientos", exact: true })).toBeFocused();
  await expect(page.getByRole("link", { name: "CJD/2026/0007" })).toHaveCount(0);
  await inspect(page, "asientos-filtrados", false, WIDTHS);
  await page.getByRole("link", { name: "VEN/2026/0001" }).click();
  await expect(page.getByText("RD$ 60.95000000 por dólar")).toBeVisible();
  await inspect(page, "asiento-detalle", false, WIDTHS);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "asiento-detalle-oscuro", false, WIDTHS);
  expect(errors).toEqual([]);
});

test("entries export and trial balance: keyboard, CSV download, 360px viewport and unbalanced error", async ({
  page,
}, testInfo) => {
  const backend = createFinanceBackend();
  const errors = await start(page, backend, "/app/finanzas/asientos", finance);

  const exportButton = page.getByRole("button", { name: "Exportar asientos" });
  await exportButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toContainText("Elige las fechas «Desde» y «Hasta»");

  await page.getByLabel("Desde").fill("2026-12-01");
  await page.getByLabel("Hasta").fill("2026-12-31");
  const downloadPromise = page.waitForEvent("download");
  await exportButton.press("Enter");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("asientos-2026-12-01-2026-12-31.csv");
  await download.saveAs(testInfo.outputPath("asientos-2026-12-01-2026-12-31.csv"));

  await page.getByRole("link", { name: "Balance de comprobación" }).press("Enter");
  await expect(page).toHaveURL(
    /\/app\/finanzas\/asientos\/balance\?from=2026-12-01&to=2026-12-31$/,
  );
  await expect(page.getByRole("heading", { name: "Balance de comprobación" })).toBeFocused();
  await expect(page.getByRole("row", { name: /1201 · Cuentas por cobrar/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Totales/ })).toBeVisible();
  await inspect(page, "balance-comprobacion", false, WIDTHS);

  // Verify actual 360px viewport width (inspect resets to 1440 after running).
  await page.setViewportSize({ width: 360, height: 900 });
  expect(page.viewportSize()).toEqual({ width: 360, height: 900 });
  const overflow360 = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow360).toBeLessThanOrEqual(0);
  await inspect(page, "balance-comprobacion-360-real", false, [360]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "balance-comprobacion-oscuro", false, WIDTHS);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  expect(errors).toEqual([]);

  const unbalancedErrors = await start(
    page,
    createFinanceBackend({ balanced: false }),
    "/app/finanzas/asientos/balance",
    finance,
  );
  await expect(page.getByRole("alert")).toContainText("El libro no cuadra");
  await inspect(page, "balance-comprobacion-descuadrado", false, WIDTHS);
  expect(unbalancedErrors).toEqual([]);
});

test("income statement and balance sheet: switch reports by keyboard, 360px, dark mode, and unbalanced alert", async ({
  page,
}) => {
  const statementEntries = [
    {
      ...dollarEntry,
      lines: [
        {
          account: { role: "receivable", code: "1201", name: "Cuentas por cobrar" },
          label: "Servicios turísticos",
          debit: "5000000.00",
          credit: "0.00",
          amount: "82034.45",
        },
        {
          account: { role: "income", code: "4101", name: "Ingresos por servicios" },
          label: "Servicios turísticos",
          debit: "0.00",
          credit: "5000000.00",
          amount: "-82034.45",
        },
      ],
    },
    {
      ...pesoEntry,
      id: "44444444-0000-4000-8000-000000000003",
      number: "COM/2026/0002",
      journal: "purchases",
      branch_id: null,
      entry_date: "2026-12-23",
      description: "Costo directo de servicios",
      lines: [
        {
          account: { role: "cost", code: "5101", name: "Costo de servicios" },
          label: "Proveedores de traslado",
          debit: "1850000.00",
          credit: "0.00",
          amount: "1850000.00",
        },
        {
          account: { role: "payable", code: "2101", name: "Cuentas por pagar" },
          label: "Proveedores por pagar",
          debit: "0.00",
          credit: "1850000.00",
          amount: "-1850000.00",
        },
      ],
    },
    {
      ...pesoEntry,
      id: "44444444-0000-4000-8000-000000000004",
      number: "DIF/2026/0003",
      journal: "exchange_difference",
      branch_id: null,
      entry_date: "2026-12-24",
      description: "Diferencia cambiaria negativa",
      lines: [
        {
          account: { role: "exchange_difference", code: "7101", name: "Diferencia de cambio" },
          label: "Pérdida cambiaria",
          debit: "125000.00",
          credit: "0.00",
          amount: "125000.00",
        },
        {
          account: { role: "receivable", code: "1201", name: "Cuentas por cobrar" },
          label: "Ajuste por cobrar",
          debit: "0.00",
          credit: "125000.00",
          amount: "-125000.00",
        },
      ],
    },
    {
      ...pesoEntry,
      id: "44444444-0000-4000-8000-000000000005",
      number: "BCD/2026/0004",
      journal: "bank_dop",
      branch_id: "puj-01",
      entry_date: "2026-12-22",
      description: "Anticipo de cliente en banco",
      lines: [
        {
          account: { role: "bank_dop", code: "1111-PUJ-01", name: "Banco DOP · puj-01" },
          label: "Depósito anticipado",
          debit: "1250000.00",
          credit: "0.00",
          amount: "1250000.00",
        },
        {
          account: { role: "customer_advances", code: "2102", name: "Anticipos de clientes" },
          label: "Anticipo recibido",
          debit: "0.00",
          credit: "1250000.00",
          amount: "-1250000.00",
        },
      ],
    },
  ];
  const expectAmountsInsidePanels = async (target: Page) => {
    const overflows = await target.evaluate(() => {
      const results: Array<{
        text: string;
        right: number;
        panelRight: number;
        left: number;
        panelLeft: number;
      }> = [];
      for (const amount of document.querySelectorAll(".tabular-amount")) {
        const panel = amount.closest(".list-panel, .editor");
        if (!panel) continue;
        const a = amount.getBoundingClientRect();
        const p = panel.getBoundingClientRect();
        if (a.right > p.right + 0.5 || a.left < p.left - 0.5) {
          results.push({
            text: amount.textContent ?? "",
            right: a.right,
            panelRight: p.right,
            left: a.left,
            panelLeft: p.left,
          });
        }
      }
      return results;
    });
    expect(overflows).toEqual([]);
  };

  const errors = await start(
    page,
    createFinanceBackend({ entries: statementEntries }),
    "/app/finanzas/asientos",
    finance,
  );
  await page.getByRole("link", { name: "Estado de resultados" }).press("Enter");
  await expect(page).toHaveURL(
    /\/app\/finanzas\/asientos\/resultados\?from=2026-01-01&to=2026-12-25$/,
  );
  await expect(page.getByRole("heading", { name: "Estado de resultados" })).toBeFocused();
  await expect(page.getByRole("row", { name: /4101 · Ingresos por servicios/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /5101 · Costo de servicios/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /7101 · Diferencia de cambio/ })).toContainText(
    "-125,000.00",
  );
  await expect(page.getByRole("region", { name: "Resultado bruto" })).toContainText(
    "RD$ 3,150,000.00",
  );
  await expect(page.getByRole("region", { name: "Resultado del periodo" })).toContainText(
    "RD$ 3,025,000.00",
  );
  await inspect(page, "estado-resultados", false, [1440]);
  await page.setViewportSize({ width: 360, height: 900 });
  await expectAmountsInsidePanels(page);
  await inspect(page, "estado-resultados", false, [360]);

  await page
    .getByRole("navigation", { name: "Informes contables" })
    .getByRole("link", { name: "Balance general" })
    .press("Enter");
  await expect(page).toHaveURL(/\/app\/finanzas\/asientos\/balance-general\?as_of=2026-12-25$/);
  await expect(page.getByRole("heading", { name: "Balance general" })).toBeFocused();
  await expect(page.getByRole("row", { name: /1201 · Cuentas por cobrar/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /2101 · Cuentas por pagar/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /2102 · Anticipos de clientes/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Resultado acumulado/ })).toContainText("Calculado");
  await expect(page.getByRole("region", { name: "Total pasivo y patrimonio" })).toContainText(
    "RD$ 6,125,000.00",
  );
  await inspect(page, "balance-general", false, [1440]);
  await page.setViewportSize({ width: 360, height: 900 });
  await expectAmountsInsidePanels(page);
  await inspect(page, "balance-general", false, [360]);

  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "balance-general-oscuro", false, [1440]);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  expect(errors).toEqual([]);

  const unbalancedErrors = await start(
    page,
    createFinanceBackend({ entries: statementEntries, balanced: false }),
    "/app/finanzas/asientos/balance-general",
    finance,
  );
  await expect(page.getByRole("alert")).toContainText("El balance no cuadra");
  await inspect(page, "balance-general-descuadrado", false, [1440]);
  expect(unbalancedErrors).toEqual([]);
});

test("accounting cash flow: keyboard switch, summary/reasons/boxes, branch filter, 360px, dark mode, and unbalanced alert", async ({
  page,
}) => {
  const cashFlowEntries = [
    {
      ...pesoEntry,
      id: "88888888-0000-4000-8000-000000000001",
      number: "CJD/2026/0001",
      journal: "cash_dop",
      branch_id: "puj-01",
      entry_date: "2026-11-15",
      description: "Saldo inicial en caja",
      lines: [
        {
          account: { role: "cash_dop", code: "1101-PUJ-01", name: "Caja DOP · puj-01" },
          label: "Cobro previo",
          debit: "1000.00",
          credit: "0.00",
          amount: "1000.00",
        },
        {
          account: { role: "customer_advances", code: "2102", name: "Anticipos de clientes" },
          label: "Cliente",
          debit: "0.00",
          credit: "1000.00",
          amount: "-1000.00",
        },
      ],
    },
    {
      ...dollarEntry,
      id: "88888888-0000-4000-8000-000000000002",
      number: "CJU/2026/0001",
      journal: "cash_usd",
      branch_id: "puj-01",
      entry_date: "2026-12-05",
      description: "Cobro USD en caja",
      lines: [
        {
          account: { role: "cash_usd", code: "1102-PUJ-01", name: "Caja USD · puj-01" },
          label: "Cobro USD",
          debit: "6000.00",
          credit: "0.00",
          amount: "100.00",
        },
        {
          account: { role: "customer_advances", code: "2102", name: "Anticipos de clientes" },
          label: "Anticipo USD",
          debit: "0.00",
          credit: "6000.00",
          amount: "-100.00",
        },
      ],
    },
    {
      ...pesoEntry,
      id: "88888888-0000-4000-8000-000000000003",
      number: "CJD/2026/0002",
      journal: "cash_dop",
      branch_id: "puj-01",
      entry_date: "2026-12-10",
      description: "Depósito de caja a banco",
      lines: [
        {
          account: { role: "bank_dop", code: "1111-PUJ-01", name: "Banco DOP · puj-01" },
          label: "Depósito",
          debit: "400.00",
          credit: "0.00",
          amount: "400.00",
        },
        {
          account: { role: "cash_dop", code: "1101-PUJ-01", name: "Caja DOP · puj-01" },
          label: "Depósito",
          debit: "0.00",
          credit: "400.00",
          amount: "-400.00",
        },
      ],
    },
    {
      ...pesoEntry,
      id: "88888888-0000-4000-8000-000000000004",
      number: "DIA/2026/0010",
      journal: "general",
      branch_id: "sdq-01",
      entry_date: "2026-12-15",
      description: "Gasto administrativo",
      lines: [
        {
          account: { role: null, code: "6101", name: "Gastos administrativos" },
          label: "Papelería",
          debit: "250.00",
          credit: "0.00",
          amount: "250.00",
        },
        {
          account: { role: "cash_dop", code: "1101-SDQ-01", name: "Caja DOP · sdq-01" },
          label: "Salida de caja",
          debit: "0.00",
          credit: "250.00",
          amount: "-250.00",
        },
      ],
    },
  ];
  const expectAmountsInsidePanels = async (target: Page) => {
    const overflows = await target.evaluate(() => {
      const results: Array<{
        text: string;
        right: number;
        panelRight: number;
        left: number;
        panelLeft: number;
      }> = [];
      for (const amount of document.querySelectorAll(".tabular-amount")) {
        const panel = amount.closest(".list-panel, .editor");
        if (!panel) continue;
        const a = amount.getBoundingClientRect();
        const p = panel.getBoundingClientRect();
        if (a.right > p.right + 0.5 || a.left < p.left - 0.5) {
          results.push({
            text: amount.textContent ?? "",
            right: a.right,
            panelRight: p.right,
            left: a.left,
            panelLeft: p.left,
          });
        }
      }
      return results;
    });
    expect(overflows).toEqual([]);
  };

  const errors = await start(
    page,
    createFinanceBackend({ entries: cashFlowEntries, accountTypes: { "6101": "expense" } }),
    "/app/finanzas/asientos",
    finance,
  );
  await page.getByRole("link", { name: "Flujo de efectivo contable" }).press("Enter");
  await expect(page).toHaveURL(
    /\/app\/finanzas\/asientos\/flujo-efectivo\?from=2026-01-01&to=2026-12-25$/,
  );
  await expect(page.getByRole("heading", { name: "Flujo de efectivo contable" })).toBeFocused();
  await expect(page.getByRole("region", { name: "Resumen del periodo (DOP)" })).toContainText(
    "RD$ 6,750.00",
  );
  await expect(page.getByRole("row", { name: /Cobros de clientes/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Gastos/ })).toBeVisible();
  await expect(
    page.getByRole("row", { name: /Caja en dólares de la sucursal puj-01/ }),
  ).toContainText(/100\.00\s+USD/);
  await inspect(page, "flujo-efectivo", false, [1440]);
  await page.setViewportSize({ width: 360, height: 900 });
  await expectAmountsInsidePanels(page);
  await inspect(page, "flujo-efectivo", false, [360]);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await inspect(page, "flujo-efectivo-oscuro", false, [1440]);
  await page.evaluate(() => document.documentElement.removeAttribute("data-theme"));
  expect(errors).toEqual([]);

  const unbalancedErrors = await start(
    page,
    createFinanceBackend({
      entries: cashFlowEntries,
      accountTypes: { "6101": "expense" },
      balanced: false,
    }),
    "/app/finanzas/asientos/flujo-efectivo",
    finance,
  );
  await expect(page.getByRole("alert")).toContainText("El flujo de efectivo no cuadra");
  await inspect(page, "flujo-efectivo-descuadrado", false, [1440]);
  expect(unbalancedErrors).toEqual([]);
});
