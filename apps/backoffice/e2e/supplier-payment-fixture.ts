import type {
  FinanceApprovalListItem,
  FinanceSupplierAdvanceItem,
  FinanceSupplierApplication,
  FinanceSupplierInvoiceBalance,
  FinanceSupplierInvoiceDetail,
  FinanceSupplierPaymentDetail,
  FinanceSupplierStatementMovement,
} from "../src/api/finance-api";
import {
  compareAmounts,
  subtractAmount,
  sumAmounts,
} from "../src/features/finance/finance-helpers";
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
  applications: initialApplications,
  periods,
  withVoidInvoice = false,
  withReversalPayment = false,
}: {
  membership?: ReturnType<typeof financeMembership>;
  userId?: number;
  pendingCash?: boolean;
  pendingCashError?: boolean;
  payments?: FinanceSupplierPaymentDetail[];
  balances?: FinanceSupplierInvoiceBalance[];
  applications?: FinanceSupplierAdvanceItem[];
  periods?: Parameters<typeof createFinanceBackend>[0] extends infer T
    ? T extends { periods?: infer P }
      ? P
      : never
    : never;
  withVoidInvoice?: boolean;
  withReversalPayment?: boolean;
} = {}) {
  const payments = structuredClone(initialPayments);
  const balances = structuredClone(initialBalances);
  const invoices = new Map<string, FinanceSupplierInvoiceDetail>(
    balances.map((b) => [b.invoice_id, invoiceDetail(b)]),
  );
  const supplierApplications: FinanceSupplierAdvanceItem[] = initialApplications
    ? structuredClone(initialApplications)
    : payments
        .filter((p) => p.status === "posted" || p.status === "reversed")
        .flatMap((p) =>
          p.allocations
            .filter((line) => line.entry_id !== null)
            .map((line, index) => {
              const inv = balances.find((b) => b.invoice_id === line.invoice_id);
              const released = p.status === "reversed" || line.release_entry_id !== null;
              return {
                id: uuid("74dddddd", index + 1),
                invoice_id: line.invoice_id,
                invoice_number: line.invoice_number,
                invoice_date: line.invoice_date,
                payment_id: p.id,
                payment_number: p.entry_number ?? "BCO/2026/0401",
                payment_date: p.payment_date,
                amount: line.amount,
                application_date: p.payment_date,
                entry_id: line.entry_id ?? uuid("44444444", 402),
                entry_number: "DIA/2026/0402",
                status: released ? "released" : "applied",
                revision: released ? 2 : 1,
                origin: "allocation",
                currency: p.currency,
                applied_by_user_id: p.approval.decided_by_user_id ?? MANAGER_ID,
                applied_by_name: p.approval.decided_by_name ?? "Marta Sintética",
                applied_at: p.approval.decided_at ?? p.registered_at,
                release_kind:
                  p.status === "reversed"
                    ? "supplier_payment_reversal"
                    : withReversalPayment && p.id === postedPaymentId
                      ? "supplier_payment_reversal"
                      : null,
                release:
                  p.status === "reversed"
                    ? treasuryRequest({
                        status: "approved",
                        approval_id: reversalApprovalId,
                        approval_revision: 2,
                        entry_id: line.release_entry_id ?? uuid("44444444", 409),
                        number: "DIA/2026/0409",
                        entry_date: TODAY,
                        reason: "Reverso del pago",
                      })
                    : withReversalPayment && p.id === postedPaymentId
                      ? treasuryRequest({
                          approval_id: reversalApprovalId,
                          requested_by_user_id: PAYER_ID,
                          requested_by_name: "Pablo Pagador",
                          reason: "Referencia duplicada",
                        })
                      : null,
                invoice_balance: inv?.balance ?? "0.00",
                unapplied_amount: "0.00",
              } satisfies FinanceSupplierAdvanceItem;
            }),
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

  const backend = createFinanceBackend({ membership, userId, approvals, periods });
  const baseHandle = backend.handle;
  const baseBeforeNextWrite = backend.beforeNextWrite;
  const interceptors: Parameters<typeof baseBeforeNextWrite>[0][] = [];
  const applied = new Map<string, { fingerprint: string; result: unknown }>();
  const observed: string[] = [];
  const activePaymentAmount = (paymentId: string) =>
    sumAmounts(
      supplierApplications
        .filter((a) => a.payment_id === paymentId && a.status === "applied")
        .map((a) => a.amount),
    );
  const paymentRemaining = (payment: FinanceSupplierPaymentDetail) => {
    if (payment.status !== "posted") return "0.00";
    return subtractAmount(payment.amount, activePaymentAmount(payment.id));
  };
  const visibleApplication = (item: FinanceSupplierAdvanceItem) => {
    const branch = membership.scope.branch_id;
    if (!branch) return true;
    const pay = payments.find((p) => p.id === item.payment_id);
    const inv = balances.find((b) => b.invoice_id === item.invoice_id);
    return pay?.branch_id === branch && inv?.branch_id === branch;
  };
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
      if (path === "finance/supplier-applications") {
        const paymentId = url.searchParams.get("payment_id");
        const invoiceId = url.searchParams.get("invoice_id");
        const page = Number(url.searchParams.get("page") ?? "1");
        let remainingAmount = "0.00";
        if (paymentId) {
          const pay = payments.find((p) => p.id === paymentId);
          if (!pay) {
            return { status: 404, body: { error: { code: "not_found", message: "No existe." } } };
          }
          remainingAmount = paymentRemaining(pay);
        } else if (invoiceId) {
          const inv = invoices.get(invoiceId);
          const bal = balances.find((b) => b.invoice_id === invoiceId);
          if (!inv) {
            return { status: 404, body: { error: { code: "not_found", message: "No existe." } } };
          }
          remainingAmount = inv.status === "registered" ? (bal?.balance ?? "0.00") : "0.00";
        }
        const filtered = supplierApplications
          .filter(visibleApplication)
          .filter((a) => (paymentId ? a.payment_id === paymentId : a.invoice_id === invoiceId))
          .map((a) => {
            const pay = payments.find((p) => p.id === a.payment_id);
            const bal = balances.find((b) => b.invoice_id === a.invoice_id);
            return {
              ...a,
              unapplied_amount: pay ? paymentRemaining(pay) : a.unapplied_amount,
              invoice_balance: bal ? bal.balance : a.invoice_balance,
            };
          });
        const start = (page - 1) * 25;
        return {
          status: 200,
          body: {
            data: filtered.slice(start, start + 25),
            page,
            has_more: start + 25 < filtered.length,
            remaining_amount: remainingAmount,
          },
        };
      }
      if (path === "finance/supplier-statement") {
        const supId = url.searchParams.get("supplier_id");
        const cur = (url.searchParams.get("currency") ?? "DOP") as "DOP" | "USD";
        const ownBranch = membership.scope.branch_id;
        const matchingInvoices = balances.filter(
          (b) =>
            b.supplier.id === supId &&
            b.currency === cur &&
            (!ownBranch || b.branch_id === ownBranch),
        );
        const matchingPayments = payments.filter(
          (p) =>
            p.supplier.id === supId &&
            p.currency === cur &&
            p.status === "posted" &&
            (!ownBranch || p.branch_id === ownBranch),
        );
        const invoiced = sumAmounts(matchingInvoices.map((b) => b.total_amount));
        const paid = sumAmounts(matchingPayments.map((p) => p.amount));
        const payable = sumAmounts(matchingInvoices.map((b) => b.balance));
        const unapplied = sumAmounts(matchingPayments.map(paymentRemaining));
        const balance = subtractAmount(invoiced, paid);
        const movements: FinanceSupplierStatementMovement[] = [
          ...matchingPayments.map((p) => ({
            type: "payment" as const,
            id: p.id,
            number: p.entry_number ?? "BCO/2026/0401",
            document: p.reference,
            date: p.payment_date,
            amount: `-${p.amount}`,
            balance,
          })),
          ...matchingInvoices.map((b) => ({
            type: "invoice" as const,
            id: b.invoice_id,
            number: b.entry_number,
            document: b.number,
            date: b.invoice_date,
            amount: b.total_amount,
            balance,
          })),
        ];
        return {
          status: 200,
          body: {
            data: movements,
            page: 1,
            has_more: false,
            supplier,
            currency: cur,
            summary: { invoiced, voided: "0.00", paid, balance, payable, unapplied },
          },
        };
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
      const applyMatch = /^finance\/supplier-payments\/([^/]+)\/applications$/.exec(path);
      if (applyMatch) {
        const payload = body as Record<string, unknown>;
        const write = {
          method,
          path: `supplier-payments/${applyMatch[1]}/applications`,
          body: payload,
        };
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
          const pay = payments.find((p) => p.id === applyMatch[1]);
          const invIdx = balances.findIndex((b) => b.invoice_id === payload.invoice_id);
          const inv = invIdx >= 0 ? balances[invIdx] : undefined;
          const amount = String(payload.amount);
          const postingDay =
            [TODAY, pay?.payment_date ?? "", inv?.invoice_date ?? ""].sort().at(-1) ?? TODAY;
          const monthOpen = backend.state.periods.some(
            (p) => postingDay.startsWith(p.month) && p.status === "open",
          );
          if (!pay || !inv || pay.status !== "posted" || pay.reversal?.status === "pending") {
            result = { status: 409, body: { error: { code: "conflict", message: "Conflicto." } } };
          } else if (inv.registered_by_user_id === userId) {
            result = {
              status: 409,
              body: {
                error: {
                  code: "supplier_invoice_registered_by_payer",
                  message: "No puedes aplicar a una factura registrada por ti.",
                },
              },
            };
          } else if (!monthOpen) {
            result = {
              status: 409,
              body: { error: { code: "period_not_open", message: "Mes cerrado." } },
            };
          } else if (
            compareAmounts(amount, paymentRemaining(pay)) > 0 ||
            compareAmounts(amount, inv.balance) > 0
          ) {
            result = { status: 409, body: { error: { code: "conflict", message: "Conflicto." } } };
          } else {
            const newBalance = subtractAmount(inv.balance, amount);
            balances[invIdx] = {
              ...inv,
              paid_amount: sumAmounts([inv.paid_amount, amount]),
              balance: newBalance,
              status: newBalance === "0.00" ? "settled" : "open",
            };
            const nextEntryNo = `DIA/2026/${String(supplierApplications.length + 501).padStart(4, "0")}`;
            const created: FinanceSupplierAdvanceItem = {
              id: opId,
              invoice_id: inv.invoice_id,
              invoice_number: inv.number,
              invoice_date: inv.invoice_date,
              payment_id: pay.id,
              payment_number: pay.entry_number ?? "BCO/2026/0401",
              payment_date: pay.payment_date,
              amount,
              application_date: postingDay,
              entry_id: uuid("44444444", 500 + supplierApplications.length),
              entry_number: nextEntryNo,
              status: "applied",
              revision: 1,
              origin: "advance",
              currency: pay.currency,
              applied_by_user_id: userId,
              applied_by_name: "Pablo Pagador",
              applied_at: FINANCE_NOW,
              release_kind: null,
              release: null,
              invoice_balance: newBalance,
              unapplied_amount: subtractAmount(paymentRemaining(pay), amount),
            };
            supplierApplications.unshift(created);
            const { applied_by_name: _unused, ...responseItem } = created;
            result = { status: 200, body: { data: { ...responseItem, release: null } } };
            applied.set(opId, { fingerprint, result: result.body });
          }
        }
        return outcome === "lose-reply"
          ? {
              status: 503,
              body: { error: { code: "service_unavailable", message: "No disponible." } },
            }
          : result;
      }
      const appReleaseMatch = /^finance\/supplier-applications\/([^/]+)\/release$/.exec(path);
      if (appReleaseMatch) {
        const payload = body as Record<string, unknown>;
        const write = {
          method,
          path: `supplier-applications/${appReleaseMatch[1]}/release`,
          body: payload,
        };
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
          const idx = supplierApplications.findIndex((a) => a.id === appReleaseMatch[1]);
          const target = idx >= 0 ? supplierApplications[idx] : undefined;
          const pay = target ? payments.find((p) => p.id === target.payment_id) : undefined;
          const inv = target ? invoices.get(target.invoice_id) : undefined;
          if (
            target?.status !== "applied" ||
            target.revision !== payload.expected_revision ||
            target.release?.status === "pending" ||
            pay?.reversal?.status === "pending" ||
            inv?.void?.status === "pending"
          ) {
            result = { status: 409, body: { error: { code: "conflict", message: "Conflicto." } } };
          } else {
            const req = treasuryRequest({
              approval_id: opId,
              reason: String(payload.reason),
              requested_by_user_id: userId,
              requested_by_name: "Pablo Pagador",
            });
            supplierApplications[idx] = {
              ...target,
              release_kind: "supplier_application_release",
              release: req,
            };
            const approvalItem: FinanceApprovalListItem = {
              ...octoberRequest,
              id: opId,
              kind: "supplier_application_release",
              subject_id: target.id,
              subject_revision: target.revision,
              subject: `Retirar ${target.currency} ${target.amount} del pago ${target.payment_number} · ${target.invoice_number ?? "Sin documento"} · ${supplier.name}`,
              reason: req.reason,
              status: "pending",
              requested_by_user_id: userId,
              requested_by_name: "Pablo Pagador",
              requested_at: FINANCE_NOW,
              decided_by_user_id: null,
              decided_by_name: null,
              decided_at: null,
              revision: 1,
            };
            backend.state.approvals.unshift(approvalItem);
            applicationsByApproval.set(opId, [
              {
                id: target.id,
                invoice_id: target.invoice_id,
                invoice_number: target.invoice_number,
                invoice_date: target.invoice_date,
                payment_id: target.payment_id,
                payment_date: target.payment_date,
                payment_amount: pay?.amount ?? target.amount,
                amount: target.amount,
                application_date: target.application_date,
                entry_id: target.entry_id,
              },
            ]);
            result = { status: 200, body: { data: approvalItem } };
            applied.set(opId, { fingerprint, result: result.body });
          }
        }
        return outcome === "lose-reply"
          ? {
              status: 503,
              body: { error: { code: "service_unavailable", message: "No disponible." } },
            }
          : result;
      }
      const approvalDecisionMatch = /^finance\/approvals\/([^/]+)\/decision$/.exec(path);
      if (approvalDecisionMatch) {
        const approvalIndex = backend.state.approvals.findIndex(
          (a) => a.id === approvalDecisionMatch[1],
        );
        const approval = approvalIndex >= 0 ? backend.state.approvals[approvalIndex] : undefined;
        if (approval?.kind === "supplier_application_release") {
          const payload = body as Record<string, unknown>;
          const write = {
            method,
            path: `approvals/${approvalDecisionMatch[1]}/decision`,
            body: payload,
          };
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
          } else if (approval.requested_by_user_id === userId) {
            result = {
              status: 403,
              body: {
                error: { code: "access_denied", message: "No puedes decidir tu propia solicitud." },
              },
            };
          } else {
            const appIdx = supplierApplications.findIndex((a) => a.id === approval.subject_id);
            const target = appIdx >= 0 ? supplierApplications[appIdx] : undefined;
            const approving = payload.decision === "approved";
            const monthOpen = backend.state.periods.some(
              (p) => TODAY.startsWith(p.month) && p.status === "open",
            );
            if (
              !target ||
              approval.status !== "pending" ||
              approval.revision !== payload.expected_revision ||
              (approving && (target.status !== "applied" || !monthOpen))
            ) {
              result = {
                status: 409,
                body: { error: { code: "conflict", message: "Conflicto." } },
              };
            } else {
              const afterApproval: FinanceApprovalListItem = {
                ...approval,
                status: approving ? "approved" : "rejected",
                decided_by_user_id: userId,
                decided_by_name: "Marta Sintética",
                decided_at: FINANCE_NOW,
                revision: approval.revision + 1,
              };
              backend.state.approvals[approvalIndex] = afterApproval;
              if (approving) {
                const entryId = uuid("44444444", 590 + supplierApplications.length);
                const entryNo = `DIA/2026/${String(590 + supplierApplications.length).padStart(4, "0")}`;
                supplierApplications[appIdx] = {
                  ...target,
                  status: "released",
                  revision: 2,
                  release: {
                    ...(target.release ??
                      treasuryRequest({ approval_id: approval.id, reason: approval.reason })),
                    status: "approved",
                    approval_revision: afterApproval.revision,
                    decided_by_user_id: userId,
                    decided_by_name: "Marta Sintética",
                    decided_at: FINANCE_NOW,
                    entry_id: entryId,
                    number: entryNo,
                    entry_date: TODAY,
                  },
                };
                const balIdx = balances.findIndex((b) => b.invoice_id === target.invoice_id);
                if (balIdx >= 0) {
                  const invBal = balances[balIdx];
                  balances[balIdx] = {
                    ...invBal,
                    paid_amount: subtractAmount(invBal.paid_amount, target.amount),
                    balance: sumAmounts([invBal.balance, target.amount]),
                    status: "open",
                  };
                }
              } else if (target.release) {
                supplierApplications[appIdx] = {
                  ...target,
                  release: {
                    ...target.release,
                    status: "rejected",
                    approval_revision: afterApproval.revision,
                    decided_by_user_id: userId,
                    decided_by_name: "Marta Sintética",
                    decided_at: FINANCE_NOW,
                  },
                };
              }
              result = { status: 200, body: { data: afterApproval } };
              applied.set(opId, { fingerprint, result: result.body });
            }
          }
          return outcome === "lose-reply"
            ? {
                status: 503,
                body: { error: { code: "service_unavailable", message: "No disponible." } },
              }
            : result;
        }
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

  return Object.assign(backend, { observed, payments, balances, supplierApplications });
}
