<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Every line is a copy: what Operations committed that day stays next to what the supplier invoiced.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_supplier_invoices (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                supplier_id uuid NOT NULL,
                supplier_name varchar(255) NOT NULL CHECK (btrim(supplier_name) <> ''),
                number varchar(60) CHECK (btrim(number) <> ''),
                number_key text CHECK (number_key <> '' AND number_key !~ '\s'),
                number_round integer NOT NULL DEFAULT 1 CHECK (number_round > 0),
                branch_id varchar(64) CHECK (branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                invoice_date date NOT NULL,
                service_count integer NOT NULL CHECK (service_count > 0),
                committed_amount numeric(12,2) NOT NULL CHECK (committed_amount >= 0),
                base_amount numeric(12,2) NOT NULL CHECK (base_amount > 0),
                tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0),
                total_amount numeric(12,2) NOT NULL,
                needs_approval boolean NOT NULL,
                registered_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                registered_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                CONSTRAINT apollo_finance_supplier_invoices_number UNIQUE (operator_id, supplier_id, number_key, number_round),
                CHECK (total_amount = base_amount + tax_amount),
                CHECK ((number IS NULL) = (number_key IS NULL)),
                CHECK (number IS NOT NULL OR needs_approval)
            );
            CREATE INDEX apollo_finance_supplier_invoices_listing ON apollo_finance_supplier_invoices (operator_id, invoice_date DESC, registered_at DESC);

            CREATE TABLE apollo_finance_supplier_invoice_lines (
                operator_id varchar(64) NOT NULL,
                invoice_id uuid NOT NULL,
                position integer NOT NULL CHECK (position > 0),
                service_id uuid NOT NULL,
                round integer NOT NULL DEFAULT 1 CHECK (round > 0),
                type varchar(16) NOT NULL CHECK (type IN ('transfer', 'excursion')),
                reservation_id uuid,
                reservation_code varchar(16),
                branch_id varchar(64),
                service_date date NOT NULL,
                description varchar(400),
                no_show boolean NOT NULL,
                cost_revision integer NOT NULL CHECK (cost_revision > 0),
                committed_amount numeric(12,2) NOT NULL CHECK (committed_amount >= 0),
                base_amount numeric(12,2) NOT NULL CHECK (base_amount >= 0),
                tax_treatment varchar(16) NOT NULL CHECK (tax_treatment = 'exempt'),
                tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0),
                total_amount numeric(12,2) NOT NULL,
                PRIMARY KEY (operator_id, invoice_id, position),
                CONSTRAINT apollo_finance_supplier_invoice_lines_once UNIQUE (operator_id, service_id, round),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_supplier_invoices (operator_id, id),
                CHECK (total_amount = base_amount + tax_amount),
                CHECK (tax_treatment <> 'exempt' OR tax_amount = 0)
            );
            CREATE INDEX apollo_finance_supplier_invoice_lines_date ON apollo_finance_supplier_invoice_lines (operator_id, service_date);

            -- The debt: it exists at once when the invoice is what was agreed, and after a second person otherwise.
            CREATE TABLE apollo_finance_supplier_invoice_postings (
                operator_id varchar(64) NOT NULL,
                invoice_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                approval_id uuid,
                posted_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                posted_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, invoice_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_supplier_invoices (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TABLE apollo_finance_supplier_invoice_voids (
                operator_id varchar(64) NOT NULL,
                invoice_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                void_date date NOT NULL,
                voided_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                voided_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, invoice_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_supplier_invoice_postings (operator_id, invoice_id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TRIGGER apollo_finance_supplier_invoices_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_supplier_invoices FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_supplier_invoice_lines_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_supplier_invoice_lines FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_supplier_invoice_postings_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_supplier_invoice_postings FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_supplier_invoice_voids_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_supplier_invoice_voids FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- It keeps its number and its services until it is rejected or voided, also while somebody decides.
            CREATE FUNCTION apollo_finance_supplier_invoice_stands(operator varchar, invoice uuid) RETURNS boolean
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_voids v WHERE v.operator_id = operator AND v.invoice_id = invoice)
                    AND NOT EXISTS (SELECT 1 FROM apollo_finance_approvals p
                        WHERE p.operator_id = operator AND p.kind = 'supplier_invoice' AND p.subject_id = invoice AND p.status = 'rejected');
            $$;

            -- Two invoices at once would take the same round, so one of them fails.
            CREATE FUNCTION apollo_finance_supplier_invoice_number_round() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                previous record;
            BEGIN
                SELECT i.id, i.number_round INTO previous FROM apollo_finance_supplier_invoices i
                    WHERE i.operator_id = NEW.operator_id AND i.supplier_id = NEW.supplier_id AND i.number_key = NEW.number_key ORDER BY i.number_round DESC LIMIT 1;
                IF FOUND AND apollo_finance_supplier_invoice_stands(NEW.operator_id, previous.id) THEN
                    RAISE EXCEPTION 'The supplier already has that number' USING ERRCODE = '23505', CONSTRAINT = 'apollo_finance_supplier_invoices_number';
                END IF;
                NEW.number_round := coalesce(previous.number_round, 0) + 1;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_invoices_round BEFORE INSERT
                ON apollo_finance_supplier_invoices FOR EACH ROW EXECUTE FUNCTION apollo_finance_supplier_invoice_number_round();
            CREATE FUNCTION apollo_finance_supplier_invoice_line_round() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                previous record;
            BEGIN
                SELECT l.invoice_id, l.round INTO previous FROM apollo_finance_supplier_invoice_lines l
                    WHERE l.operator_id = NEW.operator_id AND l.service_id = NEW.service_id ORDER BY l.round DESC LIMIT 1;
                IF FOUND AND apollo_finance_supplier_invoice_stands(NEW.operator_id, previous.invoice_id) THEN
                    RAISE EXCEPTION 'The service is in another supplier invoice' USING ERRCODE = '23505', CONSTRAINT = 'apollo_finance_supplier_invoice_lines_once';
                END IF;
                NEW.round := coalesce(previous.round, 0) + 1;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_invoice_lines_round BEFORE INSERT
                ON apollo_finance_supplier_invoice_lines FOR EACH ROW EXECUTE FUNCTION apollo_finance_supplier_invoice_line_round();

            -- The lines arrive in one statement and must add up to the invoice, so none can be added later.
            CREATE FUNCTION apollo_finance_seal_supplier_invoice_lines() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM (SELECT DISTINCT operator_id, invoice_id FROM added) a
                        JOIN apollo_finance_supplier_invoices i ON i.operator_id = a.operator_id AND i.id = a.invoice_id
                        CROSS JOIN LATERAL (SELECT count(*) AS services, sum(l.committed_amount) AS committed, sum(l.base_amount) AS base, sum(l.tax_amount) AS tax,
                                bool_or(l.no_show OR l.base_amount <> l.committed_amount) AS differs
                            FROM apollo_finance_supplier_invoice_lines l WHERE l.operator_id = i.operator_id AND l.invoice_id = i.id) lines
                        WHERE (lines.services, lines.committed, lines.base, lines.tax) IS DISTINCT FROM (i.service_count, i.committed_amount, i.base_amount, i.tax_amount)
                            OR i.needs_approval <> (i.number IS NULL OR lines.differs)
                ) THEN
                    RAISE EXCEPTION 'The supplier invoice does not match its lines' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_invoice_lines_seal AFTER INSERT ON apollo_finance_supplier_invoice_lines
                REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_seal_supplier_invoice_lines();

            -- What comes after the invoice can only be missed when the transaction ends.
            CREATE FUNCTION apollo_finance_complete_supplier_invoice() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_lines l WHERE l.operator_id = NEW.operator_id AND l.invoice_id = NEW.id)
                    OR NOT (CASE WHEN NEW.needs_approval
                        THEN EXISTS (SELECT 1 FROM apollo_finance_approvals p WHERE p.operator_id = NEW.operator_id AND p.kind = 'supplier_invoice'
                            AND p.subject_id = NEW.id AND p.requested_by_user_id = NEW.registered_by_user_id)
                        ELSE EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_postings p WHERE p.operator_id = NEW.operator_id AND p.invoice_id = NEW.id) END) THEN
                    RAISE EXCEPTION 'A supplier invoice needs its lines, and its debt or a request to a second person' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_supplier_invoices_complete AFTER INSERT ON apollo_finance_supplier_invoices
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION apollo_finance_complete_supplier_invoice();

            -- The whole amount is a cost of services owed to the supplier, and a difference only counts once it is approved.
            CREATE FUNCTION apollo_finance_seal_supplier_invoice_posting() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_invoices i
                    JOIN apollo_finance_entries e ON e.operator_id = i.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id IS NULL
                    LEFT JOIN apollo_finance_approvals p ON p.operator_id = i.operator_id AND p.id = NEW.approval_id AND p.kind = 'supplier_invoice'
                        AND p.subject_id = i.id AND p.status = 'approved' AND p.decided_by_user_id = NEW.posted_by_user_id AND p.requested_by_user_id = i.registered_by_user_id
                    CROSS JOIN LATERAL (SELECT count(*) AS lines, sum(m.amount_currency) FILTER (WHERE a.role = 'cost' AND m.debit > 0) AS cost,
                            -sum(m.amount_currency) FILTER (WHERE a.role = 'payable' AND m.credit > 0) AS owed
                        FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE i.operator_id = NEW.operator_id AND i.id = NEW.invoice_id
                        AND (NEW.approval_id IS NOT NULL) = i.needs_approval AND (p.id IS NOT NULL) = i.needs_approval
                        AND (e.journal, e.entry_date, e.currency) = ('purchases', i.invoice_date, i.currency) AND e.branch_id IS NOT DISTINCT FROM i.branch_id
                        AND (ledger.lines, ledger.cost, ledger.owed) = (2, i.total_amount, i.total_amount)) THEN
                    RAISE EXCEPTION 'The debt does not match its supplier invoice, its entry or what was approved' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_invoice_postings_seal BEFORE INSERT
                ON apollo_finance_supplier_invoice_postings FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_supplier_invoice_posting();

            CREATE FUNCTION apollo_finance_seal_supplier_invoice_void() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_invoices i
                    JOIN apollo_finance_supplier_invoice_postings d ON d.operator_id = i.operator_id AND d.invoice_id = i.id
                    JOIN apollo_finance_approvals p ON p.operator_id = i.operator_id AND p.id = NEW.approval_id AND p.kind = 'supplier_invoice_void'
                        AND p.subject_id = i.id AND p.status = 'approved' AND p.decided_by_user_id = NEW.voided_by_user_id
                    JOIN apollo_finance_entries o ON o.operator_id = i.operator_id AND o.id = d.entry_id
                    JOIN apollo_finance_entries e ON e.operator_id = i.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id = o.id
                    WHERE i.operator_id = NEW.operator_id AND i.id = NEW.invoice_id AND NEW.void_date >= i.invoice_date
                        AND (e.journal, e.entry_date, e.currency) = (o.journal, NEW.void_date, o.currency)
                        AND e.branch_id IS NOT DISTINCT FROM o.branch_id AND e.rate IS NOT DISTINCT FROM o.rate
                        AND NOT EXISTS (
                            (SELECT m.account_id, m.debit, m.credit, m.amount_currency FROM accounts_account_move_lines m WHERE m.move_id = e.move_id)
                            EXCEPT ALL (SELECT s.account_id, s.credit, s.debit, -s.amount_currency FROM accounts_account_move_lines s WHERE s.move_id = o.move_id))) THEN
                    RAISE EXCEPTION 'The void does not match what was approved or its supplier invoice' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_invoice_voids_seal BEFORE INSERT
                ON apollo_finance_supplier_invoice_voids FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_supplier_invoice_void();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_supplier_invoices, apollo_finance_supplier_invoice_lines, apollo_finance_supplier_invoice_postings,
                apollo_finance_supplier_invoice_voids IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_supplier_invoices) THEN
                    RAISE EXCEPTION 'Cannot roll back the supplier invoices: registered invoices exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_supplier_invoice_voids, apollo_finance_supplier_invoice_postings, apollo_finance_supplier_invoice_lines, apollo_finance_supplier_invoices;
            DROP FUNCTION apollo_finance_supplier_invoice_stands(varchar, uuid), apollo_finance_supplier_invoice_number_round(), apollo_finance_supplier_invoice_line_round(),
                apollo_finance_seal_supplier_invoice_lines(), apollo_finance_complete_supplier_invoice(), apollo_finance_seal_supplier_invoice_posting(), apollo_finance_seal_supplier_invoice_void();
            SQL);
    }
};
