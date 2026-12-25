<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // The PDF is kept because the company details, the logo and the design may change after the first download.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_invoice_documents (
                operator_id varchar(64) NOT NULL,
                invoice_id uuid NOT NULL,
                pdf bytea NOT NULL CHECK (substring(pdf FROM 1 FOR 5) = '%PDF-'::bytea),
                created_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                created_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, invoice_id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_invoices (operator_id, id)
            );
            CREATE TRIGGER apollo_finance_invoice_documents_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_invoice_documents FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_invoice_documents IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_invoice_documents) THEN
                    RAISE EXCEPTION 'Cannot roll back the finance invoice documents: downloaded invoices exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_invoice_documents;
            SQL);
    }
};
