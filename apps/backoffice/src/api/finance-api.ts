import { es } from "../i18n/es";
import type { Membership } from "./identity-response";
import {
  type PlatformFetchResult,
  requireMembershipHeader,
  requireWriteHeaders,
  runPlatformCall,
} from "./platform-call";
import { createPlatformClient } from "./platform-client";
import type { components, operations } from "./platform-v1.generated";

type Schemas = components["schemas"];
export type FinanceExchangeRate = Schemas["FinanceExchangeRate"];
export type FinanceExchangeRateChange = Schemas["FinanceExchangeRateChange"];
export type FinancePeriod = Schemas["FinancePeriod"];
export type FinancePeriodChange = Schemas["FinancePeriodChange"];
export type FinanceApprovalRequest = Schemas["FinanceApprovalRequest"];
export type FinanceApprovalListItem = Schemas["FinanceApprovalListItem"];
export type FinanceEntry = Schemas["FinanceEntry"];
export type FinanceTrialBalance = Schemas["FinanceTrialBalance"];
export type FinanceTrialBalanceRow = Schemas["FinanceTrialBalanceRow"];
export type FinanceTrialBalanceTotals = Schemas["FinanceTrialBalanceTotals"];
export type FinanceReportAccount = Schemas["FinanceReportAccount"];
export type FinanceReportSection = Schemas["FinanceReportSection"];
export type FinanceIncomeStatement = Schemas["FinanceIncomeStatement"];
export type FinanceBalanceSheet = Schemas["FinanceBalanceSheet"];
export type FinanceBalanceSheetEquity = Schemas["FinanceBalanceSheetEquity"];
export type FinanceCashFlow = Schemas["FinanceCashFlow"];
export type FinanceCashFlowSummary = Schemas["FinanceCashFlowSummary"];
export type FinanceCashFlowReason = Schemas["FinanceCashFlowReason"];
export type FinanceCashFlowBox = Schemas["FinanceCashFlowBox"];
export type FinanceEntriesExportRequest = Schemas["FinanceEntriesExportRequest"];
export type FinanceBillableService = Schemas["FinanceBillableService"];
export type FinanceExcludedService = Schemas["FinanceExcludedService"];
export type FinanceInvoiceRequest = Schemas["FinanceInvoicePreviewRequest"];
export type FinanceInvoicePreview = Schemas["FinanceInvoicePreview"];
export type FinanceInvoiceLine = Schemas["FinanceInvoiceLine"];
export type FinanceInvoice = Schemas["FinanceInvoice"];
export type FinanceInvoiceListItem = Schemas["FinanceInvoiceListItem"];
export type FinanceInvoiceDetail = Schemas["FinanceInvoiceDetail"];
export type FinanceInvoiceException = Schemas["FinanceInvoiceException"];
export type FinanceCreditNote = Schemas["FinanceCreditNote"];
export type FinanceCreditNoteListItem = Schemas["FinanceCreditNoteListItem"];
export type FinanceCreditNoteDetail = Schemas["FinanceCreditNoteDetail"];

export type FinancePayableService = Schemas["FinancePayableService"];
export type FinanceSupplierInvoiceRequest = Schemas["FinanceSupplierInvoiceCreate"];
export type FinanceSupplierInvoice = Schemas["FinanceSupplierInvoice"];
export type FinanceSupplierInvoiceDetail = Schemas["FinanceSupplierInvoiceDetail"];
export type FinanceSupplierInvoiceItem = Schemas["FinanceSupplierInvoiceListItem"];
export type FinanceSupplierInvoiceException = Schemas["FinanceSupplierInvoiceException"];
export type FinanceSupplierInvoiceBalance = Schemas["FinanceSupplierInvoiceBalance"];
export type FinanceSupplierPaymentRequest = Schemas["FinanceSupplierPaymentCreate"];
export type FinanceSupplierPayment = Schemas["FinanceSupplierPayment"];
export type FinanceSupplierPaymentItem = Schemas["FinanceSupplierPaymentListItem"];
export type FinanceSupplierPaymentDetail = Schemas["FinanceSupplierPaymentDetail"];
export type FinanceSupplierAllocation = Schemas["FinanceSupplierAllocation"];
export type FinanceSupplierApplication = Schemas["FinanceSupplierApplication"];
export type FinanceSupplierAdvance = Schemas["FinanceSupplierAdvance"];
export type FinanceSupplierAdvanceItem = Schemas["FinanceSupplierAdvanceItem"];
export type FinanceSupplierAdvancePage = Schemas["FinanceSupplierAdvancePage"];
export type FinancePayablesAgingRow = Schemas["FinancePayablesAgingRow"];
export type FinanceSupplierStatementMovement = Schemas["FinanceSupplierStatementMovement"];

export type FinanceReceipt = Schemas["FinanceReceiptDetail"];

export type FinanceReceiptRequest = Schemas["FinanceReceiptRequest"];
export type FinanceDeposit = Schemas["FinanceDepositDetail"];
export type FinanceDepositRequest = Schemas["FinanceDepositCreate"];
export type FinanceExpense = Schemas["FinanceExpenseDetail"];
export type FinanceExpenseRequest = Schemas["FinanceExpenseCreate"];
export type FinanceExpenseCategory = FinanceExpense["category"];
export type FinanceExpenseFilter = {
  from?: string;
  to?: string;
  branch_id?: string;
  currency?: FinanceExpense["currency"];
  method?: FinanceExpense["method"];
  category?: FinanceExpenseCategory;
  without_receipt?: "true" | "false";
  status?: FinanceExpense["status"];
  page?: number;
};
export type FinanceCashClosing = Schemas["FinanceCashClosingDetail"];
export type FinanceCashClosingRequest = Schemas["FinanceCashClosingCreate"];
export type FinanceTreasuryBox = Schemas["FinanceTreasuryBox"];
export type FinanceTreasuryMovement = Schemas["FinanceTreasuryMovement"];
export type FinanceTreasuryRequest = Schemas["FinanceTreasuryRequest"];
export type FinanceReconciliation = Schemas["FinanceBankReconciliationDetail"];
export type FinanceReconciliationRevision = Schemas["FinanceBankReconciliationRevision"];
/** One cash box or one bank: each branch has both in each currency. */
export type FinanceBoxId = Pick<FinanceTreasuryBox, "branch_id" | "type" | "currency">;
export type FinanceTreasuryFilter<TStatus extends string> = {
  from?: string;
  to?: string;
  branch_id?: string;
  currency?: FinanceTreasuryBox["currency"];
  status?: TStatus;
  page?: number;
};
export type FinanceDirectSale = Schemas["FinanceDirectSaleResponse"]["data"];

export type FinanceApplication = Schemas["FinanceReceiptApplicationItem"];
export type FinanceInvoiceBalance = Schemas["FinanceInvoiceBalance"];
export type FinanceStatementMovement = Schemas["FinanceStatementMovement"];
export type FinanceAgingRow = Schemas["FinanceAgingRow"];
export type FinanceAgingTotal = Schemas["FinanceAgingTotal"];
export type FinancePayablesAgingTotal = Schemas["FinancePayablesAgingTotal"];
export type FinancePaymentTermAgency = Schemas["FinancePaymentTermAgency"];
export type FinancePaymentTerms = Schemas["FinancePaymentTerms"];
export type FinancePaymentTermsInput = Schemas["FinancePaymentTermsInput"];
export type FinancePaymentTermsChange = Schemas["FinancePaymentTermsChange"];
/** An agency, or the reservation of a direct sale. */
export type FinanceCustomerFilter = { agency_id?: string; reservation_id?: string };

export type FinanceReceiptFilter = {
  from?: string;
  to?: string;
  agency_id?: string;
  reservation_id?: string;
  branch_id?: string;
  method?: FinanceReceipt["method"];
  unapplied?: "true" | "false";
  currency?: FinanceReceipt["currency"];
  status?: FinanceReceipt["status"];
  page?: number;
};
export type FinanceRateFilter = {
  from?: string;
  to?: string;
  status?: FinanceExchangeRate["status"];
  page?: number;
};
export type FinanceBillableFilter = {
  fortnight_start: string;
  agency_id?: string;
  customer?: "direct";
  page?: number;
};
export type FinanceInvoiceFilter = {
  from?: string;
  to?: string;
  agency_id?: string;
  currency?: FinanceInvoice["currency"];
  page?: number;
};
export type FinanceEntryFilter = { from?: string; to?: string; journal?: string; page?: number };

const errors = es.finance.errors;

/** Leaves out empty filters and the first page, which the contract treats as the default. */
function query<T extends { page?: number }>(filters: T): T {
  return Object.fromEntries(
    Object.entries(filters).filter(([key, value]) => value && !(key === "page" && value === 1)),
  ) as T;
}

async function data<T>(
  operation: (signal: AbortSignal) => Promise<PlatformFetchResult>,
  fallback: string,
  signal?: AbortSignal,
): Promise<T> {
  return (await runPlatformCall<{ readonly data: T }>(operation, fallback, signal)).data;
}

export function createFinanceApi(
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
  transport: typeof fetch = fetch,
) {
  const client = createPlatformClient(origin, transport);

  return {
    listExchangeRates(actor: Membership, filters: FinanceRateFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceExchangeRatePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/exchange-rates", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getExchangeRate(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceExchangeRate>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/exchange-rates/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    proposeExchangeRate(
      actor: Membership,
      csrf: string,
      body: Schemas["FinanceExchangeRateCreate"],
    ) {
      return data<FinanceExchangeRate>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/exchange-rates", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    reviseExchangeRate(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceExchangeRateRevision"],
    ) {
      return data<FinanceExchangeRate>(
        (signal) =>
          client.PATCH("/api/apollo/v1/finance/exchange-rates/{id}", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    approveExchangeRate(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceApproval"],
    ) {
      return data<FinanceExchangeRate>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/exchange-rates/{id}/approval", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    getExchangeRateHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceExchangeRateHistoryPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/exchange-rates/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: query({ page }),
            },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listPeriods(
      actor: Membership,
      filters: { status?: FinancePeriod["status"]; page?: number } = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinancePeriodPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/periods", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    openPeriod(actor: Membership, csrf: string, body: Schemas["FinancePeriodOpen"]) {
      return data<FinancePeriod>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/periods", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    closePeriod(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinancePeriodClosure"],
    ) {
      return data<FinancePeriod>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/periods/{id}/closure", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    requestPeriodReopening(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/periods/{id}/reopening", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    getPeriodHistory(actor: Membership, id: string, page = 1, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinancePeriodHistoryPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/periods/{id}/history", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: query({ page }),
            },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listApprovals(
      actor: Membership,
      filters: { status?: FinanceApprovalRequest["status"]; page?: number } = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceApprovalPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/approvals", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    decideApproval(actor: Membership, csrf: string, id: string, body: Schemas["FinanceDecision"]) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/approvals/{id}/decision", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listBillableServices(actor: Membership, filters: FinanceBillableFilter, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceBillableServicePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/billable-services", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    /** It saves nothing, so it is safe to repeat. */
    previewInvoice(
      actor: Membership,
      csrf: string,
      body: FinanceInvoiceRequest,
      signal?: AbortSignal,
    ) {
      return data<FinanceInvoicePreview>(
        (bounded) =>
          client.POST("/api/apollo/v1/finance/invoices/preview", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    issueInvoice(actor: Membership, csrf: string, body: Schemas["FinanceInvoiceIssue"]) {
      return data<FinanceInvoice>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/invoices", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listInvoices(actor: Membership, filters: FinanceInvoiceFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceInvoicePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/invoices", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getInvoice(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceInvoiceDetail>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/invoices/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    downloadInvoice(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceInvoiceDownload"],
    ) {
      return runPlatformCall<Blob>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/invoices/{id}/pdf", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            parseAs: "blob",
            signal,
          }),
        errors.downloadInvoice,
        undefined,
        "application/pdf",
      );
    },

    downloadCreditNote(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceInvoiceDownload"],
    ) {
      return runPlatformCall<Blob>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/credit-notes/{id}/pdf", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            parseAs: "blob",
            signal,
          }),
        errors.downloadCreditNote,
        undefined,
        "application/pdf",
      );
    },

    downloadReceipt(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceInvoiceDownload"],
    ) {
      return runPlatformCall<Blob>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/receipts/{id}/pdf", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            parseAs: "blob",
            signal,
          }),
        errors.downloadReceipt,
        undefined,
        "application/pdf",
      );
    },

    /** Invoiced services whose reservation says something else today. */
    listInvoiceExceptions(actor: Membership, page = 1, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceInvoiceExceptionPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/invoices/exceptions", {
            params: { header: requireMembershipHeader(actor), query: query({ page }) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listCreditNotes(
      actor: Membership,
      filters: { status?: FinanceCreditNote["status"]; invoice_id?: string; page?: number } = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceCreditNotePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/credit-notes", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getCreditNote(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceCreditNoteDetail>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/credit-notes/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    /** Only asks for it: another person decides through its approval. */
    requestCreditNote(actor: Membership, csrf: string, body: Schemas["FinanceCreditNoteRequest"]) {
      return data<FinanceCreditNote>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/credit-notes", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listPayableServices(
      actor: Membership,
      filters: operations["listFinancePayableServices"]["parameters"]["query"],
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinancePayableServicePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/payable-services", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listSupplierInvoices(
      actor: Membership,
      filters: operations["listFinanceSupplierInvoices"]["parameters"]["query"] = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceSupplierInvoicePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-invoices", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listSupplierInvoiceExceptions(
      actor: Membership,
      filters: operations["listFinanceSupplierInvoiceExceptions"]["parameters"]["query"],
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceSupplierInvoiceExceptionPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-invoices/exceptions", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getSupplierInvoice(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceSupplierInvoiceDetail>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-invoices/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    registerSupplierInvoice(actor: Membership, csrf: string, body: FinanceSupplierInvoiceRequest) {
      return data<FinanceSupplierInvoice>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/supplier-invoices", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    requestSupplierInvoiceVoid(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/supplier-invoices/{id}/void", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listSupplierInvoiceBalances(
      actor: Membership,
      filters: operations["listFinanceSupplierInvoiceBalances"]["parameters"]["query"] = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceSupplierInvoiceBalancePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-invoice-balances", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listSupplierPayments(
      actor: Membership,
      filters: operations["listFinanceSupplierPayments"]["parameters"]["query"] = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceSupplierPaymentPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-payments", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getSupplierPayment(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceSupplierPaymentDetail>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-payments/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    registerSupplierPayment(actor: Membership, csrf: string, body: FinanceSupplierPaymentRequest) {
      return data<FinanceSupplierPayment>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/supplier-payments", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    requestSupplierPaymentReversal(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/supplier-payments/{id}/reversal", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    applySupplierAdvance(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceApplicationRequest"],
    ) {
      return data<FinanceSupplierAdvance>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/supplier-payments/{id}/applications", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listSupplierApplications(
      actor: Membership,
      filters: { payment_id?: string; invoice_id?: string; page?: number },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<FinanceSupplierAdvancePage>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-applications", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    requestSupplierApplicationRelease(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/supplier-applications/{id}/release", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    getPendingCashPayments(
      actor: Membership,
      filters: operations["getFinancePendingCashPayments"]["parameters"]["query"],
      signal?: AbortSignal,
    ) {
      return data<Schemas["FinancePendingCashResponse"]["data"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-payments/pending-cash", {
            params: { header: requireMembershipHeader(actor), query: filters },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getSupplierApplications(actor: Membership, approvalId: string, signal?: AbortSignal) {
      return data<readonly FinanceSupplierApplication[]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/approvals/{id}/supplier-applications", {
            params: { header: requireMembershipHeader(actor), path: { id: approvalId } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listReceipts(actor: Membership, filters: FinanceReceiptFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceReceiptPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/receipts", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getReceipt(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceReceipt>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/receipts/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    /** Branches with a cash box and a bank where this person may register. */
    listReceiptBranches(actor: Membership, signal?: AbortSignal) {
      return data<Schemas["FinanceReceiptBranchesResponse"]["data"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/receipt-branches", {
            params: { header: requireMembershipHeader(actor) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    findDirectSale(actor: Membership, code: string, signal?: AbortSignal) {
      return data<FinanceDirectSale>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/direct-sales", {
            params: { header: requireMembershipHeader(actor), query: { code } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    registerReceipt(actor: Membership, csrf: string, body: FinanceReceiptRequest) {
      return data<Schemas["FinanceReceipt"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/receipts", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    /** Only asks for it: another person decides through its approval. */
    requestReceiptReversal(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/receipts/{id}/reversal", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    applyReceipt(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceApplicationRequest"],
    ) {
      return data<Schemas["FinanceReceiptApplication"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/receipts/{id}/applications", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listApplications(
      actor: Membership,
      filters: { receipt_id?: string; invoice_id?: string; page?: number },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceReceiptApplicationPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/receipt-applications", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    /** Only asks for it: another person decides through its approval. */
    requestApplicationRelease(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/receipt-applications/{id}/release", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    /** The balance of a cash box is the one of its last closed day: whoever counts it must not know more. */
    listTreasuryBoxes(actor: Membership, signal?: AbortSignal) {
      return data<readonly FinanceTreasuryBox[]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/treasury-boxes", {
            params: { header: requireMembershipHeader(actor) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listTreasuryMovements(
      actor: Membership,
      filters: FinanceBoxId & { from?: string; to?: string; page?: number },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceTreasuryMovementPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/treasury-movements", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listDeposits(
      actor: Membership,
      filters: FinanceTreasuryFilter<FinanceDeposit["status"]> = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceDepositPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/deposits", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getDeposit(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceDeposit>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/deposits/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    registerDeposit(actor: Membership, csrf: string, body: FinanceDepositRequest) {
      return data<Schemas["FinanceDeposit"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/deposits", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    /** Only asks for it: another person decides through its approval. */
    requestDepositReversal(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/deposits/{id}/reversal", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    findExpenseReservation(actor: Membership, code: string, signal?: AbortSignal) {
      return data<FinanceDirectSale>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/reservations", {
            params: { header: requireMembershipHeader(actor), query: { code } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listExpenses(actor: Membership, filters: FinanceExpenseFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceExpensePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/expenses", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getExpense(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceExpense>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/expenses/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    registerExpense(actor: Membership, csrf: string, body: FinanceExpenseRequest) {
      return data<Schemas["FinanceExpense"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/expenses", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    requestExpenseVoid(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/expenses/{id}/void", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listCashClosings(
      actor: Membership,
      filters: FinanceTreasuryFilter<FinanceCashClosing["status"]> = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceCashClosingPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/cash-closings", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getCashClosing(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceCashClosing>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/cash-closings/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    closeCashBox(actor: Membership, csrf: string, body: FinanceCashClosingRequest) {
      return data<Schemas["FinanceCashClosing"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/cash-closings", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    /** Why the count did not match. Another person decides through its approval if it is posted. */
    explainCashDifference(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/cash-closings/{id}/difference", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    /** Only asks for it: another person decides through its approval. */
    requestCashReopening(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/cash-closings/{id}/reopening", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listReconciliations(
      actor: Membership,
      filters: FinanceTreasuryFilter<FinanceReconciliation["status"]> = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceBankReconciliationPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/bank-reconciliations", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getReconciliation(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceReconciliation>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/bank-reconciliations/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listReconciliationMovements(
      actor: Membership,
      id: string,
      filters: { state: "marked" | "in_transit"; page?: number },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceTreasuryMovementPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/bank-reconciliations/{id}/movements", {
            params: {
              header: requireMembershipHeader(actor),
              path: { id },
              query: query(filters),
            },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    openReconciliation(
      actor: Membership,
      csrf: string,
      body: Schemas["FinanceBankReconciliationCreate"],
    ) {
      return data<Schemas["FinanceBankReconciliation"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/bank-reconciliations", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    reviseReconciliation(
      actor: Membership,
      csrf: string,
      id: string,
      body: FinanceReconciliationRevision,
    ) {
      return data<Schemas["FinanceBankReconciliation"]>(
        (signal) =>
          client.PATCH("/api/apollo/v1/finance/bank-reconciliations/{id}", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    closeReconciliation(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceBankReconciliationCommand"],
    ) {
      return data<Schemas["FinanceBankReconciliation"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/bank-reconciliations/{id}/closure", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    discardReconciliation(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceBankReconciliationCommand"],
    ) {
      return data<Schemas["FinanceBankReconciliation"]>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/bank-reconciliations/{id}/discard", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    /** Only asks for it: another person decides through its approval. */
    requestBankReopening(
      actor: Membership,
      csrf: string,
      id: string,
      body: Schemas["FinanceReopeningRequest"],
    ) {
      return data<FinanceApprovalRequest>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/bank-reconciliations/{id}/reopening", {
            params: { header: requireWriteHeaders(actor, csrf), path: { id } },
            body,
            signal,
          }),
        errors.write,
      );
    },

    listInvoiceBalances(
      actor: Membership,
      filters: FinanceCustomerFilter & {
        invoice_id?: string;
        currency?: "DOP" | "USD";
        status?: FinanceInvoiceBalance["status"];
        overdue?: "true" | "false";
        page?: number;
      },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceInvoiceBalancePage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/invoice-balances", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getCustomerStatement(
      actor: Membership,
      filters: FinanceCustomerFilter & {
        currency: "DOP" | "USD";
        from?: string;
        to?: string;
        page?: number;
      },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceStatementPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/customer-statement", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getReceivablesAging(
      actor: Membership,
      filters: FinanceCustomerFilter & { currency?: "DOP" | "USD"; page?: number },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceAgingPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/receivables-aging", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getPayablesAging(
      actor: Membership,
      filters: { supplier_id?: string; currency?: "DOP" | "USD"; page?: number } = {},
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinancePayablesAgingPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/payables-aging", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getSupplierStatement(
      actor: Membership,
      filters: {
        supplier_id: string;
        currency: "DOP" | "USD";
        from?: string;
        to?: string;
        page?: number;
      },
      signal?: AbortSignal,
    ) {
      return runPlatformCall<Schemas["FinanceSupplierStatementPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/supplier-statement", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getEntry(actor: Membership, id: string, signal?: AbortSignal) {
      return data<FinanceEntry>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/entries/{id}", {
            params: { header: requireMembershipHeader(actor), path: { id } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    listEntries(actor: Membership, filters: FinanceEntryFilter = {}, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinanceEntryPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/entries", {
            params: { header: requireMembershipHeader(actor), query: query(filters) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getTrialBalance(
      actor: Membership,
      filters: { from: string; to: string },
      signal?: AbortSignal,
    ) {
      return data<FinanceTrialBalance>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/trial-balance", {
            params: { header: requireMembershipHeader(actor), query: filters },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getIncomeStatement(
      actor: Membership,
      filters: { from: string; to: string },
      signal?: AbortSignal,
    ) {
      return data<FinanceIncomeStatement>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/income-statement", {
            params: { header: requireMembershipHeader(actor), query: filters },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getBalanceSheet(actor: Membership, filters: { as_of: string }, signal?: AbortSignal) {
      return data<FinanceBalanceSheet>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/balance-sheet", {
            params: { header: requireMembershipHeader(actor), query: filters },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getCashFlow(
      actor: Membership,
      filters: { from: string; to: string; branch_id?: string },
      signal?: AbortSignal,
    ) {
      return data<FinanceCashFlow>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/cash-flow", {
            params: {
              header: requireMembershipHeader(actor),
              query: {
                from: filters.from,
                to: filters.to,
                ...(filters.branch_id ? { branch_id: filters.branch_id } : {}),
              },
            },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    getPaymentTerms(actor: Membership, signal?: AbortSignal) {
      return data<FinancePaymentTerms>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/payment-terms", {
            params: { header: requireMembershipHeader(actor) },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    savePaymentTerms(actor: Membership, csrf: string, body: FinancePaymentTermsInput) {
      return data<FinancePaymentTerms>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/payment-terms", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            signal,
          }),
        errors.write,
      );
    },

    getPaymentTermsHistory(actor: Membership, page = 1, signal?: AbortSignal) {
      return runPlatformCall<Schemas["FinancePaymentTermsHistoryPage"]>(
        (bounded) =>
          client.GET("/api/apollo/v1/finance/payment-terms/history", {
            params: { header: requireMembershipHeader(actor), query: { page } },
            signal: bounded,
          }),
        errors.read,
        signal,
      );
    },

    exportEntries(actor: Membership, csrf: string, body: FinanceEntriesExportRequest) {
      return runPlatformCall<Blob>(
        (signal) =>
          client.POST("/api/apollo/v1/finance/entries/export", {
            params: { header: requireWriteHeaders(actor, csrf) },
            body,
            parseAs: "blob",
            signal,
          }),
        errors.exportEntries,
        undefined,
        "text/csv",
      );
    },
  };
}

export type FinanceApi = ReturnType<typeof createFinanceApi>;
