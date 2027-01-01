import type {
  FinancePayableService,
  FinanceSupplierInvoiceDetail,
  FinanceSupplierInvoiceException,
} from "../src/api/finance-api";
import {
  createFinanceBackend,
  FINANCE_NOW,
  financeMembership,
  octoberRequest,
  TODAY,
} from "./finance-fixture";
import { treasuryRequest } from "./treasury-fixture";

export const payables = "/app/finanzas/proveedores";
export const accountant = financeMembership({
  capabilities: [...financeMembership().capabilities, "finance.payable"],
});
export const supplier = { id: "15a8c410-0000-4000-8000-000000000001", name: "Traslados del Este" };
const id = (n: number) => `11aaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const service = (
  n: number,
  patch: Partial<FinancePayableService> = {},
): FinancePayableService => ({
  service_id: id(n),
  supplier,
  service_date: TODAY,
  branch_id: "puj-01",
  type: "transfer",
  execution_status: "completed",
  description: "Aeropuerto a hotel",
  reservation_code: `RES-${n}`,
  reservation_id: id(n + 100),
  currency: "DOP",
  committed_amount: "1450.13",
  cost_revision: 2,
  reason: null,
  ...patch,
});
const approval = treasuryRequest({ reason: "El proveedor cobró una hora de espera." });
export const bill: FinanceSupplierInvoiceDetail = {
  id: id(99),
  status: "pending",
  revision: 1,
  supplier,
  number: "TR-218",
  invoice_date: TODAY,
  branch_id: "puj-01",
  currency: "DOP",
  rate: null,
  service_count: 1,
  committed_amount: "1450.13",
  base_amount: "1499.00",
  tax_amount: "0.00",
  total_amount: "1499.00",
  difference_amount: "48.87",
  needs_approval: true,
  approval_id: approval.approval_id,
  entry_id: null,
  entry_number: null,
  registered_by_user_id: 7,
  registered_at: FINANCE_NOW,
  approval,
  void: null,
  registered_by_name: "Teresa Sintética",
  obstacles: [],
  lines: [
    {
      service_id: id(11),
      service_date: TODAY,
      branch_id: "puj-01",
      type: "transfer",
      description: "Aeropuerto a hotel",
      reservation_code: "RES-11",
      reservation_id: id(111),
      cost_revision: 2,
      no_show: false,
      committed_amount: "1450.13",
      base_amount: "1499.00",
      tax_treatment: "exempt",
      tax_amount: "0.00",
      total_amount: "1499.00",
      changes: ["cost"],
    },
  ],
};
const change: FinanceSupplierInvoiceException = {
  invoice_id: bill.id,
  number: bill.number,
  service_id: id(11),
  type: "transfer",
  reservation_id: id(111),
  reservation_code: "RES-11",
  description: "Aeropuerto a hotel",
  supplier,
  differences: ["cost", "service_date", "supplier", "execution_status"],
  invoiced: {
    supplier_id: supplier.id,
    service_date: TODAY,
    execution_status: "completed",
    currency: "DOP",
    committed_amount: "1450.13",
  },
  current: {
    supplier_id: null,
    service_date: "2026-12-24",
    execution_status: "in_progress",
    currency: null,
    committed_amount: null,
  },
};
export const detail = `${payables}/facturas/${bill.id}`;
export function supplierBackend({ invoice = bill, membership = accountant, userId = 7 } = {}) {
  const backend = createFinanceBackend({
    membership,
    userId,
    approvals: [
      {
        ...octoberRequest,
        id: approval.approval_id,
        kind: invoice.void ? "supplier_invoice_void" : "supplier_invoice",
        subject_id: invoice.id,
        subject: "Factura TR-218",
        reason: approval.reason,
      },
    ],
  });
  const handle = backend.handle;
  const observed: string[] = [];
  backend.handle = (method, url, body) => {
    const path = url.pathname.replace("/api/apollo/v1/", "");
    observed.push(path + url.search);
    const reply = (data: unknown, page = 1, has_more = false) => ({
      status: 200,
      body: { data, page, has_more },
    });
    if (path === "parties/suppliers") return reply([supplier]);
    if (method === "GET") {
      if (path === "finance/payable-services") {
        if (url.searchParams.get("execution_status") === "no_show")
          return reply([service(5, { execution_status: "no_show" })]);
        if (url.searchParams.get("page") === "2") return reply([service(2)], 2);
        return reply(
          [
            service(1),
            service(3, { reason: "cost_rule_pending", committed_amount: null }),
            service(7, {
              reason: "cost_none",
              committed_amount: null,
              currency: null,
              unrated_reason: "Traslado urgente por cambio de vuelo",
            }),
            service(4, { currency: "USD", committed_amount: "71.88" }),
            service(6, { supplier: { id: id(22), name: "Bus del Sur" } }),
          ],
          1,
          true,
        );
      }
      if (path === "finance/supplier-invoices") return reply([invoice]);
      if (path === "finance/supplier-invoices/exceptions") return reply([change]);
      if (path.startsWith("finance/supplier-invoices/"))
        return { status: 200, body: { data: invoice } };
      if (path === "finance/supplier-invoice-balances")
        return reply([
          {
            invoice_id: invoice.id,
            number: invoice.number,
            entry_number: invoice.entry_number ?? "COM/2026/0001",
            invoice_date: invoice.invoice_date,
            branch_id: invoice.branch_id,
            supplier: invoice.supplier,
            currency: invoice.currency,
            total_amount: invoice.total_amount,
            paid_amount: "0.00",
            pending_amount: "0.00",
            balance: invoice.total_amount,
            status: "open",
            registered_by_user_id: invoice.registered_by_user_id,
          },
        ]);
      if (/^finance\/approvals\/[^/]+\/supplier-applications$/.test(path))
        return { status: 200, body: { data: [] } };
      if (path === "finance/supplier-applications")
        return {
          status: 200,
          body: { data: [], page: 1, has_more: false, remaining_amount: invoice.total_amount },
        };
      if (path === "finance/supplier-statement")
        return {
          status: 200,
          body: {
            data: [],
            page: 1,
            has_more: false,
            supplier: invoice.supplier,
            currency: invoice.currency,
            summary: {
              invoiced: invoice.total_amount,
              voided: "0.00",
              paid: "0.00",
              balance: invoice.total_amount,
              payable: invoice.total_amount,
              unapplied: "0.00",
            },
          },
        };
    }
    return handle(method, url, body);
  };
  return Object.assign(backend, { observed });
}
