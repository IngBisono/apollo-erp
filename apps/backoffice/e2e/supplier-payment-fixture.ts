import type {
  FinanceApprovalListItem,
  FinanceSupplierApplication,
  FinanceSupplierInvoiceBalance,
  FinanceSupplierInvoiceDetail,
  FinanceSupplierPaymentDetail,
} from "../src/api/finance-api";
import {
  createFinanceBackend,
  FINANCE_NOW,
  financeMembership,
  MANAGER_ID,
  octoberRequest,
  TODAY,
  usedRate,
} from "./finance-fixture";
import { supplier } from "./supplier-invoice-fixture";
import { treasuryRequest } from "./treasury-fixture";

export const paymentsPath = "/app/finanzas/proveedores/pagos";
export const PAYER_ID = 11;
export const treasurer = financeMembership();
export const reader = financeMembership({ capabilities: ["finance.view"] });
export const branchTreasurer = financeMembership({
  scope: { operator_id: "alcega-rd", branch_id: "puj-01", assigned_user_id: null },
});

const uuid = (prefix: string, n: number) =>
  `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const openInvoice1: FinanceSupplierInvoiceBalance = {
  invoice_id: uuid("71aaaaaa", 1),
  number: "TR-301",
  entry_number: "COM/2026/0031",
  invoice_date: "2026-12-20",
  branch_id: "puj-01",
  supplier,
  currency: "DOP",
  total_amount: "1500.00",
  paid_amount: "500.00",
  pending_amount: "200.00",
  balance: "1000.00",
  status: "open",
  registered_by_user_id: 7,
};

export const openInvoice2: FinanceSupplierInvoiceBalance = {
  invoice_id: uuid("71aaaaaa", 2),
  number: "TR-302",
  entry_number: "COM/2026/0032",
  invoice_date: "2026-12-21",
  branch_id: "bav-02",
  supplier,
  currency: "DOP",
  total_amount: "800.00",
  paid_amount: "0.00",
  pending_amount: "0.00",
  balance: "800.00",
  status: "open",
  registered_by_user_id: 7,
};

export const ownInvoice: FinanceSupplierInvoiceBalance = {
  invoice_id: uuid("71aaaaaa", 3),
  number: "TR-303",
  entry_number: "COM/2026/0033",
  invoice_date: "2026-12-22",
  branch_id: "puj-01",
  supplier,
  currency: "DOP",
  total_amount: "450.00",
  paid_amount: "0.00",
  pending_amount: "0.00",
  balance: "450.00",
  status: "open",
  registered_by_user_id: PAYER_ID,
};

export const usdInvoice: FinanceSupplierInvoiceBalance = {
  invoice_id: uuid("71aaaaaa", 4),
  number: "TR-USD-1",
  entry_number: "COM/2026/0034",
  invoice_date: "2026-12-24",
  branch_id: "puj-01",
  supplier,
  currency: "USD",
  total_amount: "100.00",
  paid_amount: "0.00",
  pending_amount: "0.00",
  balance: "100.00",
  status: "open",
  registered_by_user_id: 7,
};

export const invoiceDetail = (
  bal: FinanceSupplierInvoiceBalance,
): FinanceSupplierInvoiceDetail => ({
  id: bal.invoice_id,
  status: "registered",
  revision: 1,
  supplier: bal.supplier,
  number: bal.number,
  invoice_date: bal.invoice_date,
  branch_id: bal.branch_id,
  currency: bal.currency,
  rate: bal.currency === "USD" ? usedRate.rate : null,
  service_count: 1,
  committed_amount: bal.total_amount,
  base_amount: bal.total_amount,
  tax_amount: "0.00",
  total_amount: bal.total_amount,
  difference_amount: "0.00",
  needs_approval: false,
  approval_id: null,
  entry_id: uuid("44444444", 301),
  entry_number: bal.entry_number,
  registered_by_user_id: bal.registered_by_user_id,
  registered_at: FINANCE_NOW,
  approval: null,
  void: null,
  registered_by_name: bal.registered_by_user_id === PAYER_ID ? "Pablo Pagador" : "Teresa Sintética",
  obstacles: [],
  lines: [
    {
      service_id: uuid("11aaaaaa", 301),
      service_date: bal.invoice_date,
      branch_id: bal.branch_id ?? "puj-01",
      type: "transfer",
      description: "Aeropuerto a hotel",
      reservation_code: "RES-301",
      reservation_id: uuid("22aaaaaa", 301),
      cost_revision: 1,
      no_show: false,
      committed_amount: bal.total_amount,
      base_amount: bal.total_amount,
      tax_treatment: "exempt",
      tax_amount: "0.00",
      total_amount: bal.total_amount,
      changes: [],
    },
  ],
});

export const pendingPaymentId = uuid("72bbbbbb", 1);
export const pendingPaymentApprovalId = uuid("73cccccc", 1);
export const postedPaymentId = uuid("72bbbbbb", 2);
export const postedPaymentApprovalId = uuid("73cccccc", 2);
export const reversalApprovalId = uuid("73cccccc", 3);
export const invoiceVoidApprovalId = uuid("73cccccc", 4);

export const pendingPayment: FinanceSupplierPaymentDetail = {
  id: pendingPaymentId,
  status: "pending",
  revision: 1,
  supplier,
  branch_id: "puj-01",
  currency: "DOP",
  method: "transfer",
  payment_date: TODAY,
  amount: "600.00",
  reference: "TRF-901",
  approval_id: pendingPaymentApprovalId,
  entry_id: null,
  entry_number: null,
  rate: null,
  registered_by_user_id: PAYER_ID,
  registered_at: FINANCE_NOW,
  registered_by_name: "Pablo Pagador",
  approval: treasuryRequest({
    approval_id: pendingPaymentApprovalId,
    requested_by_user_id: PAYER_ID,
    requested_by_name: "Pablo Pagador",
    reason: "Contabilizar el pago registrado y su distribución.",
  }),
  reversal: null,
  allocations: [
    {
      invoice_id: openInvoice1.invoice_id,
      invoice_number: openInvoice1.number,
      invoice_date: openInvoice1.invoice_date,
      invoice_total_amount: openInvoice1.total_amount,
      amount: "200.00",
      settled_before: "500.00",
      entry_id: null,
      release_entry_id: null,
    },
  ],
};

export const postedPayment: FinanceSupplierPaymentDetail = {
  id: postedPaymentId,
  status: "posted",
  revision: 2,
  supplier,
  branch_id: "puj-01",
  currency: "USD",
  method: "transfer",
  payment_date: usedRate.rate_date,
  amount: "100.00",
  reference: "WIRE-500",
  approval_id: postedPaymentApprovalId,
  entry_id: uuid("44444444", 401),
  entry_number: "BCO/2026/0401",
  rate: usedRate.rate,
  registered_by_user_id: PAYER_ID,
  registered_at: "2026-12-24T15:00:00Z",
  registered_by_name: "Pablo Pagador",
  approval: treasuryRequest({
    status: "approved",
    approval_id: postedPaymentApprovalId,
    approval_revision: 2,
    requested_by_user_id: PAYER_ID,
    requested_by_name: "Pablo Pagador",
    decided_by_user_id: MANAGER_ID,
    decided_by_name: "Marta Sintética",
    decided_at: "2026-12-24T16:00:00Z",
    entry_id: uuid("44444444", 401),
    number: "BCO/2026/0401",
    entry_date: usedRate.rate_date,
    reason: "Contabilizar el pago registrado y su distribución.",
  }),
  reversal: null,
  allocations: [
    {
      invoice_id: usdInvoice.invoice_id,
      invoice_number: usdInvoice.number,
      invoice_date: usdInvoice.invoice_date,
      invoice_total_amount: usdInvoice.total_amount,
      amount: "40.00",
      settled_before: "0.00",
      entry_id: uuid("44444444", 402),
      release_entry_id: null,
    },
  ],
};

export function supplierPaymentBackend({
  membership = treasurer,
  userId = PAYER_ID,
  pendingCash = false,
  pendingCashError = false,
  payments: initialPayments = [pendingPayment, postedPayment],
  balances: initialBalances = [openInvoice1, ownInvoice, openInvoice2, usdInvoice],
  withVoidInvoice = false,
  withReversalPayment = false,
}: {
  membership?: ReturnType<typeof financeMembership>;
  userId?: number;
  pendingCash?: boolean;
  pendingCashError?: boolean;
  payments?: FinanceSupplierPaymentDetail[];
  balances?: FinanceSupplierInvoiceBalance[];
  withVoidInvoice?: boolean;
  withReversalPayment?: boolean;
} = {}) {
  const payments = structuredClone(initialPayments);
  const balances = structuredClone(initialBalances);
  const invoices = new Map<string, FinanceSupplierInvoiceDetail>(
    balances.map((b) => [b.invoice_id, invoiceDetail(b)]),
  );

  if (withVoidInvoice) {
    const inv = invoices.get(openInvoice1.invoice_id);
    if (inv) {
      invoices.set(openInvoice1.invoice_id, {
        ...inv,
        void: treasuryRequest({
          approval_id: invoiceVoidApprovalId,
          requested_by_user_id: PAYER_ID,
          requested_by_name: "Pablo Pagador",
          reason: "El proveedor emitió nota de reemplazo",
        }),
      });
    }
  }
  if (withReversalPayment) {
    const index = payments.findIndex((item) => item.id === postedPaymentId);
    if (index >= 0) {
      payments[index] = {
        ...payments[index],
        reversal: treasuryRequest({
          approval_id: reversalApprovalId,
          requested_by_user_id: PAYER_ID,
          requested_by_name: "Pablo Pagador",
          reason: "Referencia duplicada",
        }),
      };
    }
  }

  const approvals: FinanceApprovalListItem[] = [
    ...payments
      .filter((p) => p.status === "pending")
      .map((p) => ({
        ...octoberRequest,
        id: p.approval_id,
        kind: "supplier_payment",
        subject_id: p.id,
        subject_revision: p.revision,
        subject: `Pago a ${p.supplier.name} · ${p.currency} ${p.amount} · ${p.payment_date} · ${p.allocations.length} facturas`,
        reason: p.approval.reason,
        requested_by_user_id: p.registered_by_user_id,
        requested_by_name: p.registered_by_name,
      })),
    ...(withReversalPayment
      ? [
          {
            ...octoberRequest,
            id: reversalApprovalId,
            kind: "supplier_payment_reversal",
            subject_id: postedPaymentId,
            subject_revision: 2,
            subject: "Reversar pago BCO/2026/0401 · USD 100.00 · retirar 1 aplicaciones",
            reason: "Referencia duplicada",
            requested_by_user_id: PAYER_ID,
            requested_by_name: "Pablo Pagador",
          },
        ]
      : []),
    ...(withVoidInvoice
      ? [
          {
            ...octoberRequest,
            id: invoiceVoidApprovalId,
            kind: "supplier_invoice_void",
            subject_id: openInvoice1.invoice_id,
            subject_revision: 1,
            subject: "Anular: TR-301 · DOP 1500.00 · Traslados del Este",
            reason: "El proveedor emitió nota de reemplazo",
            requested_by_user_id: PAYER_ID,
            requested_by_name: "Pablo Pagador",
          },
        ]
      : []),
  ];

  const applicationsByApproval = new Map<string, FinanceSupplierApplication[]>([
    [
      reversalApprovalId,
      [
        {
          id: uuid("74dddddd", 1),
          payment_id: postedPaymentId,
          payment_date: postedPayment.payment_date,
          payment_amount: postedPayment.amount,
          invoice_id: usdInvoice.invoice_id,
          invoice_number: usdInvoice.number,
          invoice_date: usdInvoice.invoice_date,
          amount: "40.00",
          application_date: usedRate.rate_date,
          entry_id: uuid("44444444", 402),
        },
      ],
    ],
    [
      invoiceVoidApprovalId,
      [
        {
          id: uuid("74dddddd", 2),
          payment_id: postedPaymentId,
          payment_date: "2026-12-20",
          payment_amount: "500.00",
          invoice_id: openInvoice1.invoice_id,
          invoice_number: openInvoice1.number,
          invoice_date: openInvoice1.invoice_date,
          amount: "500.00",
          application_date: "2026-12-20",
          entry_id: uuid("44444444", 403),
        },
      ],
    ],
  ]);

  const backend = createFinanceBackend({ membership, userId, approvals });
  const baseHandle = backend.handle;
  const baseBeforeNextWrite = backend.beforeNextWrite;
  const interceptors: Parameters<typeof baseBeforeNextWrite>[0][] = [];
  const applied = new Map<string, { fingerprint: string; result: unknown }>();
  const observed: string[] = [];
  backend.beforeNextWrite = (interceptor) => {
    interceptors.push(interceptor);
  };

  backend.handle = (method, url, body) => {
    const path = url.pathname.replace("/api/apollo/v1/", "");
    observed.push(path + url.search);
    const reply = (data: unknown, page = 1, has_more = false) => ({
      status: 200,
      body: { data, page, has_more },
    });
    if (path === "parties/suppliers") return reply([supplier]);

    if (method === "GET") {
      if (path === "finance/supplier-payments/pending-cash") {
        if (pendingCashError) {
          return {
            status: 503,
            body: { error: { code: "service_unavailable", message: "Servicio no disponible." } },
          };
        }
        return { status: 200, body: { data: { pending: pendingCash } } };
      }
      if (path === "finance/supplier-invoice-balances") {
        const ownBranch = membership.scope.branch_id;
        let filtered = balances.filter((b) => (ownBranch ? b.branch_id === ownBranch : true));
        const invId = url.searchParams.get("invoice_id");
        const supId = url.searchParams.get("supplier_id");
        const cur = url.searchParams.get("currency");
        const status = url.searchParams.get("status");
        const to = url.searchParams.get("to");
        if (invId) filtered = filtered.filter((b) => b.invoice_id === invId);
        if (supId) filtered = filtered.filter((b) => b.supplier.id === supId);
        if (cur) filtered = filtered.filter((b) => b.currency === cur);
        if (status) filtered = filtered.filter((b) => b.status === status);
        if (to) filtered = filtered.filter((b) => b.invoice_date <= to);
        const page = Number(url.searchParams.get("page") ?? "1");
        if (page === 1 && !invId && filtered.length > 2) {
          return reply(filtered.slice(0, 2), 1, true);
        }
        if (page === 2 && !invId) {
          return reply(filtered.slice(2), 2, false);
        }
        return reply(filtered, page, false);
      }
      if (path === "finance/supplier-payments") {
        const ownBranch = membership.scope.branch_id;
        let filtered = payments.filter((p) => (ownBranch ? p.branch_id === ownBranch : true));
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const supId = url.searchParams.get("supplier_id");
        const br = url.searchParams.get("branch_id");
        const cur = url.searchParams.get("currency");
        const st = url.searchParams.get("status");
        if (from) filtered = filtered.filter((p) => p.payment_date >= from);
        if (to) filtered = filtered.filter((p) => p.payment_date <= to);
        if (supId) filtered = filtered.filter((p) => p.supplier.id === supId);
        if (br) filtered = filtered.filter((p) => p.branch_id === br);
        if (cur) filtered = filtered.filter((p) => p.currency === cur);
        if (st) filtered = filtered.filter((p) => p.status === st);
        return reply(filtered);
      }
      if (path.startsWith("finance/supplier-payments/")) {
        const id = path.split("/")[2];
        const found = payments.find((p) => p.id === id);
        return found
          ? { status: 200, body: { data: found } }
          : { status: 404, body: { error: { code: "not_found", message: "No existe." } } };
      }
      if (path.startsWith("finance/supplier-invoices/")) {
        const id = path.split("/")[2];
        const found = invoices.get(id);
        return found
          ? { status: 200, body: { data: found } }
          : { status: 404, body: { error: { code: "not_found", message: "No existe." } } };
      }
      const appMatch = /^finance\/approvals\/([^/]+)\/supplier-applications$/.exec(path);
      if (appMatch) {
        return {
          status: 200,
          body: { data: applicationsByApproval.get(appMatch[1]) ?? [] },
        };
      }
    }

    if (method === "POST") {
      if (path === "finance/supplier-payments") {
        const payload = body as Record<string, unknown>;
        const write = { method, path: "supplier-payments", body: payload };
        backend.writes.push(write);
        const outcome = interceptors.shift()?.(write);
        if (outcome && outcome !== "lose-reply") return outcome;
        const opId = String(payload.operation_id);
        const fingerprint = JSON.stringify([path, payload]);
        const previous = applied.get(opId);
        let result: { status: number; body: unknown };
        if (previous) {
          result =
            previous.fingerprint === fingerprint
              ? { status: 200, body: previous.result }
              : { status: 409, body: { error: { code: "conflict", message: "Conflicto." } } };
        } else {
          const created: FinanceSupplierPaymentDetail = {
            id: opId,
            status: "pending",
            revision: 1,
            supplier,
            branch_id: String(payload.branch_id),
            currency: payload.currency as "DOP" | "USD",
            method: payload.method as "cash" | "transfer",
            payment_date: String(payload.payment_date),
            amount: String(payload.amount),
            reference: (payload.reference as string | undefined) ?? null,
            approval_id: uuid("73cccccc", 99),
            entry_id: null,
            entry_number: null,
            rate: null,
            registered_by_user_id: userId,
            registered_at: FINANCE_NOW,
            registered_by_name: "Pablo Pagador",
            approval: treasuryRequest({
              approval_id: uuid("73cccccc", 99),
              requested_by_user_id: userId,
              requested_by_name: "Pablo Pagador",
            }),
            reversal: null,
            allocations: (
              (payload.allocations as { invoice_id: string; amount: string }[]) ?? []
            ).map((a) => {
              const inv =
                balances.find((b) => b.invoice_id === a.invoice_id) ?? invoices.get(a.invoice_id);
              return {
                invoice_id: a.invoice_id,
                invoice_number: inv?.number ?? null,
                invoice_date: inv?.invoice_date ?? String(payload.payment_date),
                invoice_total_amount: inv?.total_amount ?? a.amount,
                amount: a.amount,
                settled_before: "0.00",
                entry_id: null,
                release_entry_id: null,
              };
            }),
          };
          payments.unshift(created);
          result = { status: 200, body: { data: created } };
          applied.set(opId, { fingerprint, result: result.body });
        }
        return outcome === "lose-reply"
          ? {
              status: 503,
              body: { error: { code: "service_unavailable", message: "No disponible." } },
            }
          : result;
      }
      const revMatch = /^finance\/supplier-payments\/([^/]+)\/reversal$/.exec(path);
      if (revMatch) {
        const payload = body as Record<string, unknown>;
        const write = {
          method,
          path: `supplier-payments/${revMatch[1]}/reversal`,
          body: payload,
        };
        backend.writes.push(write);
        const outcome = interceptors.shift()?.(write);
        if (outcome && outcome !== "lose-reply") return outcome;
        const targetIndex = payments.findIndex((p) => p.id === revMatch[1]);
        const target = targetIndex >= 0 ? payments[targetIndex] : undefined;
        if (!target || target.revision !== payload.expected_revision) {
          return { status: 409, body: { error: { code: "conflict", message: "Conflicto." } } };
        }
        const req = treasuryRequest({
          approval_id: String(payload.operation_id),
          reason: String(payload.reason),
          requested_by_user_id: userId,
        });
        payments[targetIndex] = { ...target, reversal: req };
        return outcome === "lose-reply"
          ? {
              status: 503,
              body: { error: { code: "service_unavailable", message: "No disponible." } },
            }
          : {
              status: 200,
              body: {
                data: {
                  id: req.approval_id,
                  kind: "supplier_payment_reversal",
                  subject_id: target.id,
                  subject_revision: target.revision,
                  subject: "Reversar pago",
                  reason: req.reason,
                  status: "pending",
                  requested_by_user_id: userId,
                  requested_at: FINANCE_NOW,
                  decided_by_user_id: null,
                  decided_at: null,
                  revision: 1,
                },
              },
            };
      }
      while (interceptors.length > 0) {
        const next = interceptors.shift();
        if (next) baseBeforeNextWrite(next);
      }
    }

    return baseHandle(method, url, body);
  };

  return Object.assign(backend, { observed, payments, balances });
}
