// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FINANCE_NOW, TODAY } from "../e2e/finance-fixture";
import {
  branchReader,
  operationsUser,
  payablesBackend,
  payablesPath,
  readerOnly,
  reservationsUser,
  salesUser,
  secondSupplier,
  supplierStatementPath,
} from "../e2e/payables-fixture";
import { supplier as eastSupplier } from "../e2e/supplier-invoice-fixture";
import { openInvoice1, postedPaymentId } from "../e2e/supplier-payment-fixture";
import { es } from "../src/i18n/es";
import { openFinance, row, textOf } from "./finance-harness";

const payables = es.finance.suppliers.payables;
const statement = es.finance.suppliers.statement;

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(FINANCE_NOW) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.findByRole("region", { name });

describe("payables aging (Por pagar)", () => {
  it("shows totals by currency, supplier aging buckets, invoice-date explanation, as_of date, and filters in URL", async () => {
    const backend = payablesBackend({ membership: readerOnly });
    const router = openFinance(payablesPath, backend, { membership: readerOnly });

    const financeNav = await screen.findByRole("navigation", { name: es.finance.viewsLabel });
    expect(financeNav.textContent).not.toContain("Por pagar");
    expect(
      within(
        screen.getByRole("navigation", { name: es.finance.suppliers.sectionsLabel }),
      ).getByRole("link", { name: "Por pagar" }),
    ).toBeTruthy();

    const eastDop = await row(/Traslados del Este.*Pesos/);
    expect(textOf(eastDop)).toBe(
      "Traslados del EstePesosRD$ 1,800.00RD$ 600.00RD$ 0.00RD$ 400.00RD$ 2,800.00",
    );
    const eastUsd = await row(/Traslados del Este.*Dólares/);
    expect(textOf(eastUsd)).toContain("100.00 USD0.00 USD0.00 USD250.00 USD350.00 USD");

    const totals = await region(payables.totalsTitle);
    expect(within(totals).getAllByRole("row")).toHaveLength(3);
    expect(textOf(totals)).toContain("RD$ 3,600.00");
    expect(textOf(totals)).toContain("350.00 USD");

    expect(textOf(document.body)).toContain("fecha de cada factura");
    expect(textOf(document.body)).toContain("vencimiento");
    expect(textOf(document.body)).toContain("Situación al 25 dic 2026.");

    await userEvent.selectOptions(
      screen.getByLabelText(es.finance.suppliers.supplier),
      secondSupplier.id,
    );
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ supplier: secondSupplier.id });
    });
    expect(textOf(await region(payables.totalsTitle))).toContain("RD$ 800.00");
    expect(textOf(await region(payables.totalsTitle))).not.toContain("USD");

    await userEvent.selectOptions(
      screen.getByLabelText(es.finance.receivable.columns.currency),
      "USD",
    );
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        supplier: secondSupplier.id,
        currency: "USD",
      });
    });
    expect(await screen.findByText(es.finance.filters.emptyTitle)).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: es.patterns.filters.clear }));
    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
    expect(await row(/Traslados del Este.*Dólares/)).toBeTruthy();
  });

  it("handles loading, error+retry, and empty states", async () => {
    openFinance(payablesPath, payablesBackend(), {
      failReads: (path) => path.endsWith("payables-aging"),
    });
    expect(await screen.findByText("Servicio no disponible.")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: es.catalog.actions.retry }));
    cleanup();

    openFinance(payablesPath, payablesBackend({ agingRows: [] }));
    expect(await screen.findByText(payables.emptyTitle)).toBeTruthy();
    expect(screen.getByText(payables.emptyDescription)).toBeTruthy();
  });
});

describe("supplier statement", () => {
  it("shows summary, distinguishes voids and reversals, explains negative balance, filters dates, and links round-trip", async () => {
    const backend = payablesBackend({ membership: readerOnly });
    const router = openFinance(payablesPath, backend, { membership: readerOnly });

    const eastDopRow = await row(/Traslados del Este.*Pesos/);
    await userEvent.click(within(eastDopRow).getByRole("link", { name: eastSupplier.name }));

    await screen.findByRole("heading", { level: 1, name: statement.titleOf(eastSupplier.name) });
    const summary = await region(statement.summary);
    expect(textOf(summary)).toContain(`${statement.invoiced}RD$ 3,500.00`);
    expect(textOf(summary)).toContain(`${statement.voided}RD$ 700.00`);
    expect(textOf(summary)).toContain(`${statement.paid}RD$ 1,200.00`);
    expect(textOf(summary)).toContain(`${statement.balance}RD$ 1,600.00`);
    expect(textOf(summary)).toContain(`${statement.payable}RD$ 1,800.00`);
    expect(textOf(summary)).toContain(`${statement.unapplied}RD$ 200.00`);

    expect(await row(/^Anulación de factura, TR-VOID/)).toBeTruthy();
    expect(await row(/^Reverso de un pago, TRF-500/)).toBeTruthy();
    const invoiceRow = await row(/^Factura TR-301/);
    expect(invoiceRow.querySelectorAll(".help")).toHaveLength(1);
    expect(invoiceRow.querySelector(".help")?.textContent).toBe("COM/2026/0031");
    const invoiceLink = within(invoiceRow).getByRole("link", { name: "Factura TR-301" });
    expect(invoiceLink.getAttribute("href")).toBe(
      `/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`,
    );
    const paymentRow = await row(/^Pago TRF-501/);
    expect(paymentRow.querySelectorAll(".help")).toHaveLength(1);
    expect(paymentRow.querySelector(".help")?.textContent).toBe("BCO/2026/0501");
    const paymentLink = within(paymentRow).getByRole("link", { name: "Pago TRF-501" });
    expect(paymentLink.getAttribute("href")).toBe(
      `/app/finanzas/proveedores/pagos/${postedPaymentId}`,
    );

    const paymentsNavLink = within(summary).getByRole("link", { name: statement.seePayments });
    expect(paymentsNavLink.getAttribute("href")).toContain(`supplier=${eastSupplier.id}`);
    expect(paymentsNavLink.getAttribute("href")).toContain("currency=DOP");
    const invoicesNavLink = within(summary).getByRole("link", { name: statement.seeInvoices });
    expect(invoicesNavLink.getAttribute("href")).toContain(`supplier=${eastSupplier.id}`);
    expect(invoicesNavLink.getAttribute("href")).toContain("currency=DOP");

    await userEvent.type(screen.getByLabelText(es.finance.filters.from), "2026-12-22");
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ from: "2026-12-22" });
    });
    expect(screen.queryByRole("link", { name: "Factura TR-301" })).toBeNull();
    expect(screen.getByRole("link", { name: "Pago TRF-501" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Dólares" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ currency: "USD" });
    });
    expect(textOf(await region(statement.summary))).toContain(
      `${statement.balance}150.00 USD a favor de la empresa`,
    );
    const cashRow = await row(/^Pago en efectivo/);
    expect(cashRow.querySelector(".help")?.textContent).toBe("BCO/2026/0401");
    expect(textOf(cashRow)).toContain("150.00 USD a favor de la empresa");
    const noDocRow = await row(/^Factura sin número/);
    expect(noDocRow.querySelector(".help")?.textContent).toBe("COM/2026/0034");
    expect(textOf(document.body)).not.toContain("-150.00 USD a favor");
  });

  it("links from supplier invoice detail and payment detail back to the supplier statement", async () => {
    const backend = payablesBackend({ membership: readerOnly });
    openFinance(`/app/finanzas/proveedores/facturas/${openInvoice1.invoice_id}`, backend, {
      membership: readerOnly,
    });
    const fromInvoice = await screen.findByRole("link", { name: statement.open });
    expect(fromInvoice.getAttribute("href")).toContain(`supplier=${eastSupplier.id}`);
    expect(fromInvoice.getAttribute("href")).toContain("currency=DOP");
    await userEvent.click(fromInvoice);
    expect(
      await screen.findByRole("heading", { level: 1, name: statement.titleOf(eastSupplier.name) }),
    ).toBeTruthy();
    cleanup();

    openFinance(`/app/finanzas/proveedores/pagos/${postedPaymentId}`, backend, {
      membership: readerOnly,
    });
    const fromPayment = await screen.findByRole("link", { name: statement.open });
    expect(fromPayment.getAttribute("href")).toContain(`supplier=${eastSupplier.id}`);
    expect(fromPayment.getAttribute("href")).toContain("currency=USD");
    await userEvent.click(fromPayment);
    expect(
      await screen.findByRole("heading", { level: 1, name: statement.titleOf(eastSupplier.name) }),
    ).toBeTruthy();
    expect(textOf(await region(statement.summary))).toContain("150.00 USD a favor de la empresa");
  });

  it("explains single-branch restrictions, missing supplier, and invalid dates", async () => {
    const branchStatement = {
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
          type: "invoice" as const,
          id: openInvoice1.invoice_id,
          number: "COM/2026/0031",
          document: openInvoice1.number,
          date: TODAY,
          amount: "1500.00",
          balance: "1500.00",
        },
      ],
    };
    const backend = payablesBackend({
      membership: branchReader,
      branchScopedStatement: branchStatement,
    });
    openFinance(payablesPath, backend, { membership: branchReader });
    expect(await screen.findByText(payables.branchNotice)).toBeTruthy();
    cleanup();

    openFinance(`${supplierStatementPath}?supplier=${eastSupplier.id}&currency=DOP`, backend, {
      membership: branchReader,
    });
    expect(await screen.findByText(statement.branchNotice)).toBeTruthy();
    expect(textOf(await region(statement.summary))).toContain("RD$ 1,500.00");
    expect(textOf(await region(statement.summary))).toContain("RD$ 1,000.00");
    cleanup();

    openFinance(supplierStatementPath, payablesBackend({ membership: readerOnly }), {
      membership: readerOnly,
    });
    expect(await screen.findByText(statement.noSupplier)).toBeTruthy();
    cleanup();

    openFinance(
      `${supplierStatementPath}?supplier=${eastSupplier.id}&currency=DOP&from=2026-12-25&to=2026-12-20`,
      payablesBackend({ membership: readerOnly }),
      { membership: readerOnly },
    );
    expect(await screen.findByText(es.finance.suppliers.invalidDates)).toBeTruthy();
    expect(backend.requests.filter((r) => r.path === "supplier-statement")).toEqual([]);
  });
});

describe("permissions for payables and supplier statement", () => {
  it.each([
    ["Reservations", reservationsUser],
    ["Sales", salesUser],
    ["Operations", operationsUser],
  ])(
    "denies %s from seeing or fetching payables aging or supplier statement",
    async (_label, membership) => {
      const backend = payablesBackend({ membership });
      openFinance(payablesPath, backend, { membership });
      expect(
        await screen.findByRole("heading", { level: 1, name: es.routes.forbidden.heading }),
      ).toBeTruthy();
      expect(backend.requests).toEqual([]);
      cleanup();

      openFinance(`${supplierStatementPath}?supplier=${eastSupplier.id}&currency=DOP`, backend, {
        membership,
      });
      expect(
        await screen.findByRole("heading", { level: 1, name: es.routes.forbidden.heading }),
      ).toBeTruthy();
      expect(backend.requests).toEqual([]);
    },
  );
});
