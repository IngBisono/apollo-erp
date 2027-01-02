import type {
  FinanceApplication,
  FinanceApprovalListItem,
  FinanceBalanceSheet,
  FinanceBillableService,
  FinanceCashClosing,
  FinanceCashFlow,
  FinanceCashFlowBox,
  FinanceCashFlowReason,
  FinanceCreditNoteDetail,
  FinanceDeposit,
  FinanceEntry,
  FinanceExchangeRate,
  FinanceExchangeRateChange,
  FinanceExcludedService,
  FinanceExpense,
  FinanceIncomeStatement,
  FinanceInvoiceBalance,
  FinanceInvoiceDetail,
  FinanceInvoiceException,
  FinanceInvoiceLine,
  FinanceInvoicePreview,
  FinancePaymentTermAgency,
  FinancePaymentTerms,
  FinancePaymentTermsChange,
  FinancePeriod,
  FinancePeriodChange,
  FinanceReceipt,
  FinanceReportAccount,
  FinanceStatementMovement,
  FinanceTrialBalance,
  FinanceTrialBalanceRow,
} from "../src/api/finance-api";
import type { Membership } from "../src/api/identity-response";
import type { Sheet } from "./reconciliation-fixture";
import {
  type BoxMovement,
  boxMovements,
  closing,
  createTreasury,
  deposit,
} from "./treasury-fixture";

/** Synthetic finance server shared by the unit and browser suites. No real data. */
export const FINANCE_NOW = "2026-12-25T14:00:00Z";
export const TODAY = "2026-12-25";
export const TREASURER_ID = 7;
export const MANAGER_ID = 9;

const uuid = (prefix: string, index: number) =>
  `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;

export function financeMembership(patch: Partial<Membership> = {}): Membership {
  return {
    id: "72345678-1234-4234-8234-123456789abc",
    profile: "finance",
    label: "Finanzas",
    package_version: 1,
    revision: 3,
    additional_package: null,
    capabilities: [
      "finance.view",
      "finance.invoice",
      "finance.receivable",
      "finance.treasury",
      "finance.refund",
    ],
    scope: { operator_id: "alcega-rd", branch_id: null, assigned_user_id: null },
    ...patch,
  };
}

export const exchangeRate = (patch: Partial<FinanceExchangeRate> = {}): FinanceExchangeRate => ({
  id: uuid("11111111", 1),
  rate_date: TODAY,
  currency: "USD",
  rate: "61.12345678",
  status: "proposed",
  revision: 1,
  ...patch,
});

export const usedRate = exchangeRate({
  id: uuid("11111111", 2),
  rate_date: "2026-12-24",
  rate: "60.95000000",
  status: "approved",
  revision: 2,
});
export const unusedRate = exchangeRate({
  id: uuid("11111111", 3),
  rate_date: "2026-12-23",
  rate: "60.90000001",
  status: "approved",
  revision: 2,
});

export const december: FinancePeriod = {
  id: uuid("22222222", 1),
  month: "2026-12",
  status: "open",
  revision: 1,
};
export const november: FinancePeriod = {
  id: uuid("22222222", 2),
  month: "2026-11",
  status: "closed",
  revision: 2,
};
export const october: FinancePeriod = {
  id: uuid("22222222", 3),
  month: "2026-10",
  status: "closed",
  revision: 2,
};

export const octoberRequest: FinanceApprovalListItem = {
  id: uuid("33333333", 1),
  kind: "period_reopening",
  subject_id: october.id,
  subject_revision: october.revision,
  subject: october.month,
  reason: "Falta registrar la factura del proveedor de lanchas",
  status: "pending",
  requested_by_user_id: TREASURER_ID,
  requested_by_name: "Teresa Sintética",
  requested_at: "2026-12-24T19:30:00+00:00",
  decided_by_user_id: null,
  decided_by_name: null,
  decided_at: null,
  revision: 1,
};

export const dollarEntry: FinanceEntry = {
  id: uuid("44444444", 1),
  number: "VEN/2026/0001",
  journal: "sales",
  branch_id: null,
  entry_date: usedRate.rate_date,
  currency: "USD",
  rate_id: usedRate.id,
  rate: usedRate.rate,
  description: "Traslado aeropuerto, agencia sintética",
  lines: [
    {
      account: { role: "receivable", code: "1201", name: "Cuentas por cobrar" },
      label: "Traslado aeropuerto",
      debit: "1219000.00",
      credit: "0.00",
      amount: "20000.00",
    },
    {
      account: { role: "income", code: "4101", name: "Ingresos por servicios" },
      label: "Traslado aeropuerto",
      debit: "0.00",
      credit: "1219000.00",
      amount: "-20000.00",
    },
  ],
};

export const pesoEntry: FinanceEntry = {
  id: uuid("44444444", 2),
  number: "CJD/2026/0007",
  journal: "cash_dop",
  branch_id: "puj-01",
  entry_date: "2026-12-22",
  currency: "DOP",
  rate_id: null,
  rate: null,
  description: "Cobro en caja",
  lines: [
    {
      account: { role: null, code: null, name: "Cuenta sin código" },
      label: "Cobro",
      debit: "850.10",
      credit: "0.00",
      amount: "850.10",
    },
    {
      account: { role: "receivable", code: "1201", name: "Cuentas por cobrar" },
      label: "Cobro",
      debit: "0.00",
      credit: "850.10",
      amount: "-850.10",
    },
  ],
};

export const FORTNIGHT = "2026-12-01";
export const SOL = { agency_id: uuid("55555555", 1), agency_name: "Agencia Sol Sintética" };
export const MAR = { agency_id: uuid("55555555", 2), agency_name: "Agencia Mar Sintética" };

/** A transfer of the first agency, in dollars and ready to invoice. */
export const billable = (
  index: number,
  patch: Partial<FinanceBillableService> = {},
): FinanceBillableService => ({
  service_id: uuid("66666666", index),
  type: "transfer",
  reservation_id: uuid("77777777", index),
  reservation_code: `R-${String(index).padStart(4, "0")}`,
  branch_id: "puj-01",
  ...SOL,
  agency_reference: `SOL-${index}`,
  holder_name: "Titular Sintético",
  service_date: `2026-12-${String(1 + (index % 15)).padStart(2, "0")}`,
  description: "Traslado: Aeropuerto → Hotel Sintético",
  charge_unit: "service",
  quantity: 1,
  currency: "USD",
  amount: "100.10",
  no_show: false,
  reason: null,
  ...patch,
});

/** A little of everything that a fortnight can hold. */
export const fortnightServices: FinanceBillableService[] = [
  billable(1),
  billable(2, { charge_unit: "person", quantity: 3, amount: "75.30" }),
  billable(3, { no_show: true, amount: "50.00" }),
  billable(4, {
    charge_unit: null,
    quantity: null,
    currency: null,
    amount: null,
    reason: "price_pending",
  }),
  billable(5, { currency: "DOP", amount: "3500.00" }),
  billable(6, { ...MAR, agency_reference: null, branch_id: "bav-02", reason: "cancelled" }),
  billable(7, {
    agency_id: null,
    agency_name: null,
    agency_reference: null,
    type: "excursion",
    holder_name: "Clara Directa Sintética",
    description: "Excursión: Isla Sintética (Mañana)",
    charge_unit: "person",
    quantity: 2,
    currency: "DOP",
    amount: "9000.00",
  }),
];

const invoiceBase = {
  status: "issued" as const,
  entry_id: dollarEntry.id,
  branch_id: "puj-01",
  tax_amount: "0.00",
  notice: "Documento interno sin valor fiscal.",
  issued_by_user_id: TREASURER_ID,
  issued_by_name: "Teresa Sintética",
  issued_at: "2026-12-24T19:30:00+00:00",
};
const invoicedLine = (index: number, amount: string): FinanceInvoiceLine => ({
  service_id: uuid("99999999", index),
  type: "transfer",
  reservation_id: uuid("77777777", 100 + index),
  reservation_code: `R-${100 + index}`,
  branch_id: "puj-01",
  agency_reference: `SOL-${100 + index}`,
  holder_name: "Titular Sintético",
  service_date: "2026-11-20",
  description: "Traslado: Aeropuerto → Hotel Sintético",
  charge_unit: "person",
  quantity: 2,
  base_amount: amount,
  tax_treatment: "exempt",
  tax_amount: "0.00",
  total_amount: amount,
});

export const agencyInvoice: FinanceInvoiceDetail = {
  ...invoiceBase,
  id: uuid("88888888", 1),
  number: "VEN/2026/0001",
  customer: {
    type: "agency",
    agency_id: SOL.agency_id,
    reservation_id: null,
    name: SOL.agency_name,
  },
  currency: "USD",
  rate: usedRate.rate,
  invoice_date: "2026-12-24",
  due_date: "2026-12-24",
  fortnight_start: "2026-11-16",
  base_amount: "20000.00",
  total_amount: "20000.00",
  lines: [invoicedLine(1, "12000.00"), invoicedLine(2, "8000.00")],
};
export const directInvoice: FinanceInvoiceDetail = {
  ...invoiceBase,
  id: uuid("88888888", 2),
  number: "VEN/2026/0000",
  customer: {
    type: "holder",
    agency_id: null,
    reservation_id: uuid("77777777", 103),
    name: "Clara Directa Sintética",
  },
  currency: "DOP",
  rate: null,
  invoice_date: "2026-12-20",
  due_date: "2026-12-20",
  fortnight_start: null,
  base_amount: "9000.00",
  total_amount: "9000.00",
  lines: [{ ...invoicedLine(3, "9000.00"), agency_reference: null }],
};

export const BRANCHES = ["bav-02", "puj-01"];
/** Another person's receipt of the first agency, with nothing applied. */
export const dollarReceipt: FinanceReceipt = {
  id: uuid("dddddddd", 1),
  number: "BCU/2026/0001",
  status: "registered",
  revision: 1,
  entry_id: uuid("44444444", 11),
  branch_id: "puj-01",
  customer: agencyInvoice.customer,
  method: "transfer",
  currency: "USD",
  rate: usedRate.rate,
  amount: "15000.00",
  unapplied_amount: "15000.00",
  receipt_date: "2026-12-24",
  reference: "TRF-2026-551",
  registered_by_user_id: MANAGER_ID,
  registered_by_name: "Marta Sintética",
  registered_at: "2026-12-24T20:00:00+00:00",
  reversal: null,
};
/** Cash of a direct sale in the other branch. */
export const pesoReceipt: FinanceReceipt = {
  ...dollarReceipt,
  id: uuid("dddddddd", 2),
  number: "CJD/2026/0008",
  entry_id: uuid("44444444", 12),
  branch_id: "bav-02",
  customer: directInvoice.customer,
  method: "cash",
  currency: "DOP",
  rate: null,
  amount: "9000.00",
  unapplied_amount: "9000.00",
  receipt_date: "2026-12-20",
  reference: null,
};
/** A part of the receipt that already pays the invoice of the same agency. */
export const applicationOf = (
  receipt: FinanceReceipt,
  invoice: FinanceInvoiceDetail,
  amount: string,
  patch: Partial<FinanceApplication> = {},
): FinanceApplication => ({
  id: uuid("eeeeeeee", 1),
  status: "applied",
  revision: 1,
  receipt_id: receipt.id,
  receipt_number: receipt.number,
  invoice_id: invoice.id,
  invoice_number: invoice.number,
  customer_name: invoice.customer.name,
  currency: invoice.currency,
  amount,
  applied_amount: amount,
  entry_id: uuid("44444444", 21),
  number: "DIA/2026/0001",
  application_date: "2026-12-24",
  applied_by_user_id: TREASURER_ID,
  applied_by_name: "Teresa Sintética",
  applied_at: "2026-12-24T21:00:00+00:00",
  pending_release_approval_id: null,
  releases: [],
  ...patch,
});
/** What was taken back from an application, and why. */
export const releaseOf = (
  cause: FinanceApplication["releases"][number]["cause"],
  amount: string,
  approval_id = uuid("bbbbbbbb", 91),
): FinanceApplication["releases"][number] => ({
  id: uuid("ffffffff", 1),
  cause,
  approval_id,
  entry_id: uuid("44444444", 31),
  number: "DIA/2026/0002",
  amount,
  release_date: TODAY,
});

/** The direct sale of `directInvoice`, found by its code. */
export const directSale = {
  reservation_id: uuid("77777777", 103),
  reservation_code: "R-000103",
  holder_name: "Clara Directa Sintética",
  branch_id: "puj-01",
};

const cents = (amount: string) => Number(amount.replace(".", ""));
const sumOf = (amounts: readonly string[]) =>
  (amounts.reduce((sum, amount) => sum + cents(amount), 0) / 100).toFixed(2);

/** A request over some lines of an invoice, still to be decided. */
export function creditRequest(
  invoice: FinanceInvoiceDetail,
  serviceIds: readonly string[],
  patch: Partial<FinanceCreditNoteDetail> = {},
): FinanceCreditNoteDetail {
  const lines = invoice.lines.filter((line) => serviceIds.includes(line.service_id));
  const total = sumOf(lines.map((line) => line.total_amount));
  return {
    id: uuid("aaaaaaaa", 1),
    status: "pending",
    number: null,
    entry_id: null,
    note_date: null,
    invoice_id: invoice.id,
    invoice_number: invoice.number,
    invoice_date: invoice.invoice_date,
    voids_invoice: lines.length === invoice.lines.length,
    branch_id: invoice.branch_id,
    customer: invoice.customer,
    currency: invoice.currency,
    rate: invoice.rate,
    base_amount: total,
    tax_amount: "0.00",
    total_amount: total,
    reason: "Se facturó un servicio que no se prestó",
    notice: invoice.notice,
    approval_id: uuid("bbbbbbbb", 1),
    approval_revision: 1,
    requested_by_user_id: TREASURER_ID,
    requested_by_name: "Teresa Sintética",
    requested_at: "2026-12-25T13:30:00+00:00",
    decided_by_user_id: null,
    decided_by_name: null,
    decided_at: null,
    obstacles: [],
    lines,
    ...patch,
  };
}

/** The approval that goes with a request, with the text that the server gives for it. */
const approvalOf = (note: FinanceCreditNoteDetail): FinanceApprovalListItem => ({
  id: note.approval_id,
  kind: "credit_note",
  subject_id: note.id,
  subject_revision: 1,
  subject: `${note.voids_invoice ? "Anular la factura" : "Nota de crédito de la factura"} ${note.invoice_number} · ${note.currency} ${note.total_amount} · ${note.customer.name}`,
  reason: note.reason,
  status: note.status === "issued" ? "approved" : note.status,
  requested_by_user_id: note.requested_by_user_id,
  requested_by_name: note.requested_by_name,
  requested_at: note.requested_at,
  decided_by_user_id: note.decided_by_user_id,
  decided_by_name: note.decided_by_name,
  decided_at: note.decided_at,
  revision: note.approval_revision,
});

/** The approval that goes with a reversal, with the text that the server gives for it. */
const reversalOf = (receipt: FinanceReceipt): FinanceApprovalListItem => {
  const { reversal } = receipt;
  if (!reversal) throw new Error("The receipt has no reversal.");
  const applied = (cents(receipt.amount) - cents(receipt.unapplied_amount)) / 100;
  return {
    id: reversal.approval_id,
    kind: "receipt_reversal",
    subject_id: receipt.id,
    subject_revision: receipt.revision,
    subject: `Reversar el cobro ${receipt.number} · ${receipt.currency} ${receipt.amount} · ${receipt.customer.name}${applied > 0 ? ` · retira ${applied.toFixed(2)} aplicado a facturas` : ""}`,
    reason: reversal.reason,
    status: reversal.status === "issued" ? "approved" : "pending",
    requested_by_user_id: reversal.requested_by_user_id,
    requested_by_name: reversal.requested_by_name,
    requested_at: reversal.requested_at,
    decided_by_user_id: reversal.decided_by_user_id,
    decided_by_name: reversal.decided_by_name,
    decided_at: reversal.decided_at,
    revision: reversal.approval_revision,
  };
};
/** The reversal that somebody asked for and nobody decided. */
export const askedReversal = (
  patch: Partial<NonNullable<FinanceReceipt["reversal"]>> = {},
): NonNullable<FinanceReceipt["reversal"]> => ({
  status: "pending",
  number: null,
  entry_id: null,
  reversal_date: null,
  reason: "Se registró dos veces",
  approval_id: uuid("bbbbbbbb", 90),
  approval_revision: 1,
  requested_by_user_id: TREASURER_ID,
  requested_by_name: "Teresa Sintética",
  requested_at: "2026-12-25T13:30:00+00:00",
  decided_by_user_id: null,
  decided_by_name: null,
  decided_at: null,
  ...patch,
});

const invoicedFacts = {
  customer_name: SOL.agency_name,
  holder_name: "Titular Sintético",
  service_date: "2026-11-20",
  description: "Traslado: Aeropuerto → Hotel Sintético",
  quantity: 2,
  currency: "USD",
  amount: "12000.00",
};
const exceptionOf = (index: number) => ({
  invoice_id: agencyInvoice.id,
  invoice_number: agencyInvoice.number,
  service_id: uuid("99999999", index),
  type: "transfer" as const,
  reservation_id: uuid("77777777", 100 + index),
  reservation_code: `R-${100 + index}`,
  invoiced: invoicedFacts,
});
export const invoiceExceptions: FinanceInvoiceException[] = [
  {
    ...exceptionOf(1),
    differences: ["service_date", "amount"],
    current: { ...invoicedFacts, service_date: "2026-11-22", amount: "12500.00" },
  },
  { ...exceptionOf(2), differences: ["removed"], current: null },
];

/** A string body is a PDF; anything else is JSON. */
type Reply = { status: number; body: unknown };
type Write = { method: string; path: string; body: Record<string, unknown> };

const reply = (body: unknown, status = 200): Reply => ({ status, body });
const failure = (status: number, code: string, message = "No se pudo completar la operación.") =>
  reply({ error: { code, message } }, status);
const conflict = () => failure(409, "conflict", "La operación entra en conflicto.");

export function createFinanceBackend({
  membership = financeMembership(),
  userId = TREASURER_ID,
  rates = [usedRate, unusedRate],
  periods = [december, november, october],
  approvals = [octoberRequest],
  entries = [dollarEntry, pesoEntry],
  services = fortnightServices,
  invoices = [agencyInvoice, directInvoice],
  notes = [],
  exceptions = invoiceExceptions,
  receipts = [dollarReceipt, pesoReceipt],
  applications = [],
  branches = BRANCHES,
  movements = boxMovements,
  deposits = [deposit],
  expenses = [],
  closings = [closing],
  reconciliations = [],
  accountTypes = {},
  reversals = {},
  balanced = true,
  paymentTerms = { revision: 0, default_days: null, agencies: [], saved_at: null },
  paymentTermsHistory = [],
  deactivatedAgencies = [],
  pageSize = 25,
}: {
  membership?: Membership;
  userId?: number;
  rates?: FinanceExchangeRate[];
  periods?: FinancePeriod[];
  approvals?: FinanceApprovalListItem[];
  entries?: FinanceEntry[];
  services?: FinanceBillableService[];
  invoices?: FinanceInvoiceDetail[];
  notes?: FinanceCreditNoteDetail[];
  exceptions?: FinanceInvoiceException[];
  receipts?: FinanceReceipt[];
  applications?: FinanceApplication[];
  branches?: string[];
  movements?: BoxMovement[];
  deposits?: FinanceDeposit[];
  expenses?: FinanceExpense[];
  closings?: FinanceCashClosing[];
  reconciliations?: Sheet[];
  accountTypes?: Record<string, string>;
  reversals?: Record<string, string>;
  balanced?: boolean;
  paymentTerms?: FinancePaymentTerms;
  paymentTermsHistory?: FinancePaymentTermsChange[];
  deactivatedAgencies?: readonly string[];
  pageSize?: number;
} = {}) {
  const state = {
    rates: [...rates],
    periods: [...periods],
    approvals: [
      ...receipts.filter((receipt) => receipt.reversal).map(reversalOf),
      ...notes.map(approvalOf),
      ...approvals,
    ],
    receipts: [...receipts],
    applications: [...applications],
    notes: [...notes],
    entries: [...entries],
    services: [...services],
    invoices: [...invoices],
    exceptions: [...exceptions],
    paymentTerms: {
      ...paymentTerms,
      agencies: [...paymentTerms.agencies],
    } as FinancePaymentTerms,
  };
  const history = {
    rates: [] as FinanceExchangeRateChange[],
    periods: [] as FinancePeriodChange[],
    paymentTerms: [...paymentTermsHistory] as FinancePaymentTermsChange[],
  };
  const applied = new Map<string, { fingerprint: string; result: unknown }>();
  const requests: { method: string; path: string; search: string }[] = [];
  const writes: Write[] = [];
  /** Runs before the write is handled: another person acting, or a failure. */
  const interceptors: ((write: Write) => Reply | "lose-reply" | undefined)[] = [];
  const actor = { actor_user_id: userId, actor_name: "Teresa Sintética" };
  const occurred_at = "2026-12-25T14:00:00+00:00";

  function page<T>(url: URL, items: readonly T[]) {
    const number = Number(url.searchParams.get("page") ?? 1);
    const start = (number - 1) * pageSize;
    return reply({
      data: items.slice(start, start + pageSize),
      page: number,
      has_more: items.length > start + pageSize,
    });
  }
  const between = (url: URL, day: string) =>
    day >= (url.searchParams.get("from") ?? "") && day <= (url.searchParams.get("to") ?? "9999");
  const withStatus = (url: URL, status: string) =>
    [null, status].includes(url.searchParams.get("status"));
  const treasury = createTreasury({
    boxes: branches,
    ownBranch: membership.scope.branch_id,
    userId,
    movements,
    deposits,
    expenses,
    closings,
    reconciliations,
    tools: { reply, failure, conflict, page, between, withStatus },
  });
  state.approvals.unshift(...treasury.approvals());
  const replace = <T extends { id: string }>(items: T[], next: NoInfer<T>): T => {
    items[items.findIndex((item) => item.id === next.id)] = next;
    return next;
  };

  const creditOf = (invoiceId: string, serviceId: string) =>
    state.notes.find(
      (note) =>
        note.status === "issued" &&
        note.invoice_id === invoiceId &&
        note.lines.some((line) => line.service_id === serviceId),
    )?.id ?? null;
  const invoiced = (id: string) =>
    state.invoices.some((invoice) =>
      invoice.lines.some((line) => line.service_id === id && !creditOf(invoice.id, id)),
    );
  /** Why approving it now would be a conflict. */
  const obstaclesOf = (note: FinanceCreditNoteDetail): FinanceCreditNoteDetail["obstacles"] =>
    note.status !== "pending"
      ? []
      : [
          ...(note.lines.some((line) => creditOf(note.invoice_id, line.service_id))
            ? (["already_credited"] as const)
            : []),
          ...(state.periods.some((item) => TODAY.startsWith(item.month) && item.status === "open")
            ? []
            : (["period_not_open"] as const)),
        ];

  function requestNote(body: Record<string, unknown>): Reply {
    const invoice = state.invoices.find((item) => item.id === body.invoice_id);
    if (!invoice) return failure(404, "not_found");
    const left = invoice.lines
      .map((line) => line.service_id)
      .filter((id) => !creditOf(invoice.id, id));
    const ids = (body.service_ids as string[] | undefined) ?? left;
    if (ids.length === 0 || ids.some((id) => !left.includes(id))) return conflict();
    const note = creditRequest(invoice, ids, {
      id: String(body.operation_id),
      approval_id: uuid("bbbbbbbb", 2 + state.notes.length),
      voids_invoice: ids.length === left.length,
      reason: String(body.reason),
      requested_by_user_id: userId,
      requested_at: occurred_at,
    });
    state.notes.unshift(note);
    state.approvals.unshift(approvalOf(note));
    const { lines, obstacles, requested_by_name, decided_by_name, ...answer } = note;
    return reply({ data: answer });
  }

  function decideNote(note: FinanceCreditNoteDetail, approving: boolean) {
    const number = `NCR/2026/${String(state.notes.filter((item) => item.number).length + 1).padStart(4, "0")}`;
    const entry = { ...dollarEntry, id: uuid("cccccccc", state.entries.length), number };
    if (approving) {
      state.entries.unshift({ ...entry, journal: "credit_notes", entry_date: TODAY });
      state.exceptions = state.exceptions.filter(
        (item) =>
          item.invoice_id !== note.invoice_id ||
          !note.lines.some((line) => line.service_id === item.service_id),
      );
    }
    replace(state.notes, {
      ...note,
      ...(approving
        ? { status: "issued" as const, number, entry_id: entry.id, note_date: TODAY }
        : { status: "rejected" as const }),
      approval_revision: note.approval_revision + 1,
      decided_by_user_id: userId,
      decided_by_name: "Marta Sintética",
      decided_at: occurred_at,
    });
  }

  const centsOf = (amounts: readonly string[]) =>
    amounts.reduce((sum, amount) => sum + cents(amount), 0);
  const written = (value: number) => (value / 100).toFixed(2);
  const addDays = (isoDate: string, days: number) => {
    const dt = new Date(`${isoDate}T00:00:00Z`);
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  };
  const daysBetween = (fromDate: string, toDate: string) =>
    Math.round(
      (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000,
    );

  function balanceOf(invoice: FinanceInvoiceDetail): FinanceInvoiceBalance {
    const credited = centsOf(
      state.notes
        .filter((note) => note.invoice_id === invoice.id && note.status === "issued")
        .map((note) => note.total_amount),
    );
    const paid = centsOf(
      state.applications
        .filter((item) => item.invoice_id === invoice.id)
        .map((item) => item.applied_amount),
    );
    const balance = cents(invoice.total_amount) - credited - paid;
    const status = balance > 0 ? ("open" as const) : ("settled" as const);
    return {
      invoice_id: invoice.id,
      number: invoice.number,
      invoice_date: invoice.invoice_date,
      due_date: invoice.due_date,
      days_overdue: status === "open" ? Math.max(0, daysBetween(invoice.due_date, TODAY)) : 0,
      branch_id: invoice.branch_id,
      customer: invoice.customer,
      currency: invoice.currency,
      total_amount: invoice.total_amount,
      credited_amount: written(credited),
      applied_amount: written(paid),
      balance: written(balance),
      status,
    };
  }
  const visibleInvoices = () =>
    state.invoices.filter((invoice) => [null, invoice.branch_id].includes(ownBranch));
  const ofCustomer = (url: URL, customer: FinanceReceipt["customer"]) =>
    [null, customer.agency_id].includes(url.searchParams.get("agency_id")) &&
    [null, customer.reservation_id].includes(url.searchParams.get("reservation_id"));

  function applyTo(receipt: FinanceReceipt, body: Record<string, unknown>): Reply {
    const invoice = state.invoices.find((item) => item.id === body.invoice_id);
    if (!invoice) return failure(404, "not_found");
    if (!monthIsOpen(TODAY)) return failure(409, "period_not_open");
    const amount = cents(String(body.amount));
    if (
      receipt.reversal ||
      receipt.currency !== invoice.currency ||
      receipt.customer.agency_id !== invoice.customer.agency_id ||
      receipt.customer.reservation_id !== invoice.customer.reservation_id ||
      amount > cents(receipt.unapplied_amount) ||
      amount > cents(balanceOf(invoice).balance)
    ) {
      return conflict();
    }
    const application = applicationOf(receipt, invoice, String(body.amount), {
      id: String(body.operation_id),
      application_date: TODAY,
      applied_by_user_id: userId,
      applied_at: occurred_at,
    });
    state.applications.unshift(application);
    replace(state.receipts, {
      ...receipt,
      unapplied_amount: written(cents(receipt.unapplied_amount) - amount),
    });
    const { applied_by_name, ...answer } = application;
    return reply({ data: answer });
  }

  function askRelease(application: FinanceApplication, body: Record<string, unknown>): Reply {
    if (
      application.revision !== body.expected_revision ||
      application.status !== "applied" ||
      application.pending_release_approval_id
    ) {
      return conflict();
    }
    const request: FinanceApprovalListItem = {
      ...octoberRequest,
      id: String(body.operation_id),
      kind: "application_release",
      subject_id: application.id,
      subject_revision: application.revision,
      subject: `Retirar ${application.currency} ${application.applied_amount} del cobro ${application.receipt_number} aplicado a la factura ${application.invoice_number} · ${application.customer_name}`,
      reason: String(body.reason),
      requested_by_user_id: userId,
      requested_at: occurred_at,
    };
    replace(state.applications, { ...application, pending_release_approval_id: request.id });
    state.approvals.unshift(request);
    const { requested_by_name, decided_by_name, ...answer } = request;
    return reply({ data: answer });
  }

  function decideRelease(application: FinanceApplication, approving: boolean) {
    replace(state.applications, {
      ...application,
      pending_release_approval_id: null,
      ...(approving
        ? {
            status: "released" as const,
            revision: application.revision + 1,
            applied_amount: "0.00",
            releases: [releaseOf("application_release", application.applied_amount)],
          }
        : {}),
    });
    const receipt = state.receipts.find((item) => item.id === application.receipt_id);
    if (approving && receipt) {
      replace(state.receipts, {
        ...receipt,
        unapplied_amount: written(
          cents(receipt.unapplied_amount) + cents(application.applied_amount),
        ),
      });
    }
  }

  function statement(url: URL): Reply {
    const currency = url.searchParams.get("currency") as "DOP" | "USD";
    const invoices = visibleInvoices().filter(
      (item) => ofCustomer(url, item.customer) && item.currency === currency,
    );
    const receipts = state.receipts.filter(
      (item) =>
        ofCustomer(url, item.customer) &&
        item.currency === currency &&
        [null, item.branch_id].includes(ownBranch),
    );
    const notes = state.notes.filter(
      (item) =>
        item.status === "issued" && invoices.some((invoice) => invoice.id === item.invoice_id),
    );
    const everyCustomer = [...state.invoices, ...state.receipts].map((item) => item.customer);
    const customer = everyCustomer.find((item) => ofCustomer(url, item));
    if (!customer) return failure(404, "not_found");
    let owed = 0;
    const movements: FinanceStatementMovement[] = [
      ...invoices.map((item) => ({
        type: "invoice" as const,
        id: item.id,
        number: item.number,
        date: item.invoice_date,
        amount: item.total_amount,
      })),
      ...notes.map((item) => ({
        type: "credit_note" as const,
        id: item.id,
        number: item.number ?? "",
        date: item.note_date ?? TODAY,
        amount: `-${item.total_amount}`,
      })),
      ...receipts.map((item) => ({
        type: "receipt" as const,
        id: item.id,
        number: item.number,
        date: item.receipt_date,
        amount: `-${item.amount}`,
      })),
      ...receipts
        .filter((item) => item.status === "reversed")
        .map((item) => ({
          type: "receipt_reversal" as const,
          id: item.id,
          number: item.reversal?.number ?? "",
          date: item.reversal?.reversal_date ?? TODAY,
          amount: item.amount,
        })),
    ]
      .sort((one, other) => one.date.localeCompare(other.date))
      .map((item) => {
        owed += cents(item.amount);
        return { ...item, balance: written(owed) };
      })
      .reverse();
    const invoiced = centsOf(invoices.map((item) => item.total_amount));
    const credited = centsOf(notes.map((item) => item.total_amount));
    const received = centsOf(
      receipts.filter((item) => item.status === "registered").map((item) => item.amount),
    );
    const result = page(
      url,
      movements.filter((item) => between(url, item.date)),
    );
    return reply({
      ...(result.body as object),
      customer,
      currency,
      as_of: TODAY,
      summary: {
        invoiced: written(invoiced),
        credited: written(credited),
        received: written(received),
        balance: written(invoiced - credited - received),
        receivable: written(centsOf(invoices.map((item) => balanceOf(item).balance))),
        overdue: written(
          centsOf(
            invoices
              .map(balanceOf)
              .filter((item) => item.status === "open" && item.days_overdue > 0)
              .map((item) => item.balance),
          ),
        ),
        unapplied: written(centsOf(receipts.map((item) => item.unapplied_amount))),
      },
    });
  }

  const RANGES = {
    not_due: 0,
    days_1_30: 30,
    days_31_60: 60,
    days_61_90: 90,
    days_over_90: Infinity,
  };
  function aging(url: URL): Reply {
    const open = visibleInvoices()
      .map(balanceOf)
      .filter(
        (item) =>
          item.status === "open" &&
          ofCustomer(url, item.customer) &&
          [null, item.currency as string].includes(url.searchParams.get("currency")),
      );
    const buckets = (items: readonly FinanceInvoiceBalance[]) => {
      const days = (item: FinanceInvoiceBalance) => daysBetween(item.due_date, TODAY);
      const rangeOf = (item: FinanceInvoiceBalance) =>
        Object.entries(RANGES).find(([, last]) => days(item) <= last)?.[0];
      return {
        ...(Object.fromEntries(
          Object.keys(RANGES).map((range) => [
            range,
            written(
              centsOf(items.filter((item) => rangeOf(item) === range).map((item) => item.balance)),
            ),
          ]),
        ) as Record<keyof typeof RANGES, string>),
        total: written(centsOf(items.map((item) => item.balance))),
      };
    };
    const keyOf = ({ customer, currency }: FinanceInvoiceBalance) =>
      `${currency}:${customer.agency_id ?? customer.reservation_id}`;
    const rows = [...new Set(open.map(keyOf))].sort().map((key) => {
      const items = open.filter((item) => keyOf(item) === key);
      return { customer: items[0].customer, currency: items[0].currency, ...buckets(items) };
    });
    return reply({
      ...(page(url, rows).body as object),
      totals: [...new Set(open.map((item) => item.currency))].sort().map((currency) => ({
        currency,
        ...buckets(open.filter((item) => item.currency === currency)),
      })),
      as_of: TODAY,
    });
  }

  const monthIsOpen = (day: string) =>
    state.periods.some((item) => day.startsWith(item.month) && item.status === "open");
  const ownBranch = membership.scope.branch_id;

  function register(body: Record<string, unknown>): Reply {
    const branch = String(body.branch_id);
    if (ownBranch !== null && branch !== ownBranch) return failure(403, "access_denied");
    const day = String(body.receipt_date);
    const agency = [SOL, MAR].find((item) => item.agency_id === body.agency_id);
    if (!agency && body.reservation_id !== directSale.reservation_id) {
      return failure(404, "not_found");
    }
    const currency = body.currency as "DOP" | "USD";
    const rate =
      state.rates.find((item) => item.rate_date === day && item.status === "approved")?.rate ??
      null;
    if (!monthIsOpen(day) || !branches.includes(branch) || (currency === "USD" && !rate)) {
      return conflict();
    }
    const method = body.method as FinanceReceipt["method"];
    const cash = { branch_id: branch, type: "cash", currency } as const;
    if (method === "cash") {
      if (treasury.isClosed(cash, day)) return conflict();
      treasury.post(cash, day, String(body.amount));
    }
    const code = `${method === "cash" ? "CJ" : "BC"}${currency[0]}`;
    const receipt: FinanceReceipt = {
      ...dollarReceipt,
      id: String(body.operation_id),
      number: `${code}/2026/${String(state.receipts.length + 10).padStart(4, "0")}`,
      branch_id: branch,
      customer: agency
        ? {
            type: "agency",
            agency_id: agency.agency_id,
            reservation_id: null,
            name: agency.agency_name,
          }
        : directInvoice.customer,
      method,
      currency,
      rate: currency === "USD" ? rate : null,
      amount: String(body.amount),
      unapplied_amount: String(body.amount),
      receipt_date: day,
      reference: (body.reference as string | undefined) ?? null,
      registered_by_user_id: userId,
      registered_by_name: "Teresa Sintética",
      registered_at: occurred_at,
    };
    state.receipts.unshift(receipt);
    const { registered_by_name, reversal, ...answer } = receipt;
    return reply({ data: answer });
  }

  function askReversal(receipt: FinanceReceipt, body: Record<string, unknown>): Reply {
    if (
      receipt.revision !== body.expected_revision ||
      receipt.status !== "registered" ||
      receipt.reversal
    ) {
      return conflict();
    }
    const asked = replace(state.receipts, {
      ...receipt,
      reversal: askedReversal({
        approval_id: String(body.operation_id),
        reason: String(body.reason),
        requested_by_user_id: userId,
        requested_at: occurred_at,
      }),
    });
    const { requested_by_name, decided_by_name, ...request } = reversalOf(asked);
    state.approvals.unshift({ ...request, requested_by_name, decided_by_name });
    return reply({ data: request });
  }

  function decideReversal(receipt: FinanceReceipt, approving: boolean) {
    replace(state.receipts, {
      ...receipt,
      ...(approving
        ? { status: "reversed" as const, unapplied_amount: "0.00", revision: receipt.revision + 1 }
        : {}),
      reversal: approving
        ? askedReversal({
            ...receipt.reversal,
            status: "issued",
            number: receipt.number.replace(/[0-9]+$/, "0099"),
            entry_id: uuid("44444444", 99),
            reversal_date: TODAY,
            approval_revision: 2,
            decided_by_user_id: userId,
            decided_by_name: "Marta Sintética",
            decided_at: occurred_at,
          })
        : null,
    });
  }

  /** The same split as the server: what is charged, what stays out and what prevents issuing. */
  function preview(body: Record<string, unknown>): FinanceInvoicePreview | Reply {
    const chosen = body.service_ids as string[] | undefined;
    const noShows = (body.no_show_ids ?? []) as string[];
    const date = String(body.invoice_date);
    const candidates = state.services.filter((service) =>
      chosen
        ? chosen.includes(service.service_id)
        : service.agency_id === body.agency_id &&
          (!body.branch_id || service.branch_id === body.branch_id),
    );
    if (chosen && candidates.length !== chosen.length) return failure(404, "not_found");
    const charged: FinanceBillableService[] = [];
    const excluded: FinanceExcludedService[] = [];
    for (const service of candidates) {
      const reason = invoiced(service.service_id)
        ? "invoiced"
        : (service.reason ??
          (chosen
            ? null
            : service.currency !== body.currency
              ? "other_currency"
              : service.no_show && !noShows.includes(service.service_id)
                ? "no_show"
                : null));
      if (reason === null) charged.push(service);
      else if (reason !== "invoiced" || chosen) excluded.push({ ...service, reason });
    }
    const [first] = charged;
    const customerOf = (service: FinanceBillableService) =>
      service.agency_id ?? service.reservation_id;
    if (
      charged.some(
        (service) =>
          customerOf(service) !== customerOf(first) || service.currency !== first.currency,
      )
    ) {
      return failure(422, "validation_failed");
    }
    const currency = (first?.currency ?? body.currency ?? null) as "DOP" | "USD" | null;
    const cents = charged.reduce((sum, item) => sum + Number(item.amount?.replace(".", "")), 0);
    const total = (cents / 100).toFixed(2);
    const rate =
      currency === "USD"
        ? (state.rates.find((item) => item.rate_date === date && item.status === "approved")
            ?.rate ?? null)
        : null;
    const obstacles: FinanceInvoicePreview["obstacles"][number][] = [];
    if (!first) obstacles.push("nothing_to_invoice");
    if (chosen && excluded.length > 0) obstacles.push("service_not_billable");
    if (currency === "USD" && !rate) obstacles.push("rate_missing");
    if (!state.periods.some((item) => date.startsWith(item.month) && item.status === "open")) {
      obstacles.push("period_not_open");
    }
    const lines = charged.map(
      ({ agency_id, agency_name, currency: _, amount, no_show, reason, ...service }) => ({
        ...service,
        charge_unit: service.charge_unit ?? "service",
        quantity: service.quantity ?? 1,
        base_amount: amount ?? "0.00",
        tax_treatment: "exempt" as const,
        tax_amount: "0.00",
        total_amount: amount ?? "0.00",
      }),
    );
    const term = (() => {
      if (!first?.agency_id) return { days: 0, missing: false };
      const own = state.paymentTerms.agencies.find((item) => item.agency_id === first.agency_id);
      if (own) return { days: own.days, missing: false };
      if (state.paymentTerms.default_days !== null) {
        return { days: state.paymentTerms.default_days, missing: false };
      }
      return { days: 0, missing: true };
    })();
    const dueDate = addDays(date, term.days);
    const seen = JSON.stringify([date, dueDate, term.missing, rate, lines]);
    let hash = 0;
    for (const char of seen) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
    const branches = new Set(charged.map((service) => service.branch_id));
    return {
      customer: first
        ? {
            type: first.agency_id ? "agency" : "holder",
            agency_id: first.agency_id,
            reservation_id: first.agency_id ? null : first.reservation_id,
            name: first.agency_name ?? first.holder_name,
          }
        : null,
      branch_id: branches.size === 1 ? first.branch_id : null,
      currency,
      invoice_date: date,
      due_date: dueDate,
      payment_term_days: term.days,
      payment_term_missing: term.missing,
      fortnight_start: (body.fortnight_start as string | undefined) ?? null,
      base_amount: total,
      tax_amount: "0.00",
      total_amount: total,
      rate,
      total_pesos:
        currency === "DOP" ? total : rate ? ((cents * Number(rate)) / 100).toFixed(2) : null,
      notice: "Documento interno sin valor fiscal.",
      lines,
      excluded,
      obstacles,
      fingerprint: obstacles.length > 0 ? null : hash.toString(16).padStart(64, "0"),
    };
  }

  function issue(body: Record<string, unknown>): Reply {
    const proposal = preview(body);
    if ("status" in proposal) return proposal;
    const {
      customer,
      currency,
      fingerprint,
      obstacles,
      excluded,
      total_pesos,
      payment_term_days,
      payment_term_missing,
      due_date,
      ...rest
    } = proposal;
    if (!customer?.name || !currency || !due_date || fingerprint !== body.fingerprint) {
      return conflict();
    }
    const invoice = {
      ...rest,
      due_date,
      id: String(body.operation_id),
      number: `VEN/2026/${String(state.invoices.length).padStart(4, "0")}`,
      status: "issued" as const,
      entry_id: dollarEntry.id,
      customer: { ...customer, name: customer.name },
      currency,
      issued_by_user_id: userId,
      issued_by_name: "Teresa Sintética",
      issued_at: occurred_at,
    };
    state.invoices.unshift(invoice);
    const { lines, issued_by_name, ...answer } = invoice;
    return reply({ data: answer });
  }

  function read(path: string, url: URL): Reply {
    const [resource, id, action] = path.split("/");
    const ofTreasury = treasury.read(resource, id, action, url);
    if (ofTreasury) return ofTreasury;
    if (resource === "invoices") {
      if (id === "exceptions") return page(url, state.exceptions);
      if (id) {
        const invoice = state.invoices.find((item) => item.id === id);
        return invoice ? reply({ data: invoice }) : failure(404, "not_found");
      }
      const asked = (field: string, value: string | null) =>
        [null, value].includes(url.searchParams.get(field));
      return page(
        url,
        state.invoices
          .filter(
            (invoice) =>
              between(url, invoice.invoice_date) &&
              asked("agency_id", invoice.customer.agency_id) &&
              asked("currency", invoice.currency),
          )
          .map(({ lines, ...invoice }) => invoice),
      );
    }
    if (resource === "credit-notes") {
      if (id) {
        const note = state.notes.find((item) => item.id === id);
        return note
          ? reply({ data: { ...note, obstacles: obstaclesOf(note) } })
          : failure(404, "not_found");
      }
      const invoice = url.searchParams.get("invoice_id");
      return page(
        url,
        state.notes
          .filter(
            (note) => withStatus(url, note.status) && [null, note.invoice_id].includes(invoice),
          )
          .map(({ lines, obstacles, ...note }) => note),
      );
    }
    if (resource === "payment-terms") {
      return id === "history"
        ? page(url, history.paymentTerms)
        : reply({ data: state.paymentTerms });
    }
    if (resource === "receivables-aging") return aging(url);
    if (resource === "customer-statement") return statement(url);
    if (resource === "invoice-balances") {
      const overdueFilter = url.searchParams.get("overdue");
      return page(
        url,
        visibleInvoices()
          .map(balanceOf)
          .filter(
            (item) =>
              [null, item.invoice_id].includes(url.searchParams.get("invoice_id")) &&
              [null, item.currency as string].includes(url.searchParams.get("currency")) &&
              ofCustomer(url, item.customer) &&
              withStatus(url, item.status) &&
              (overdueFilter === null ||
                (overdueFilter === "true"
                  ? item.status === "open" && item.days_overdue > 0
                  : item.status === "open" && item.days_overdue <= 0)),
          ),
      );
    }
    if (resource === "receipt-applications") {
      return page(
        url,
        state.applications.filter(
          (item) =>
            item.receipt_id === url.searchParams.get("receipt_id") ||
            item.invoice_id === url.searchParams.get("invoice_id"),
        ),
      );
    }
    if (resource === "receipt-branches") {
      return reply({
        data: branches
          .filter((branch) => [null, branch].includes(ownBranch))
          .map((branch_id) => ({ branch_id })),
      });
    }
    if (resource === "direct-sales") {
      if (!/^R-[0-9]{6,14}$/.test(url.searchParams.get("code") ?? "")) {
        return failure(422, "validation_failed");
      }
      return url.searchParams.get("code") === directSale.reservation_code
        ? reply({ data: directSale })
        : failure(404, "not_found");
    }
    if (resource === "reservations") {
      const code = url.searchParams.get("code") ?? "";
      if (!/^R-[0-9]{6,14}$/.test(code)) {
        return failure(422, "validation_failed");
      }
      if (
        code === directSale.reservation_code &&
        [null, directSale.branch_id].includes(ownBranch)
      ) {
        return reply({ data: directSale });
      }
      const match = state.services.find(
        (item) => item.reservation_code === code && [null, item.branch_id].includes(ownBranch),
      );
      return match
        ? reply({
            data: {
              reservation_id: match.reservation_id,
              reservation_code: match.reservation_code,
              holder_name: match.holder_name,
              branch_id: match.branch_id,
            },
          })
        : failure(404, "not_found");
    }
    if (resource === "receipts") {
      const visible = state.receipts.filter((receipt) =>
        [null, receipt.branch_id].includes(ownBranch),
      );
      if (id) {
        const receipt = visible.find((item) => item.id === id);
        return receipt ? reply({ data: receipt }) : failure(404, "not_found");
      }
      const asked = (field: string, value: string | null) =>
        [null, value].includes(url.searchParams.get(field));
      return page(
        url,
        visible.filter(
          (receipt) =>
            between(url, receipt.receipt_date) &&
            withStatus(url, receipt.status) &&
            asked("agency_id", receipt.customer.agency_id) &&
            asked("reservation_id", receipt.customer.reservation_id) &&
            asked("branch_id", receipt.branch_id) &&
            asked("method", receipt.method) &&
            asked("currency", receipt.currency) &&
            asked("unapplied", String(receipt.unapplied_amount !== "0.00")),
        ),
      );
    }
    if (resource === "billable-services") {
      const agency = url.searchParams.get("agency_id");
      const direct = url.searchParams.has("customer");
      const half = url.searchParams.get("fortnight_start") ?? "";
      const last = half.endsWith("01") ? `${half.slice(0, 8)}15` : `${half.slice(0, 8)}31`;
      return page(
        url,
        state.services
          .filter(
            (service) =>
              !invoiced(service.service_id) &&
              service.service_date >= half &&
              service.service_date <= last &&
              (!agency || service.agency_id === agency) &&
              (!direct || service.agency_id === null),
          )
          .sort((one, other) => one.service_date.localeCompare(other.service_date)),
      );
    }
    if (resource === "supplier-payments" && id === "pending-cash") {
      return reply({ data: { pending: false } });
    }
    if (resource === "approvals" && action === "supplier-applications") {
      return reply({ data: [] });
    }
    if (resource === "exchange-rates") {
      if (action === "history") {
        return page(
          url,
          history.rates.filter((change) => change.after.id === id),
        );
      }
      if (id) {
        const rate = state.rates.find((item) => item.id === id);
        return rate ? reply({ data: rate }) : failure(404, "not_found");
      }
      return page(
        url,
        state.rates
          .filter((rate) => between(url, rate.rate_date) && withStatus(url, rate.status))
          .sort((a, b) => b.rate_date.localeCompare(a.rate_date)),
      );
    }
    if (resource === "periods") {
      return action === "history"
        ? page(
            url,
            history.periods.filter((change) => change.after.id === id),
          )
        : page(
            url,
            state.periods
              .filter((period) => withStatus(url, period.status))
              .sort((a, b) => b.month.localeCompare(a.month)),
          );
    }
    if (resource === "approvals") {
      return page(
        url,
        state.approvals.filter((item) => withStatus(url, item.status)),
      );
    }
    if (resource === "entries") {
      if (id) {
        const entry = state.entries.find((item) => item.id === id);
        return entry ? reply({ data: entry }) : failure(404, "not_found");
      }
      const journal = url.searchParams.get("journal");
      return page(
        url,
        state.entries.filter(
          (entry) =>
            (!ownBranch || entry.branch_id === ownBranch) &&
            between(url, entry.entry_date) &&
            (!journal || entry.journal === journal),
        ),
      );
    }
    if (resource === "trial-balance") {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      if (!from || !to || from > to) return failure(422, "validation_failed");
      const toCents = (amount: string) => BigInt(amount.replace(".", ""));
      const fmt = (cents: bigint) => {
        const sign = cents < 0n ? "-" : "";
        const digits = (cents < 0n ? -cents : cents).toString().padStart(3, "0");
        return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
      };
      const map = new Map<
        string,
        {
          account: FinanceTrialBalanceRow["account"];
          opening: bigint;
          debit: bigint;
          credit: bigint;
          closing: bigint;
        }
      >();
      let totOpening = 0n;
      let totDebit = 0n;
      let totCredit = 0n;
      let totClosing = 0n;
      for (const entry of state.entries) {
        if ((ownBranch && entry.branch_id !== ownBranch) || entry.entry_date > to) continue;
        for (const line of entry.lines) {
          const key = `${line.account.code ?? ""}|${line.account.name}|${line.account.role ?? ""}`;
          const cur = map.get(key) ?? {
            account: line.account,
            opening: 0n,
            debit: 0n,
            credit: 0n,
            closing: 0n,
          };
          const d = toCents(line.debit);
          const c = toCents(line.credit);
          if (entry.entry_date < from) {
            cur.opening += d - c;
            totOpening += d - c;
          } else {
            cur.debit += d;
            cur.credit += c;
            totDebit += d;
            totCredit += c;
          }
          cur.closing += d - c;
          totClosing += d - c;
          map.set(key, cur);
        }
      }
      const rows: FinanceTrialBalanceRow[] = [...map.values()]
        .filter((r) => r.opening !== 0n || r.debit !== 0n || r.credit !== 0n || r.closing !== 0n)
        .sort((a, b) => {
          const ac = a.account.code;
          const bc = b.account.code;
          if (ac === null && bc !== null) return 1;
          if (ac !== null && bc === null) return -1;
          return (ac ?? "").localeCompare(bc ?? "") || a.account.name.localeCompare(b.account.name);
        })
        .map((r) => ({
          account: r.account,
          opening_balance: fmt(r.opening),
          debit: fmt(r.debit),
          credit: fmt(r.credit),
          closing_balance: fmt(r.closing),
        }));
      const data: FinanceTrialBalance = {
        from,
        to,
        currency: "DOP",
        balanced: balanced && totDebit === totCredit && totOpening === 0n && totClosing === 0n,
        rows,
        totals: {
          opening_balance: fmt(totOpening),
          debit: fmt(totDebit),
          credit: fmt(totCredit),
          closing_balance: fmt(totClosing),
        },
      };
      return reply({ data });
    }
    if (
      resource === "income-statement" ||
      resource === "balance-sheet" ||
      resource === "cash-flow"
    ) {
      const toCents = (amount: string) => BigInt(amount.replace(".", ""));
      const fmt = (cents: bigint) => {
        const sign = cents < 0n ? "-" : "";
        const digits = (cents < 0n ? -cents : cents).toString().padStart(3, "0");
        return `${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`;
      };
      const defaultTypeByRole: Record<string, string> = {
        receivable: "asset_receivable",
        supplier_advances: "asset_current",
        cash_dop: "asset_cash",
        cash_usd: "asset_cash",
        bank_dop: "asset_cash",
        bank_usd: "asset_cash",
        payable: "liability_payable",
        customer_advances: "liability_current",
        income: "income",
        cost: "expense_direct_cost",
        exchange_difference: "income_other",
        cash_difference: "income_other",
      };
      const resolveType = (account: FinanceEntry["lines"][number]["account"]) =>
        accountTypes[account.code ?? ""] ??
        accountTypes[account.name] ??
        (account.role
          ? (accountTypes[account.role] ?? defaultTypeByRole[account.role])
          : undefined) ??
        "asset_cash";
      const sortReport = (items: FinanceReportAccount[]) =>
        [...items].sort((a, b) => {
          if (a.code === null && b.code !== null) return 1;
          if (a.code !== null && b.code === null) return -1;
          return (a.code ?? "").localeCompare(b.code ?? "") || a.name.localeCompare(b.name);
        });
      const aggregate = (from: string | null, to: string) => {
        const map = new Map<
          string,
          { account: FinanceEntry["lines"][number]["account"]; type: string; debitCents: bigint }
        >();
        for (const entry of state.entries) {
          if (
            (ownBranch && entry.branch_id !== ownBranch) ||
            (from !== null && entry.entry_date < from) ||
            entry.entry_date > to
          ) {
            continue;
          }
          for (const line of entry.lines) {
            const key = `${line.account.code ?? ""}|${line.account.name}|${line.account.role ?? ""}`;
            const cur = map.get(key) ?? {
              account: line.account,
              type: resolveType(line.account),
              debitCents: 0n,
            };
            cur.debitCents += toCents(line.debit) - toCents(line.credit);
            map.set(key, cur);
          }
        }
        return [...map.values()].filter((item) => item.debitCents !== 0n);
      };

      if (resource === "income-statement") {
        const from = url.searchParams.get("from") ?? "";
        const to = url.searchParams.get("to") ?? "";
        if (!from || !to || from > to) return failure(422, "validation_failed");
        const buckets = {
          income: [] as FinanceReportAccount[],
          direct_cost: [] as FinanceReportAccount[],
          other_expenses: [] as FinanceReportAccount[],
          other_income: [] as FinanceReportAccount[],
          unclassified: [] as FinanceReportAccount[],
        };
        const subtotals = {
          income: 0n,
          direct_cost: 0n,
          other_expenses: 0n,
          other_income: 0n,
          unclassified: 0n,
        };
        for (const item of aggregate(from, to)) {
          let section: keyof typeof buckets | null = null;
          let signed = item.debitCents;
          if (item.type === "income") {
            section = "income";
            signed = -item.debitCents;
          } else if (item.type === "expense_direct_cost") {
            section = "direct_cost";
          } else if (item.type === "expense" || item.type === "expense_depreciation") {
            section = "other_expenses";
          } else if (item.type === "income_other") {
            section = "other_income";
            signed = -item.debitCents;
          } else if (
            !item.type.startsWith("asset_") &&
            !item.type.startsWith("liability_") &&
            item.type !== "equity" &&
            item.type !== "equity_unaffected"
          ) {
            section = "unclassified";
          }
          if (section === null) continue;
          buckets[section].push({ ...item.account, amount: fmt(signed) });
          subtotals[section] += signed;
        }
        const gross = subtotals.income - subtotals.direct_cost;
        const net = gross - subtotals.other_expenses + subtotals.other_income;
        const data: FinanceIncomeStatement = {
          from,
          to,
          currency: "DOP",
          income: { accounts: sortReport(buckets.income), subtotal: fmt(subtotals.income) },
          direct_cost: {
            accounts: sortReport(buckets.direct_cost),
            subtotal: fmt(subtotals.direct_cost),
          },
          gross_profit: fmt(gross),
          other_expenses: {
            accounts: sortReport(buckets.other_expenses),
            subtotal: fmt(subtotals.other_expenses),
          },
          other_income: {
            accounts: sortReport(buckets.other_income),
            subtotal: fmt(subtotals.other_income),
          },
          net_income: fmt(net),
          unclassified: {
            accounts: sortReport(buckets.unclassified),
            subtotal: fmt(subtotals.unclassified),
          },
        };
        return reply({ data });
      }

      if (resource === "balance-sheet") {
        const as_of = url.searchParams.get("as_of") ?? "";
        if (!as_of) return failure(422, "validation_failed");
        const buckets = {
          assets: [] as FinanceReportAccount[],
          liabilities: [] as FinanceReportAccount[],
          equity: [] as FinanceReportAccount[],
          unclassified: [] as FinanceReportAccount[],
        };
        const subtotals = {
          assets: 0n,
          liabilities: 0n,
          equity: 0n,
          accumulated: 0n,
          unclassified: 0n,
        };
        for (const item of aggregate(null, as_of)) {
          if (item.type.startsWith("asset_")) {
            buckets.assets.push({ ...item.account, amount: fmt(item.debitCents) });
            subtotals.assets += item.debitCents;
          } else if (item.type.startsWith("liability_")) {
            const signed = -item.debitCents;
            buckets.liabilities.push({ ...item.account, amount: fmt(signed) });
            subtotals.liabilities += signed;
          } else if (item.type === "equity" || item.type === "equity_unaffected") {
            const signed = -item.debitCents;
            buckets.equity.push({ ...item.account, amount: fmt(signed) });
            subtotals.equity += signed;
          } else if (
            [
              "income",
              "income_other",
              "expense_direct_cost",
              "expense",
              "expense_depreciation",
            ].includes(item.type)
          ) {
            subtotals.accumulated += -item.debitCents;
          } else {
            buckets.unclassified.push({ ...item.account, amount: fmt(item.debitCents) });
            subtotals.unclassified += item.debitCents;
          }
        }
        const equitySubtotal = subtotals.equity + subtotals.accumulated;
        const liabilitiesAndEquity = subtotals.liabilities + equitySubtotal;
        const data: FinanceBalanceSheet = {
          as_of,
          currency: "DOP",
          balanced: balanced && subtotals.assets === liabilitiesAndEquity,
          assets: { accounts: sortReport(buckets.assets), subtotal: fmt(subtotals.assets) },
          liabilities: {
            accounts: sortReport(buckets.liabilities),
            subtotal: fmt(subtotals.liabilities),
          },
          equity: {
            accounts: sortReport(buckets.equity),
            accumulated_result: { calculated: true, amount: fmt(subtotals.accumulated) },
            subtotal: fmt(equitySubtotal),
          },
          liabilities_and_equity: fmt(liabilitiesAndEquity),
          unclassified: {
            accounts: sortReport(buckets.unclassified),
            subtotal: fmt(subtotals.unclassified),
          },
        };
        return reply({ data });
      }
      if (resource === "cash-flow") {
        const from = url.searchParams.get("from") ?? "";
        const to = url.searchParams.get("to") ?? "";
        const requestedBranch = url.searchParams.get("branch_id");
        if (!from || !to || from > to) return failure(422, "validation_failed");
        if (ownBranch !== null && requestedBranch && requestedBranch !== ownBranch) {
          return failure(403, "access_denied");
        }
        const effectiveBranch = ownBranch ?? (requestedBranch || null);
        const entriesInScope = state.entries.filter(
          (entry) =>
            entry.entry_date <= to &&
            (effectiveBranch === null || entry.branch_id === effectiveBranch),
        );
        const origNetCash = new Map<string, bigint>();
        for (const entry of state.entries) {
          let net = 0n;
          for (const line of entry.lines) {
            if (resolveType(line.account) === "asset_cash") {
              net += toCents(line.debit) - toCents(line.credit);
            }
          }
          origNetCash.set(entry.id, net);
        }

        const reasonOrder: FinanceCashFlowReason["reason"][] = [
          "customer_receipts",
          "supplier_payments",
          "expenses",
          "cash_differences",
          "other",
        ];
        const reasons: Record<
          FinanceCashFlowReason["reason"],
          { inflows: bigint; outflows: bigint }
        > = {
          customer_receipts: { inflows: 0n, outflows: 0n },
          supplier_payments: { inflows: 0n, outflows: 0n },
          expenses: { inflows: 0n, outflows: 0n },
          cash_differences: { inflows: 0n, outflows: 0n },
          other: { inflows: 0n, outflows: 0n },
        };
        const boxes = new Map<
          string,
          {
            branch_id: string;
            type: "cash" | "bank";
            currency: "DOP" | "USD";
            openingCur: bigint;
            inflowsCur: bigint;
            outflowsCur: bigint;
            transfersCur: bigint;
            closingCur: bigint;
            openingDop: bigint;
            inflowsDop: bigint;
            outflowsDop: bigint;
            transfersDop: bigint;
            closingDop: bigint;
          }
        >();
        let sumOpening = 0n;
        let sumInflows = 0n;
        let sumOutflows = 0n;
        let sumTransfers = 0n;
        let sumClosing = 0n;

        for (const entry of entriesInScope) {
          const cashLines = entry.lines.filter(
            (line) => resolveType(line.account) === "asset_cash",
          );
          if (cashLines.length === 0) continue;
          const nonCashLines = entry.lines.filter(
            (line) => resolveType(line.account) !== "asset_cash",
          );
          const reversesId = reversals[entry.id];
          const origNet = reversesId ? (origNetCash.get(reversesId) ?? 0n) : 0n;

          for (const line of cashLines) {
            const role = line.account.role ?? "";
            const isBox = ["cash_dop", "cash_usd", "bank_dop", "bank_usd"].includes(role);
            const netDop = toCents(line.debit) - toCents(line.credit);
            const netCur = toCents(line.amount);
            const key = `${entry.branch_id ?? ""}|${role}`;
            const [boxType, boxCurUpper] = role.split("_");
            const box = isBox
              ? (boxes.get(key) ?? {
                  branch_id: entry.branch_id ?? "",
                  type: boxType as "cash" | "bank",
                  currency: boxCurUpper.toUpperCase() as "DOP" | "USD",
                  openingCur: 0n,
                  inflowsCur: 0n,
                  outflowsCur: 0n,
                  transfersCur: 0n,
                  closingCur: 0n,
                  openingDop: 0n,
                  inflowsDop: 0n,
                  outflowsDop: 0n,
                  transfersDop: 0n,
                  closingDop: 0n,
                })
              : null;
            if (entry.entry_date < from) {
              sumOpening += netDop;
              if (box) {
                box.openingCur += netCur;
                box.openingDop += netDop;
              }
            } else if (nonCashLines.length === 0) {
              sumTransfers += netDop;
              if (box) {
                box.transfersCur += netCur;
                box.transfersDop += netDop;
              }
            } else if (reversesId && origNet > 0n) {
              sumInflows += netDop;
              if (box) {
                box.inflowsCur += netCur;
                box.inflowsDop += netDop;
              }
            } else if (reversesId && origNet < 0n) {
              sumOutflows += -netDop;
              if (box) {
                box.outflowsCur += -netCur;
                box.outflowsDop += -netDop;
              }
            } else if (netDop > 0n || (netDop === 0n && netCur > 0n)) {
              sumInflows += netDop;
              if (box) {
                box.inflowsCur += netCur;
                box.inflowsDop += netDop;
              }
            } else {
              sumOutflows += -netDop;
              if (box) {
                box.outflowsCur += -netCur;
                box.outflowsDop += -netDop;
              }
            }
            sumClosing += netDop;
            if (box) {
              box.closingCur += netCur;
              box.closingDop += netDop;
              boxes.set(key, box);
            }
          }

          if (entry.entry_date >= from) {
            for (const line of nonCashLines) {
              const impact = toCents(line.credit) - toCents(line.debit);
              const role = line.account.role ?? "";
              const type = resolveType(line.account);
              const reason: FinanceCashFlowReason["reason"] =
                role === "customer_advances" || role === "receivable" || type === "asset_receivable"
                  ? "customer_receipts"
                  : role === "supplier_advances" ||
                      role === "payable" ||
                      type === "liability_payable"
                    ? "supplier_payments"
                    : type === "expense"
                      ? "expenses"
                      : role === "cash_difference"
                        ? "cash_differences"
                        : "other";
              const bucket = reasons[reason];
              if (reversesId && origNet > 0n) {
                bucket.inflows += impact;
              } else if (reversesId && origNet < 0n) {
                bucket.outflows += -impact;
              } else if (impact > 0n) {
                bucket.inflows += impact;
              } else {
                bucket.outflows += -impact;
              }
            }
          }
        }

        const reasonRows: FinanceCashFlowReason[] = reasonOrder
          .map((reason) => {
            const vals = reasons[reason];
            return {
              reason,
              inflows: fmt(vals.inflows),
              outflows: fmt(vals.outflows),
              net: fmt(vals.inflows - vals.outflows),
            };
          })
          .filter((row) => row.inflows !== "0.00" || row.outflows !== "0.00");

        const boxRows: FinanceCashFlowBox[] = [...boxes.values()]
          .filter(
            (b) =>
              b.openingCur !== 0n ||
              b.inflowsCur !== 0n ||
              b.outflowsCur !== 0n ||
              b.transfersCur !== 0n ||
              b.closingCur !== 0n,
          )
          .sort(
            (a, b) =>
              a.branch_id.localeCompare(b.branch_id) ||
              b.type.localeCompare(a.type) ||
              a.currency.localeCompare(b.currency),
          )
          .map((b) => ({
            branch_id: b.branch_id,
            type: b.type,
            currency: b.currency,
            opening_balance: fmt(b.openingCur),
            inflows: fmt(b.inflowsCur),
            outflows: fmt(b.outflowsCur),
            transfers: fmt(b.transfersCur),
            closing_balance: fmt(b.closingCur),
            book_opening_balance: fmt(b.openingDop),
            book_inflows: fmt(b.inflowsDop),
            book_outflows: fmt(b.outflowsDop),
            book_transfers: fmt(b.transfersDop),
            book_closing_balance: fmt(b.closingDop),
          }));

        const data: FinanceCashFlow = {
          from,
          to,
          branch_id: effectiveBranch,
          currency: "DOP",
          balanced:
            balanced && sumOpening + sumInflows - sumOutflows === sumClosing && sumTransfers === 0n,
          summary: {
            opening_balance: fmt(sumOpening),
            inflows: fmt(sumInflows),
            outflows: fmt(sumOutflows),
            transfers: fmt(sumTransfers),
            closing_balance: fmt(sumClosing),
          },
          reasons: reasonRows,
          boxes: boxRows,
        };
        return reply({ data });
      }
    }
    return failure(404, "not_found");
  }

  function change(path: string, body: Record<string, unknown>): Reply {
    const [resource, id, action] = path.split("/");
    const operation_id = String(body.operation_id);
    const log = { operation_id, ...actor, occurred_at };
    const fresh = (revision: number) => revision === body.expected_revision;
    const ofTreasury = treasury.change(
      resource,
      id,
      action,
      body,
      (day, currency) =>
        !monthIsOpen(day) ||
        (currency === "USD" &&
          !state.rates.some((rate) => rate.rate_date === day && rate.status === "approved")),
    );
    if (ofTreasury && "kind" in ofTreasury) {
      state.approvals.unshift(ofTreasury);
      const { requested_by_name, decided_by_name, ...request } = ofTreasury;
      return reply({ data: request });
    }
    if (ofTreasury) return ofTreasury;
    if (resource === "entries" && id === "export") {
      const from = String(body.from ?? "");
      const to = String(body.to ?? "");
      const journal = typeof body.journal === "string" ? body.journal : null;
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
      if (!from || !to || from > to || days < 1 || days > 366) {
        return failure(422, "validation_failed");
      }
      const journalNames: Record<string, string> = {
        sales: "Ventas",
        purchases: "Compras",
        general: "Diario general",
        credit_notes: "Notas de crédito",
        exchange_difference: "Diferencia de cambio",
        cash_dop: "Caja en pesos",
        cash_usd: "Caja en dólares",
        bank_dop: "Banco en pesos",
        bank_usd: "Banco en dólares",
      };
      const safe = (v: string) => (/^[=+\-@\t\r\n]/.test(v) ? `'${v}` : v);
      const cell = (v: string) => (/[,"\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
      const rowCsv = (cells: string[]) => `${cells.map(cell).join(",")}\r\n`;
      const header = rowCsv([
        "Número",
        "Fecha",
        "Diario",
        "Sucursal",
        "Descripción",
        "Código de cuenta",
        "Nombre de cuenta",
        "Etiqueta",
        "Débito",
        "Crédito",
        "Moneda",
        "Importe en su moneda",
        "Tasa",
      ]);
      const matching = state.entries
        .filter(
          (entry) =>
            (!ownBranch || entry.branch_id === ownBranch) &&
            entry.entry_date >= from &&
            entry.entry_date <= to &&
            (!journal || entry.journal === journal),
        )
        .sort(
          (a, b) => a.entry_date.localeCompare(b.entry_date) || a.number.localeCompare(b.number),
        );
      let csv = `\uFEFF${header}`;
      for (const entry of matching) {
        for (const line of entry.lines) {
          csv += rowCsv([
            safe(entry.number),
            safe(entry.entry_date),
            safe(journalNames[entry.journal] ?? entry.journal),
            safe(entry.branch_id ?? ""),
            safe(entry.description),
            safe(line.account.code ?? ""),
            safe(line.account.name),
            safe(line.label),
            line.debit,
            line.credit,
            safe(entry.currency),
            line.amount,
            entry.rate ?? "",
          ]);
        }
      }
      return reply(csv);
    }
    if (resource === "invoices" && action === "pdf") {
      return state.invoices.some((invoice) => invoice.id === id)
        ? reply("%PDF-1.7\n")
        : failure(404, "not_found");
    }
    if (resource === "credit-notes" && action === "pdf") {
      const note = state.notes.find((row) => row.id === id);
      if (!note) return failure(404, "not_found");
      return note.status === "issued" ? reply("%PDF-1.7\n") : conflict();
    }
    if (resource === "receipts") {
      if (!id) return register(body);
      const receipt = state.receipts.find((item) => item.id === id);
      if (!receipt) return failure(404, "not_found");
      if (action === "pdf") {
        return [null, receipt.branch_id].includes(ownBranch)
          ? reply("%PDF-1.7\n")
          : failure(404, "not_found");
      }
      return action === "applications" ? applyTo(receipt, body) : askReversal(receipt, body);
    }
    if (resource === "receipt-applications") {
      const application = state.applications.find((item) => item.id === id);
      return application ? askRelease(application, body) : failure(404, "not_found");
    }
    if (resource === "payment-terms") {
      if (!membership.capabilities.includes("finance.receivable") || ownBranch !== null) {
        return failure(403, "access_denied");
      }
      if (!fresh(state.paymentTerms.revision)) return conflict();
      const rawDefault = body.default_days;
      if (
        rawDefault !== null &&
        (typeof rawDefault !== "number" ||
          !Number.isInteger(rawDefault) ||
          rawDefault < 0 ||
          rawDefault > 180)
      ) {
        return failure(422, "validation_failed");
      }
      const rawAgencies = body.agencies as { agency_id: string; days: number }[] | undefined;
      if (!Array.isArray(rawAgencies)) return failure(422, "validation_failed");
      const previousByAgency = new Map(
        state.paymentTerms.agencies.map((item) => [item.agency_id, item.days]),
      );
      const nextAgencies: FinancePaymentTermAgency[] = [];
      for (const item of rawAgencies) {
        const known = [SOL, MAR].find((agency) => agency.agency_id === item.agency_id);
        const isDeactivated = deactivatedAgencies.includes(item.agency_id);
        if (!known && !isDeactivated && !previousByAgency.has(item.agency_id)) {
          return failure(404, "not_found");
        }
        if (
          typeof item.days !== "number" ||
          !Number.isInteger(item.days) ||
          item.days < 0 ||
          item.days > 180
        ) {
          return failure(422, "validation_failed");
        }
        if (isDeactivated && previousByAgency.get(item.agency_id) !== item.days) {
          return failure(422, "validation_failed");
        }
        nextAgencies.push({
          agency_id: item.agency_id,
          agency_name: known?.agency_name ?? "Agencia Inactiva Sintética",
          days: item.days,
        });
      }
      nextAgencies.sort((a, b) => a.agency_id.localeCompare(b.agency_id));
      const beforeSnapshot = {
        revision: state.paymentTerms.revision,
        default_days: state.paymentTerms.default_days,
        agencies: state.paymentTerms.agencies,
      };
      const nextRevision = state.paymentTerms.revision + 1;
      const savedTerms: FinancePaymentTerms = {
        revision: nextRevision,
        default_days: rawDefault,
        agencies: nextAgencies,
        saved_at: occurred_at,
      };
      state.paymentTerms = savedTerms;
      history.paymentTerms.unshift({
        operation_id,
        actor_user_id: actor.actor_user_id,
        actor_name: actor.actor_name,
        before: state.paymentTerms.revision === 1 ? null : beforeSnapshot,
        after: {
          revision: savedTerms.revision,
          default_days: savedTerms.default_days,
          agencies: savedTerms.agencies,
        },
        occurred_at,
      });
      return reply({ data: savedTerms });
    }
    if (resource === "invoices") return issue(body);
    if (resource === "credit-notes") return requestNote(body);
    if (resource === "exchange-rates") {
      const [units, decimals = ""] = String(body.rate ?? "").split(".");
      const stored = `${units}.${decimals.padEnd(8, "0")}`;
      if (!id) {
        const rate_date = String(body.rate_date);
        if (state.rates.some((rate) => rate.rate_date === rate_date)) return conflict();
        const after = exchangeRate({ id: operation_id, rate_date, rate: stored });
        state.rates.push(after);
        history.rates.unshift({ ...log, action: "proposed", before: null, after });
        return reply({ data: after });
      }
      const before = state.rates.find((rate) => rate.id === id);
      if (!before) return failure(404, "not_found");
      const approving = action === "approval";
      const used = state.entries.some((entry) => entry.rate_id === id);
      if (!fresh(before.revision) || used || (approving && before.status !== "proposed")) {
        return conflict();
      }
      const after: FinanceExchangeRate = replace(state.rates, {
        ...before,
        rate: approving ? before.rate : stored,
        status: approving ? "approved" : "proposed",
        revision: before.revision + 1,
      });
      history.rates.unshift({ ...log, action: approving ? "approved" : "revised", before, after });
      return reply({ data: after });
    }
    if (resource === "periods") {
      if (!id) {
        const month = String(body.month);
        if (state.periods.some((period) => period.month === month)) return conflict();
        const after: FinancePeriod = { id: operation_id, month, status: "open", revision: 1 };
        state.periods.push(after);
        history.periods.unshift({ ...log, action: "opened", before: null, after });
        return reply({ data: after });
      }
      const before = state.periods.find((period) => period.id === id);
      if (!before) return failure(404, "not_found");
      if (!fresh(before.revision) || before.status !== (action === "closure" ? "open" : "closed")) {
        return conflict();
      }
      if (action === "closure") {
        const after: FinancePeriod = replace(state.periods, {
          ...before,
          status: "closed",
          revision: before.revision + 1,
        });
        history.periods.unshift({ ...log, action: "closed", before, after });
        return reply({ data: after });
      }
      if (state.approvals.some((item) => item.subject_id === id && item.status === "pending")) {
        return conflict();
      }
      const request: FinanceApprovalListItem = {
        ...octoberRequest,
        id: operation_id,
        subject_id: id,
        subject_revision: before.revision,
        subject: before.month,
        reason: String(body.reason),
        requested_by_user_id: userId,
        requested_at: occurred_at,
      };
      state.approvals.unshift(request);
      return reply({ data: request });
    }
    if (resource === "approvals") {
      const before = state.approvals.find((item) => item.id === id);
      if (!before) return failure(404, "not_found");
      if (before.requested_by_user_id === userId) return failure(403, "access_denied");
      const period = state.periods.find((item) => item.id === before.subject_id);
      const approving = body.decision === "approved";
      const note = state.notes.find((item) => item.id === before.subject_id);
      const receipt = state.receipts.find((item) => item.id === before.subject_id);
      const application = state.applications.find((item) => item.id === before.subject_id);
      const pendingNow = fresh(before.revision) && before.status === "pending";
      const applies =
        !pendingNow ||
        !treasury.handles(before.kind) ||
        treasury.decide(before, approving, monthIsOpen(TODAY));
      const stale = treasury.handles(before.kind)
        ? !applies
        : application
          ? application.revision !== before.subject_revision
          : receipt
            ? receipt.revision !== before.subject_revision || !monthIsOpen(TODAY)
            : note
              ? obstaclesOf(note).length > 0
              : period?.status !== "closed" || period.revision !== before.subject_revision;
      if (!pendingNow || (approving && stale)) {
        return conflict();
      }
      if (note) decideNote(note, approving);
      if (receipt) decideReversal(receipt, approving);
      if (application) decideRelease(application, approving);
      if (approving && period) {
        replace(state.periods, { ...period, status: "open", revision: period.revision + 1 });
      }
      const after = replace(state.approvals, {
        ...before,
        status: approving ? "approved" : "rejected",
        decided_by_user_id: userId,
        decided_by_name: "Marta Sintética",
        decided_at: occurred_at,
        revision: before.revision + 1,
      });
      return reply({ data: after });
    }
    return failure(404, "not_found");
  }

  return {
    state,
    treasury: treasury.state,
    requests,
    writes,
    /** The next write meets this first. `lose-reply` applies it and answers with a server failure. */
    beforeNextWrite(interceptor: (typeof interceptors)[number]) {
      interceptors.push(interceptor);
    },
    handle(method: string, url: URL, body: unknown): Reply {
      const path = url.pathname.replace("/api/apollo/v1/", "");
      if (path === "session") {
        return reply({ data: { authenticated: true, csrf_token: "synthetic-csrf-1" } });
      }
      if (path === "identity") {
        return reply({
          data: { user_id: userId, operator_id: "alcega-rd", memberships: [membership] },
        });
      }
      if (path === "identity/context") return reply({ data: membership });
      if (path === "parties/agencies") {
        return page(
          url,
          [SOL, MAR].map(({ agency_id, agency_name }) => ({
            id: agency_id,
            name: agency_name,
            active: true,
            partner_status: "available",
            available: true,
          })),
        );
      }
      const resource = path.replace("finance/", "");
      requests.push({ method, path: resource, search: url.search });
      if (method === "GET") return read(resource, url);
      if (resource === "invoices/preview") {
        const proposal = preview(body as Record<string, unknown>);
        return "status" in proposal ? proposal : reply({ data: proposal });
      }

      const write = { method, path: resource, body: body as Record<string, unknown> };
      writes.push(write);
      const outcome = interceptors.shift()?.(write);
      if (outcome && outcome !== "lose-reply") return outcome;
      const id = String(write.body.operation_id);
      const fingerprint = JSON.stringify([resource, write.body]);
      const previous = applied.get(id);
      const result = previous
        ? previous.fingerprint === fingerprint
          ? reply(previous.result)
          : conflict()
        : change(resource, write.body);
      if (result.status === 200) applied.set(id, { fingerprint, result: result.body });
      return outcome === "lose-reply" ? failure(503, "service_unavailable") : result;
    },
  };
}

export type FinanceBackend = ReturnType<typeof createFinanceBackend>;
export { failure as financeFailure };
