import type {
  FinancePayablesAgingRow,
  FinancePayablesAgingTotal,
  FinanceSupplierInvoiceItem,
  FinanceSupplierPaymentDetail,
  FinanceSupplierStatementMovement,
} from "../src/api/finance-api";
import { FINANCE_NOW, financeMembership, TODAY } from "./finance-fixture";
import { supplier as eastSupplier } from "./supplier-invoice-fixture";
import {
  invoiceDetail,
  openInvoice1,
  openInvoice2,
  postedPayment,
  postedPaymentId,
  supplierPaymentBackend,
  treasurer,
  usdInvoice,
} from "./supplier-payment-fixture";

const uuid = (prefix: string, n: number) =>
  `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const secondSupplier = {
  id: uuid("15a8c410", 2),
  name: "Excursiones Caribe Sintéticas",
};

export const payablesPath = "/app/finanzas/proveedores/por-pagar";
export const supplierStatementPath = "/app/finanzas/proveedores/por-pagar/estado";

export const readerOnly = financeMembership({
  id: "72345678-1234-4234-8234-123456789001",
  label: "Finanzas consulta",
  capabilities: ["finance.view"],
});

export const branchReader = financeMembership({
  id: "72345678-1234-4234-8234-123456789002",
  label: "Finanzas PUJ",
  capabilities: ["finance.view"],
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});

export const reservationsUser = financeMembership({
  id: "72345678-1234-4234-8234-123456789003",
  profile: "reservations",
  label: "Reservaciones",
  capabilities: ["reservations.view", "reservations.write"],
});

export const salesUser = financeMembership({
  id: "72345678-1234-4234-8234-123456789004",
  profile: "sales",
  label: "Ventas",
  capabilities: ["sales.view"],
});

export const operationsUser = financeMembership({
  id: "72345678-1234-4234-8234-123456789005",
  profile: "operations",
  label: "Operaciones",
  capabilities: ["operations.view"],
});

export const voidedInvoiceId = uuid("71aaaaaa", 5);
export const advancePaymentId = uuid("72bbbbbb", 5);
export const reversedPaymentId = uuid("72bbbbbb", 6);

const defaultAgingRows: readonly FinancePayablesAgingRow[] = [
  {
    supplier: eastSupplier,
    currency: "DOP",
    days_0_30: "1800.00",
    days_31_60: "600.00",
    days_61_90: "0.00",
    days_over_90: "400.00",
    total: "2800.00",
  },
  {
    supplier: secondSupplier,
    currency: "DOP",
    days_0_30: "0.00",
    days_31_60: "500.00",
    days_61_90: "300.00",
    days_over_90: "0.00",
    total: "800.00",
  },
  {
    supplier: eastSupplier,
    currency: "USD",
    days_0_30: "100.00",
    days_31_60: "0.00",
    days_61_90: "0.00",
    days_over_90: "250.00",
    total: "350.00",
  },
];

const sumBuckets = (rows: readonly FinancePayablesAgingRow[]): FinancePayablesAgingTotal[] => {
  const byCurrency = new Map<"DOP" | "USD", FinancePayablesAgingTotal>();
  for (const row of rows) {
    const existing = byCurrency.get(row.currency) ?? {
      currency: row.currency,
      days_0_30: "0.00",
      days_31_60: "0.00",
      days_61_90: "0.00",
      days_over_90: "0.00",
      total: "0.00",
    };
    const add = (a: string, b: string) =>
      ((BigInt(a.replace(".", "")) + BigInt(b.replace(".", ""))) as bigint)
        .toString()
        .padStart(3, "0")
        .replace(/(\d{2})$/, ".$1");
    byCurrency.set(row.currency, {
      currency: row.currency,
      days_0_30: add(existing.days_0_30, row.days_0_30),
      days_31_60: add(existing.days_31_60, row.days_31_60),
      days_61_90: add(existing.days_61_90, row.days_61_90),
      days_over_90: add(existing.days_over_90, row.days_over_90),
      total: add(existing.total, row.total),
    });
  }
  return [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency));
};

export type PayablesStatementScenario = {
  summary: {
    invoiced: string;
    voided: string;
    paid: string;
    balance: string;
    payable: string;
    unapplied: string;
  };
  movements: readonly FinanceSupplierStatementMovement[];
};

const defaultStatements = new Map<string, PayablesStatementScenario>([
  [
    `${eastSupplier.id}:DOP`,
    {
      summary: {
        invoiced: "3500.00",
        voided: "700.00",
        paid: "1200.00",
        balance: "1600.00",
        payable: "1800.00",
        unapplied: "200.00",
      },
      movements: [
        {
          type: "payment_reversal",
          id: reversedPaymentId,
          number: "BCO/2026/0502",
          document: "TRF-500",
          date: "2026-12-24",
          amount: "400.00",
          balance: "1600.00",
        },
        {
          type: "payment",
          id: postedPaymentId,
          number: "BCO/2026/0501",
          document: "TRF-501",
          date: "2026-12-22",
          amount: "-1200.00",
          balance: "1200.00",
        },
        {
          type: "invoice_void",
          id: voidedInvoiceId,
          number: "COM/2026/0039",
          document: "TR-VOID",
          date: "2026-12-21",
          amount: "-700.00",
          balance: "2400.00",
        },
        {
          type: "payment",
          id: reversedPaymentId,
          number: "BCO/2026/0500",
          document: "TRF-500",
          date: "2026-12-20",
          amount: "-400.00",
          balance: "3100.00",
        },
        {
          type: "invoice",
          id: openInvoice1.invoice_id,
          number: "COM/2026/0031",
          document: openInvoice1.number,
          date: "2026-12-18",
          amount: "1500.00",
          balance: "3500.00",
        },
      ],
    },
  ],
  [
    `${eastSupplier.id}:USD`,
    {
      summary: {
        invoiced: "100.00",
        voided: "0.00",
        paid: "250.00",
        balance: "-150.00",
        payable: "60.00",
        unapplied: "210.00",
      },
      movements: [
        {
          type: "payment",
          id: postedPaymentId,
          number: "BCO/2026/0401",
          document: null,
          date: "2026-12-24",
          amount: "-250.00",
          balance: "-150.00",
        },
        {
          type: "invoice",
          id: usdInvoice.invoice_id,
          number: "COM/2026/0034",
          document: null,
          date: "2026-12-23",
          amount: "100.00",
          balance: "100.00",
        },
      ],
    },
  ],
  [
    `${secondSupplier.id}:DOP`,
    {
      summary: {
        invoiced: "0.00",
        voided: "0.00",
        paid: "0.00",
        balance: "0.00",
        payable: "0.00",
        unapplied: "0.00",
      },
      movements: [],
    },
  ],
]);

export function payablesBackend({
  membership = treasurer,
  agingRows = defaultAgingRows,
  asOf = TODAY,
  statements = defaultStatements,
  branchScopedStatement,
}: {
  membership?: ReturnType<typeof financeMembership>;
  agingRows?: readonly FinancePayablesAgingRow[];
  asOf?: string;
  statements?: Map<string, PayablesStatementScenario>;
  branchScopedStatement?: PayablesStatementScenario;
} = {}) {
  const extraPayments: FinanceSupplierPaymentDetail[] = [
    {
      ...postedPayment,
      id: reversedPaymentId,
      status: "reversed",
      currency: "DOP",
      amount: "400.00",
      payment_date: "2026-12-20",
      entry_number: "BCO/2026/0500",
    },
  ];
  const base = supplierPaymentBackend({
    membership,
    payments: [postedPayment, ...extraPayments],
  });
  const baseHandle = base.handle;

  const supplierInvoices: FinanceSupplierInvoiceItem[] = [
    {
      id: openInvoice1.invoice_id,
      status: "registered",
      revision: 1,
      supplier: eastSupplier,
      number: openInvoice1.number,
      invoice_date: openInvoice1.invoice_date,
      branch_id: openInvoice1.branch_id,
      currency: openInvoice1.currency,
      rate: null,
      service_count: 1,
      committed_amount: openInvoice1.total_amount,
      base_amount: openInvoice1.total_amount,
      tax_amount: "0.00",
      total_amount: openInvoice1.total_amount,
      difference_amount: "0.00",
      needs_approval: false,
      approval_id: null,
      entry_id: uuid("44444444", 301),
      entry_number: openInvoice1.entry_number,
      registered_by_user_id: 7,
      registered_by_name: "Teresa Sintética",
      registered_at: FINANCE_NOW,
      approval: null,
      void: null,
    },
    {
      id: voidedInvoiceId,
      status: "voided",
      revision: 2,
      supplier: eastSupplier,
      number: "TR-VOID",
      invoice_date: "2026-12-19",
      branch_id: "puj-01",
      currency: "DOP",
      rate: null,
      service_count: 1,
      committed_amount: "700.00",
      base_amount: "700.00",
      tax_amount: "0.00",
      total_amount: "700.00",
      difference_amount: "0.00",
      needs_approval: false,
      approval_id: null,
      entry_id: uuid("44444444", 309),
      entry_number: "COM/2026/0039",
      registered_by_user_id: 7,
      registered_by_name: "Teresa Sintética",
      registered_at: FINANCE_NOW,
      approval: null,
      void: null,
    },
  ];
  const voidedDetail = {
    ...invoiceDetail({
      ...openInvoice1,
      invoice_id: voidedInvoiceId,
      number: "TR-VOID",
      total_amount: "700.00",
      balance: "0.00",
      status: "settled",
    }),
    status: "voided" as const,
  };

  base.handle = (method, url, body) => {
    const path = url.pathname.replace("/api/apollo/v1/", "");
    if (method === "GET") {
      if (path === "parties/suppliers") {
        return {
          status: 200,
          body: { data: [eastSupplier, secondSupplier], page: 1, has_more: false },
        };
      }
      if (path === "finance/payables-aging") {
        const supId = url.searchParams.get("supplier_id");
        const cur = url.searchParams.get("currency");
        const page = Number(url.searchParams.get("page") ?? "1");
        const filtered = agingRows.filter(
          (row) => (!supId || row.supplier.id === supId) && (!cur || row.currency === cur),
        );
        const start = (page - 1) * 25;
        return {
          status: 200,
          body: {
            data: filtered.slice(start, start + 25),
            page,
            has_more: start + 25 < filtered.length,
            totals: sumBuckets(filtered),
            as_of: asOf,
          },
        };
      }
      if (path === "finance/supplier-statement") {
        const supId = url.searchParams.get("supplier_id");
        const cur = (url.searchParams.get("currency") ?? "DOP") as "DOP" | "USD";
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const page = Number(url.searchParams.get("page") ?? "1");
        const foundSupplier = [eastSupplier, secondSupplier].find((item) => item.id === supId);
        if (!foundSupplier) {
          return { status: 404, body: { error: { code: "not_found", message: "No existe." } } };
        }
        const scenario =
          membership.scope.branch_id !== null && branchScopedStatement
            ? branchScopedStatement
            : (statements.get(`${foundSupplier.id}:${cur}`) ?? {
                summary: {
                  invoiced: "0.00",
                  voided: "0.00",
                  paid: "0.00",
                  balance: "0.00",
                  payable: "0.00",
                  unapplied: "0.00",
                },
                movements: [],
              });
        const movements = scenario.movements.filter(
          (item) => (!from || item.date >= from) && (!to || item.date <= to),
        );
        const start = (page - 1) * 25;
        return {
          status: 200,
          body: {
            data: movements.slice(start, start + 25),
            page,
            has_more: start + 25 < movements.length,
            supplier: foundSupplier,
            currency: cur,
            summary: scenario.summary,
          },
        };
      }
      if (path === "finance/supplier-invoices") {
        const supId = url.searchParams.get("supplier_id");
        const cur = url.searchParams.get("currency");
        const filtered = supplierInvoices.filter(
          (item) => (!supId || item.supplier.id === supId) && (!cur || item.currency === cur),
        );
        return { status: 200, body: { data: filtered, page: 1, has_more: false } };
      }
      if (path === `finance/supplier-invoices/${voidedInvoiceId}`) {
        return { status: 200, body: { data: voidedDetail } };
      }
      if (path === `finance/supplier-invoices/${openInvoice2.invoice_id}`) {
        return { status: 200, body: { data: invoiceDetail(openInvoice2) } };
      }
    }
    return baseHandle(method, url, body);
  };

  return base;
}
