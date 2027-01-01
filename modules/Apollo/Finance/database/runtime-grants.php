<?php

declare(strict_types=1);

/*
 * Privileges of the runtime role over the ledger. Nothing here can delete, and the records that prove an operation
 * are append-only. `apollo:finance:provision` needs the owner of the schema.
 */
return [
    'SELECT ON TABLE public.apollo_finance_books, public.apollo_finance_accounts, public.apollo_finance_journals',
    'SELECT, INSERT ON TABLE public.apollo_finance_operations, public.apollo_finance_entries, public.apollo_finance_invoices, public.apollo_finance_invoice_lines, public.apollo_finance_payment_terms',
    'SELECT, INSERT ON TABLE public.apollo_finance_credit_requests, public.apollo_finance_credit_notes, public.apollo_finance_credit_note_lines',
    'SELECT, INSERT ON TABLE public.apollo_finance_invoice_documents, public.apollo_finance_credit_note_documents, public.apollo_finance_receipt_documents',
    'SELECT, INSERT ON TABLE public.apollo_finance_receipts, public.apollo_finance_receipt_reversals',
    'SELECT, INSERT ON TABLE public.apollo_finance_receipt_applications, public.apollo_finance_receipt_releases',
    'SELECT ON TABLE public.apollo_finance_box_movements',
    'SELECT, INSERT ON TABLE public.apollo_finance_cash_closings, public.apollo_finance_cash_reopenings, public.apollo_finance_cash_adjustments',
    'SELECT, INSERT ON TABLE public.apollo_finance_deposits, public.apollo_finance_deposit_reversals',
    'SELECT, INSERT ON TABLE public.apollo_finance_expenses, public.apollo_finance_expense_voids',
    'SELECT ON TABLE public.apollo_finance_bank_sheets',
    'SELECT, INSERT, UPDATE (statement_date, statement_balance, entry_ids, items, status, revision, closed_by_user_id, closed_at, book_balance, transit_ids) ON TABLE public.apollo_finance_bank_reconciliations',
    'SELECT, INSERT ON TABLE public.apollo_finance_supplier_invoices, public.apollo_finance_supplier_invoice_lines',
    'SELECT, INSERT ON TABLE public.apollo_finance_supplier_invoice_postings, public.apollo_finance_supplier_invoice_voids',
    'SELECT, INSERT ON TABLE public.apollo_finance_supplier_payments, public.apollo_finance_supplier_allocations',
    'SELECT, INSERT ON TABLE public.apollo_finance_supplier_payment_postings, public.apollo_finance_supplier_payment_reversals',
    'SELECT, INSERT ON TABLE public.apollo_finance_supplier_applications, public.apollo_finance_supplier_release_requests, public.apollo_finance_supplier_releases',
    'SELECT ON TABLE public.apollo_finance_supplier_active',
    'SELECT, INSERT, UPDATE (rate, status, revision) ON TABLE public.apollo_finance_exchange_rates',
    'SELECT, INSERT, UPDATE (status, revision) ON TABLE public.apollo_finance_periods',
    'SELECT, INSERT, UPDATE (status, decided_by_user_id, decided_by_membership_id, decided_at, revision) ON TABLE public.apollo_finance_approvals',
    'SELECT ON TABLE public.accounts_accounts, public.accounts_account_companies, public.accounts_journals, public.accounts_partial_reconciles, public.accounts_account_payments, public.settings',
    'SELECT, INSERT, UPDATE ON TABLE public.accounts_account_moves, public.accounts_account_move_lines, public.sequences',
    'USAGE, SELECT ON SEQUENCE public.accounts_account_moves_id_seq, public.accounts_account_move_lines_id_seq, public.sequences_id_seq',
    // AureusERP writes its own activity note on every entry, and a denied read there aborts the whole transaction.
    'SELECT ON TABLE public.accounts_fiscal_positions, public.accounts_payment_terms, public.accounts_cash_roundings, public.accounts_taxes, public.accounts_accounts_move_line_taxes, public.partners_bank_accounts',
    'SELECT, INSERT ON TABLE public.chatter_messages',
    'USAGE, SELECT ON SEQUENCE public.chatter_messages_id_seq',
];
