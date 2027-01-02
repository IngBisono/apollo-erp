<?php

declare(strict_types=1);

namespace Apollo\Finance;

use Apollo\Finance\Application\ApplicationRelease;
use Apollo\Finance\Application\ApplicationStore;
use Apollo\Finance\Application\Approvals;
use Apollo\Finance\Application\ApprovalStore;
use Apollo\Finance\Application\BankReconciliationStore;
use Apollo\Finance\Application\BankReopening;
use Apollo\Finance\Application\BoxStore;
use Apollo\Finance\Application\CashClosingStore;
use Apollo\Finance\Application\CashDifference;
use Apollo\Finance\Application\CashReopening;
use Apollo\Finance\Application\CreditNoteApproval;
use Apollo\Finance\Application\CreditNoteDocuments;
use Apollo\Finance\Application\CreditNoteStore;
use Apollo\Finance\Application\DepositReversal;
use Apollo\Finance\Application\DepositStore;
use Apollo\Finance\Application\DocumentStore;
use Apollo\Finance\Application\EntryStore;
use Apollo\Finance\Application\ExchangeRateStore;
use Apollo\Finance\Application\ExpenseStore;
use Apollo\Finance\Application\ExpenseVoid;
use Apollo\Finance\Application\InvoiceDocuments;
use Apollo\Finance\Application\InvoiceRenderer;
use Apollo\Finance\Application\InvoiceStore;
use Apollo\Finance\Application\Ledger;
use Apollo\Finance\Application\OperationLog;
use Apollo\Finance\Application\PayableStore;
use Apollo\Finance\Application\PaymentTermStore;
use Apollo\Finance\Application\Periods;
use Apollo\Finance\Application\PeriodStore;
use Apollo\Finance\Application\ReceiptDocuments;
use Apollo\Finance\Application\ReceiptReversal;
use Apollo\Finance\Application\ReceiptStore;
use Apollo\Finance\Application\ReceivableStore;
use Apollo\Finance\Application\SupplierApplicationRelease;
use Apollo\Finance\Application\SupplierInvoiceApproval;
use Apollo\Finance\Application\SupplierInvoiceStore;
use Apollo\Finance\Application\SupplierInvoiceVoid;
use Apollo\Finance\Application\SupplierPaymentApproval;
use Apollo\Finance\Application\SupplierPaymentReversal;
use Apollo\Finance\Application\SupplierPaymentStore;
use Apollo\Finance\Console\ProvisionLedgerCommand;
use Apollo\Finance\Domain\FinanceClock;
use Apollo\Finance\Domain\FinanceText;
use Apollo\Finance\Infrastructure\Aureus\AureusCatalogWriter;
use Apollo\Finance\Infrastructure\Aureus\AureusLedger;
use Apollo\Finance\Infrastructure\Aureus\AureusMigrations;
use Apollo\Finance\Infrastructure\DompdfInvoiceRenderer;
use Apollo\Finance\Infrastructure\PostgresApplicationStore;
use Apollo\Finance\Infrastructure\PostgresApprovalStore;
use Apollo\Finance\Infrastructure\PostgresBankReconciliationStore;
use Apollo\Finance\Infrastructure\PostgresBoxStore;
use Apollo\Finance\Infrastructure\PostgresCashClosingStore;
use Apollo\Finance\Infrastructure\PostgresCreditNoteStore;
use Apollo\Finance\Infrastructure\PostgresDepositStore;
use Apollo\Finance\Infrastructure\PostgresDocumentStore;
use Apollo\Finance\Infrastructure\PostgresEntryStore;
use Apollo\Finance\Infrastructure\PostgresExchangeRateStore;
use Apollo\Finance\Infrastructure\PostgresExpenseStore;
use Apollo\Finance\Infrastructure\PostgresInvoiceStore;
use Apollo\Finance\Infrastructure\PostgresOperationLog;
use Apollo\Finance\Infrastructure\PostgresPayableStore;
use Apollo\Finance\Infrastructure\PostgresPaymentTermStore;
use Apollo\Finance\Infrastructure\PostgresPeriodStore;
use Apollo\Finance\Infrastructure\PostgresReceiptStore;
use Apollo\Finance\Infrastructure\PostgresReceivableStore;
use Apollo\Finance\Infrastructure\PostgresSupplierInvoiceStore;
use Apollo\Finance\Infrastructure\PostgresSupplierPaymentStore;
use Apollo\Finance\Infrastructure\SystemFinanceClock;
use Apollo\Finance\Interfaces\ApprovalController;
use Apollo\Finance\Interfaces\BankReconciliationController;
use Apollo\Finance\Interfaces\CashClosingController;
use Apollo\Finance\Interfaces\CreditNoteController;
use Apollo\Finance\Interfaces\DepositController;
use Apollo\Finance\Interfaces\EntryController;
use Apollo\Finance\Interfaces\ExchangeRateController;
use Apollo\Finance\Interfaces\ExpenseController;
use Apollo\Finance\Interfaces\InvoiceController;
use Apollo\Finance\Interfaces\InvoiceDocumentController;
use Apollo\Finance\Interfaces\PayableController;
use Apollo\Finance\Interfaces\PaymentTermsController;
use Apollo\Finance\Interfaces\PeriodController;
use Apollo\Finance\Interfaces\ReceiptController;
use Apollo\Finance\Interfaces\ReceivableController;
use Apollo\Finance\Interfaces\SupplierApplicationController;
use Apollo\Finance\Interfaces\SupplierInvoiceController;
use Apollo\Finance\Interfaces\SupplierPaymentController;
use Apollo\Finance\Interfaces\TreasuryController;
use Apollo\Platform\Documents\PdfPrinter;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\ServiceProvider;
use Webkul\Account\AccountManager;

final class FinanceServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        $this->app->bind(OperationLog::class, fn () => new PostgresOperationLog(DB::connection()));
        $this->app->bind(ExchangeRateStore::class, fn () => new PostgresExchangeRateStore(DB::connection()));
        $this->app->bind(EntryStore::class, fn () => new PostgresEntryStore(DB::connection()));
        $this->app->bind(PeriodStore::class, fn () => new PostgresPeriodStore(DB::connection()));
        $this->app->bind(InvoiceStore::class, fn () => new PostgresInvoiceStore(DB::connection()));
        $this->app->bind(CreditNoteStore::class, fn () => new PostgresCreditNoteStore(DB::connection()));
        $this->app->bind(FinanceClock::class, SystemFinanceClock::class);
        $this->app->when(InvoiceDocuments::class)->needs(DocumentStore::class)->give(fn () => new PostgresDocumentStore(DB::connection(), 'apollo_finance_invoice_documents'));
        $this->app->when(CreditNoteDocuments::class)->needs(DocumentStore::class)->give(fn () => new PostgresDocumentStore(DB::connection(), 'apollo_finance_credit_note_documents'));
        $this->app->when(ReceiptDocuments::class)->needs(DocumentStore::class)->give(fn () => new PostgresDocumentStore(DB::connection(), 'apollo_finance_receipt_documents'));
        $this->app->bind(InvoiceRenderer::class, fn () => new DompdfInvoiceRenderer(new PdfPrinter($this->app->storagePath('framework/cache'))));
        $this->app->bind(ReceiptStore::class, fn () => new PostgresReceiptStore(DB::connection()));
        $this->app->bind(ApplicationStore::class, fn () => new PostgresApplicationStore(DB::connection()));
        $this->app->bind(ReceivableStore::class, fn () => new PostgresReceivableStore(DB::connection()));
        $this->app->bind(PaymentTermStore::class, fn () => new PostgresPaymentTermStore(DB::connection()));
        $this->app->bind(PayableStore::class, fn () => new PostgresPayableStore(DB::connection()));
        $this->app->bind(BoxStore::class, fn () => new PostgresBoxStore(DB::connection()));
        $this->app->bind(CashClosingStore::class, fn () => new PostgresCashClosingStore(DB::connection()));
        $this->app->bind(DepositStore::class, fn () => new PostgresDepositStore(DB::connection()));
        $this->app->bind(ExpenseStore::class, fn () => new PostgresExpenseStore(DB::connection()));
        $this->app->bind(BankReconciliationStore::class, fn () => new PostgresBankReconciliationStore(DB::connection()));
        $this->app->bind(SupplierInvoiceStore::class, fn () => new PostgresSupplierInvoiceStore(DB::connection()));
        $this->app->bind(SupplierPaymentStore::class, fn () => new PostgresSupplierPaymentStore(DB::connection()));
        $this->app->bind(ApprovalStore::class, fn () => new PostgresApprovalStore(DB::connection()));
        // Every action that needs a second person registers here.
        $this->app->when(Approvals::class)->needs('$actions')->give(fn (): array => [$this->app->make(Periods::class), $this->app->make(CreditNoteApproval::class), $this->app->make(ReceiptReversal::class),
            $this->app->make(ApplicationRelease::class), $this->app->make(DepositReversal::class), $this->app->make(CashDifference::class), $this->app->make(CashReopening::class),
            $this->app->make(BankReopening::class), $this->app->make(SupplierInvoiceApproval::class), $this->app->make(SupplierInvoiceVoid::class),
            $this->app->make(SupplierPaymentApproval::class), $this->app->make(SupplierPaymentReversal::class), $this->app->make(SupplierApplicationRelease::class), $this->app->make(ExpenseVoid::class)]);
        $this->app->bind(Ledger::class, fn () => new AureusLedger(DB::connection(), $this->app->make(AccountManager::class)));
        $this->app->bind(AureusCatalogWriter::class, fn () => new AureusCatalogWriter(DB::connection()));
    }

    public function boot(): void
    {
        // Apollo registers its providers before the configuration is loaded.
        $this->mergeConfigFrom(dirname(__DIR__).'/config/finance.php', 'apollo-finance');
        $this->loadMigrationsFrom([...AureusMigrations::files(base_path()), dirname(__DIR__).'/database/migrations']);
        $this->commands([ProvisionLedgerCommand::class]);
        Route::middleware('apollo.session')->prefix('api/apollo/v1/finance')->group(function (): void {
            Route::get('/exchange-rates', [ExchangeRateController::class, 'index']);
            Route::get('/exchange-rates/{id}', [ExchangeRateController::class, 'show'])->where('id', FinanceText::UUID);
            Route::get('/exchange-rates/{id}/history', [ExchangeRateController::class, 'history'])->where('id', FinanceText::UUID);
            Route::post('/exchange-rates', [ExchangeRateController::class, 'propose'])->middleware('throttle:apollo-business-write');
            Route::patch('/exchange-rates/{id}', [ExchangeRateController::class, 'revise'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/exchange-rates/{id}/approval', [ExchangeRateController::class, 'approve'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/periods', [PeriodController::class, 'index']);
            Route::get('/periods/{id}/history', [PeriodController::class, 'history'])->where('id', FinanceText::UUID);
            Route::post('/periods', [PeriodController::class, 'open'])->middleware('throttle:apollo-business-write');
            Route::post('/periods/{id}/closure', [PeriodController::class, 'close'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/periods/{id}/reopening', [PeriodController::class, 'requestReopening'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/approvals', [ApprovalController::class, 'index']);
            Route::post('/approvals/{id}/decision', [ApprovalController::class, 'decide'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/billable-services', [InvoiceController::class, 'pending']);
            Route::post('/invoices/preview', [InvoiceController::class, 'preview'])->middleware('throttle:apollo-business-write');
            Route::get('/invoices', [InvoiceController::class, 'index']);
            Route::post('/invoices', [InvoiceController::class, 'issue'])->middleware('throttle:apollo-business-write');
            Route::get('/invoices/exceptions', [InvoiceController::class, 'exceptions']);
            Route::get('/invoices/{id}', [InvoiceController::class, 'show'])->where('id', FinanceText::UUID);
            Route::get('/credit-notes', [CreditNoteController::class, 'index']);
            Route::post('/credit-notes', [CreditNoteController::class, 'request'])->middleware('throttle:apollo-business-write');
            Route::get('/credit-notes/{id}', [CreditNoteController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/credit-notes/{id}/pdf', [InvoiceDocumentController::class, 'downloadNote'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/invoices/{id}/pdf', [InvoiceDocumentController::class, 'download'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/receipt-branches', [ReceiptController::class, 'branches']);
            Route::get('/direct-sales', [ReceiptController::class, 'directSale']);
            Route::get('/receipts', [ReceiptController::class, 'index']);
            Route::post('/receipts', [ReceiptController::class, 'register'])->middleware('throttle:apollo-business-write');
            Route::get('/receipts/{id}', [ReceiptController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/receipts/{id}/pdf', [InvoiceDocumentController::class, 'downloadReceipt'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/receipts/{id}/reversal', [ReceiptController::class, 'requestReversal'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/receipts/{id}/applications', [ReceivableController::class, 'apply'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/receipt-applications', [ReceivableController::class, 'applications']);
            Route::post('/receipt-applications/{id}/release', [ReceivableController::class, 'requestRelease'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/invoice-balances', [ReceivableController::class, 'balances']);
            Route::get('/customer-statement', [ReceivableController::class, 'statement']);
            Route::get('/receivables-aging', [ReceivableController::class, 'aging']);
            Route::get('/payment-terms', [PaymentTermsController::class, 'show']);
            Route::post('/payment-terms', [PaymentTermsController::class, 'save'])->middleware('throttle:apollo-business-write');
            Route::get('/payment-terms/history', [PaymentTermsController::class, 'history']);
            Route::get('/deposits', [DepositController::class, 'index']);
            Route::post('/deposits', [DepositController::class, 'register'])->middleware('throttle:apollo-business-write');
            Route::get('/deposits/{id}', [DepositController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/deposits/{id}/reversal', [DepositController::class, 'requestReversal'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/reservations', [ExpenseController::class, 'reservation']);
            Route::get('/expenses', [ExpenseController::class, 'index']);
            Route::post('/expenses', [ExpenseController::class, 'register'])->middleware('throttle:apollo-business-write');
            Route::get('/expenses/{id}', [ExpenseController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/expenses/{id}/void', [ExpenseController::class, 'requestVoid'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/cash-closings', [CashClosingController::class, 'index']);
            Route::post('/cash-closings', [CashClosingController::class, 'close'])->middleware('throttle:apollo-business-write');
            Route::get('/cash-closings/{id}', [CashClosingController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/cash-closings/{id}/difference', [CashClosingController::class, 'requestAdjustment'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/cash-closings/{id}/reopening', [CashClosingController::class, 'requestReopening'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/treasury-boxes', [TreasuryController::class, 'boxes']);
            Route::get('/treasury-movements', [TreasuryController::class, 'movements']);
            Route::get('/bank-reconciliations', [BankReconciliationController::class, 'index']);
            Route::post('/bank-reconciliations', [BankReconciliationController::class, 'open'])->middleware('throttle:apollo-business-write');
            Route::get('/bank-reconciliations/{id}', [BankReconciliationController::class, 'show'])->where('id', FinanceText::UUID);
            Route::patch('/bank-reconciliations/{id}', [BankReconciliationController::class, 'revise'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/bank-reconciliations/{id}/movements', [BankReconciliationController::class, 'movements'])->where('id', FinanceText::UUID);
            Route::post('/bank-reconciliations/{id}/closure', [BankReconciliationController::class, 'close'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/bank-reconciliations/{id}/discard', [BankReconciliationController::class, 'discard'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/bank-reconciliations/{id}/reopening', [BankReconciliationController::class, 'requestReopening'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/supplier-applications', [SupplierApplicationController::class, 'applications']);
            Route::post('/supplier-payments/{id}/applications', [SupplierApplicationController::class, 'apply'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::post('/supplier-applications/{id}/release', [SupplierApplicationController::class, 'requestRelease'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/supplier-payments', [SupplierPaymentController::class, 'index']);
            Route::post('/supplier-payments', [SupplierPaymentController::class, 'register'])->middleware('throttle:apollo-business-write');
            Route::get('/supplier-payments/pending-cash', [SupplierPaymentController::class, 'pendingCash']);
            Route::get('/supplier-payments/{id}', [SupplierPaymentController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/supplier-payments/{id}/reversal', [SupplierPaymentController::class, 'requestReversal'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/approvals/{id}/supplier-applications', [SupplierPaymentController::class, 'affected'])->where('id', FinanceText::UUID);

            Route::get('/payable-services', [SupplierInvoiceController::class, 'pending']);
            Route::get('/supplier-invoices', [SupplierInvoiceController::class, 'index']);
            Route::post('/supplier-invoices', [SupplierInvoiceController::class, 'register'])->middleware('throttle:apollo-business-write');
            Route::get('/supplier-invoices/exceptions', [SupplierInvoiceController::class, 'exceptions']);
            Route::get('/supplier-invoices/{id}', [SupplierInvoiceController::class, 'show'])->where('id', FinanceText::UUID);
            Route::post('/supplier-invoices/{id}/void', [SupplierInvoiceController::class, 'requestVoid'])->where('id', FinanceText::UUID)
                ->middleware('throttle:apollo-business-write');
            Route::get('/supplier-invoice-balances', [PayableController::class, 'balances']);
            Route::get('/payables-aging', [PayableController::class, 'aging']);
            Route::get('/supplier-statement', [PayableController::class, 'statement']);
            Route::get('/entries', [EntryController::class, 'index']);
            Route::post('/entries/export', [EntryController::class, 'export'])->middleware('throttle:apollo-business-write');
            Route::get('/entries/{id}', [EntryController::class, 'show'])->where('id', FinanceText::UUID);
            Route::get('/trial-balance', [EntryController::class, 'trialBalance']);
            Route::get('/income-statement', [EntryController::class, 'incomeStatement']);
            Route::get('/balance-sheet', [EntryController::class, 'balanceSheet']);
            Route::get('/cash-flow', [EntryController::class, 'cashFlow']);
        });
    }
}
