<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Every line is a copy: the invoice does not depend on what the reservation, the agency or the place say later.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_invoices (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                entry_id uuid NOT NULL,
                status varchar(16) NOT NULL CHECK (status = 'issued'),
                branch_id varchar(64) CHECK (branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                customer_type varchar(8) NOT NULL CHECK (customer_type IN ('agency', 'holder')),
                agency_id uuid,
                reservation_id uuid,
                customer_name varchar(255) NOT NULL CHECK (btrim(customer_name) <> ''),
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                invoice_date date NOT NULL,
                fortnight_start date CHECK (extract(day FROM fortnight_start) IN (1, 16)),
                base_amount numeric(12,2) NOT NULL CHECK (base_amount > 0),
                tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0),
                total_amount numeric(12,2) NOT NULL,
                notice varchar(200) NOT NULL CHECK (btrim(notice) <> ''),
                issued_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                issued_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                CHECK (total_amount = base_amount + tax_amount),
                CHECK (CASE customer_type WHEN 'agency' THEN agency_id IS NOT NULL AND reservation_id IS NULL
                    ELSE agency_id IS NULL AND reservation_id IS NOT NULL AND fortnight_start IS NULL END)
            );
            CREATE INDEX apollo_finance_invoices_listing ON apollo_finance_invoices (operator_id, invoice_date DESC, issued_at DESC);
            CREATE INDEX apollo_finance_invoices_agency ON apollo_finance_invoices (operator_id, agency_id, invoice_date DESC) WHERE agency_id IS NOT NULL;

            CREATE TABLE apollo_finance_invoice_lines (
                operator_id varchar(64) NOT NULL,
                invoice_id uuid NOT NULL,
                position integer NOT NULL CHECK (position > 0),
                service_id uuid NOT NULL,
                type varchar(16) NOT NULL CHECK (type IN ('transfer', 'excursion')),
                reservation_id uuid NOT NULL,
                reservation_code varchar(16) NOT NULL,
                reservation_revision integer NOT NULL CHECK (reservation_revision > 0),
                branch_id varchar(64),
                agency_reference varchar(120),
                holder_name varchar(160) NOT NULL,
                service_date date NOT NULL,
                description varchar(400) NOT NULL CHECK (btrim(description) <> ''),
                charge_unit varchar(16) NOT NULL,
                quantity integer NOT NULL CHECK (quantity > 0),
                base_amount numeric(12,2) NOT NULL CHECK (base_amount > 0),
                tax_treatment varchar(16) NOT NULL CHECK (tax_treatment = 'exempt'),
                tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0),
                total_amount numeric(12,2) NOT NULL,
                PRIMARY KEY (operator_id, invoice_id, position),
                CONSTRAINT apollo_finance_invoice_lines_once UNIQUE (operator_id, service_id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_invoices (operator_id, id),
                CHECK (total_amount = base_amount + tax_amount),
                CHECK (tax_treatment <> 'exempt' OR tax_amount = 0)
            );
            CREATE INDEX apollo_finance_invoice_lines_reservation ON apollo_finance_invoice_lines (operator_id, reservation_id);

            CREATE TRIGGER apollo_finance_invoices_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_invoices FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_invoice_lines_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_invoice_lines FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- The lines arrive in one statement and must add up to the invoice and to its entry, so none can be added later.
            CREATE FUNCTION apollo_finance_seal_invoice() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM (SELECT DISTINCT operator_id, invoice_id FROM added) a
                        JOIN apollo_finance_invoices i ON i.operator_id = a.operator_id AND i.id = a.invoice_id
                        JOIN apollo_finance_entries e ON e.operator_id = i.operator_id AND e.id = i.entry_id
                        CROSS JOIN LATERAL (SELECT sum(l.base_amount) AS base, sum(l.tax_amount) AS tax FROM apollo_finance_invoice_lines l
                            WHERE l.operator_id = i.operator_id AND l.invoice_id = i.id) lines
                        CROSS JOIN LATERAL (SELECT sum(m.amount_currency) AS total FROM accounts_account_move_lines m
                            WHERE m.move_id = e.move_id AND m.debit > 0) ledger
                        WHERE lines.base <> i.base_amount OR lines.tax <> i.tax_amount OR ledger.total <> i.total_amount
                            OR e.journal <> 'sales' OR e.entry_date <> i.invoice_date OR e.currency <> i.currency
                            OR e.branch_id IS DISTINCT FROM i.branch_id
                ) THEN
                    RAISE EXCEPTION 'The invoice does not match its lines and its entry' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_invoice_lines_seal AFTER INSERT ON apollo_finance_invoice_lines
                REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_seal_invoice();

            -- The lines come after their invoice, so its absence can only be seen when the transaction ends.
            CREATE FUNCTION apollo_finance_require_invoice_lines() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_invoice_lines l WHERE l.operator_id = NEW.operator_id AND l.invoice_id = NEW.id) THEN
                    RAISE EXCEPTION 'An invoice needs its lines' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_invoices_have_lines AFTER INSERT ON apollo_finance_invoices
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION apollo_finance_require_invoice_lines();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_invoices, apollo_finance_invoice_lines IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_invoices) THEN
                    RAISE EXCEPTION 'Cannot roll back the finance invoices: issued invoices exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_invoice_lines, apollo_finance_invoices;
            DROP FUNCTION apollo_finance_seal_invoice(), apollo_finance_require_invoice_lines();
            SQL);
    }
};
