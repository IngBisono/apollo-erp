<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Every approved credit note gives its invoice one more PDF. The earlier ones stay as they were downloaded.
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_finance_invoice_documents ADD COLUMN credit_notes integer NOT NULL DEFAULT 0 CHECK (credit_notes >= 0),
                DROP CONSTRAINT apollo_finance_invoice_documents_pkey, ADD PRIMARY KEY (operator_id, invoice_id, credit_notes);
            CREATE TABLE apollo_finance_credit_note_documents (
                operator_id varchar(64) NOT NULL,
                note_id uuid NOT NULL,
                pdf bytea NOT NULL CHECK (substring(pdf FROM 1 FOR 5) = '%PDF-'::bytea),
                created_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                created_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, note_id),
                FOREIGN KEY (operator_id, note_id) REFERENCES apollo_finance_credit_notes (operator_id, id)
            );
            CREATE TRIGGER apollo_finance_credit_note_documents_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_credit_note_documents FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_invoice_documents, apollo_finance_credit_note_documents IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_credit_note_documents) OR EXISTS (SELECT 1 FROM apollo_finance_invoice_documents WHERE credit_notes > 0) THEN
                    RAISE EXCEPTION 'Cannot roll back the versions of the finance documents: downloaded credit notes or credited invoices exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_credit_note_documents;
            ALTER TABLE apollo_finance_invoice_documents DROP CONSTRAINT apollo_finance_invoice_documents_pkey, DROP COLUMN credit_notes,
                ADD PRIMARY KEY (operator_id, invoice_id);
            SQL);
    }
};
