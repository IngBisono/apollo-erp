<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // The PDF is kept per revision (registered or reversed) because the company details, logo and design may change after download.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_receipt_documents (
                operator_id varchar(64) NOT NULL,
                receipt_id uuid NOT NULL,
                revision integer NOT NULL CHECK (revision IN (1, 2)),
                pdf bytea NOT NULL CHECK (substring(pdf FROM 1 FOR 5) = '%PDF-'::bytea),
                created_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                created_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, receipt_id, revision),
                FOREIGN KEY (operator_id, receipt_id) REFERENCES apollo_finance_receipts (operator_id, id)
            );
            CREATE TRIGGER apollo_finance_receipt_documents_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_receipt_documents FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_receipt_documents IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_receipt_documents) THEN
                    RAISE EXCEPTION 'Cannot roll back the finance receipt documents: downloaded receipts exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_receipt_documents;
            SQL);
    }
};
