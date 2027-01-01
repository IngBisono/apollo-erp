<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::transaction(static function (): void {
            DB::unprepared(<<<'SQL'
                CREATE TABLE apollo_finance_payment_terms (
                    operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                    revision integer NOT NULL CHECK (revision > 0),
                    operation_id uuid NOT NULL,
                    fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                    default_days integer CHECK (default_days IS NULL OR default_days BETWEEN 0 AND 180),
                    agencies jsonb NOT NULL CHECK (jsonb_typeof(agencies) = 'array'),
                    actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                    actor_membership_id uuid NOT NULL,
                    occurred_at timestamptz NOT NULL,
                    PRIMARY KEY (operator_id, revision),
                    UNIQUE (operator_id, operation_id)
                );
                CREATE TRIGGER apollo_finance_payment_terms_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                    ON apollo_finance_payment_terms FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

                -- Lock the table and backfill existing invoices inside one transaction so the retention trigger is never left off.
                LOCK TABLE apollo_finance_invoices IN ACCESS EXCLUSIVE MODE;
                ALTER TABLE apollo_finance_invoices ADD COLUMN due_date date;
                ALTER TABLE apollo_finance_invoices DISABLE TRIGGER apollo_finance_invoices_append_only;
                UPDATE apollo_finance_invoices SET due_date = invoice_date WHERE due_date IS NULL;
                ALTER TABLE apollo_finance_invoices ENABLE TRIGGER apollo_finance_invoices_append_only;
                ALTER TABLE apollo_finance_invoices
                    ALTER COLUMN due_date SET NOT NULL,
                    ADD CONSTRAINT apollo_finance_invoices_due_date_check CHECK (
                        due_date >= invoice_date
                        AND due_date <= invoice_date + 180
                        AND (customer_type <> 'holder' OR due_date = invoice_date)
                    );
                CREATE INDEX apollo_finance_invoices_due_date ON apollo_finance_invoices (operator_id, due_date);
                SQL);
        });
    }

    public function down(): void
    {
        DB::transaction(static function (): void {
            DB::unprepared(<<<'SQL'
                LOCK TABLE apollo_finance_payment_terms, apollo_finance_invoices IN ACCESS EXCLUSIVE MODE;
                DO $$ BEGIN
                    IF EXISTS (SELECT 1 FROM apollo_finance_payment_terms)
                        OR EXISTS (SELECT 1 FROM apollo_finance_invoices WHERE due_date <> invoice_date) THEN
                        RAISE EXCEPTION 'Cannot roll back the finance payment terms: saved payment terms or invoices with due dates exist';
                    END IF;
                END $$;
                DROP TABLE apollo_finance_payment_terms;
                DROP INDEX apollo_finance_invoices_due_date;
                ALTER TABLE apollo_finance_invoices DROP CONSTRAINT apollo_finance_invoices_due_date_check, DROP COLUMN due_date;
                SQL);
        });
    }
};
