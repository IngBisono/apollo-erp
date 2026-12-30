<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE INDEX apollo_finance_supplier_allocations_invoice ON apollo_finance_supplier_allocations (operator_id, invoice_id);
            CREATE INDEX apollo_finance_supplier_invoices_supplier ON apollo_finance_supplier_invoices (operator_id, supplier_id, invoice_date DESC);
            CREATE INDEX apollo_finance_supplier_payments_supplier ON apollo_finance_supplier_payments (operator_id, supplier_id, currency, payment_date DESC);
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_supplier_invoices, apollo_finance_supplier_payments IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_supplier_invoices) OR EXISTS (SELECT 1 FROM apollo_finance_supplier_payments) THEN
                    RAISE EXCEPTION 'Cannot roll back supplier balance indexes: supplier invoices or payments exist';
                END IF;
            END $$;
            DROP INDEX apollo_finance_supplier_allocations_invoice, apollo_finance_supplier_invoices_supplier, apollo_finance_supplier_payments_supplier;
            SQL);
    }
};
