<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * What a reversal changes in the seal of an entry: it takes the rate of the entry it reverses, and its pesos are
     * verified with the ones reversed before, so that several of them add up to the original to the cent.
     */
    private const SEAL = [
        'AND r.rate_date = NEW.entry_date' => 'AND r.rate_date = coalesce((SELECT o.entry_date FROM apollo_finance_entries o
                                WHERE o.operator_id = NEW.operator_id AND o.id = NEW.reverses_entry_id), NEW.entry_date)',
        'OR totals.debit <> round(totals.debit_amount * coalesce(NEW.rate, 1), 2)' => 'OR (NEW.reverses_entry_id IS NULL AND totals.debit <> round(totals.debit_amount * coalesce(NEW.rate, 1), 2))',
    ];

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_finance_entries ADD COLUMN reverses_entry_id uuid CHECK (reverses_entry_id <> id),
                ADD FOREIGN KEY (operator_id, reverses_entry_id) REFERENCES apollo_finance_entries (operator_id, id);
            CREATE INDEX apollo_finance_entries_reversals ON apollo_finance_entries (operator_id, reverses_entry_id) WHERE reverses_entry_id IS NOT NULL;
            CREATE UNIQUE INDEX apollo_finance_approvals_credit_note ON apollo_finance_approvals (operator_id, subject_id) WHERE kind = 'credit_note';

            -- What a second person approves: these lines of this invoice, for this amount.
            CREATE TABLE apollo_finance_credit_requests (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                positions integer[] NOT NULL CHECK (cardinality(positions) > 0),
                voids_invoice boolean NOT NULL,
                base_amount numeric(12,2) NOT NULL CHECK (base_amount > 0),
                tax_amount numeric(12,2) NOT NULL CHECK (tax_amount >= 0),
                total_amount numeric(12,2) NOT NULL,
                PRIMARY KEY (operator_id, id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_invoices (operator_id, id),
                CHECK (total_amount = base_amount + tax_amount)
            );
            CREATE INDEX apollo_finance_credit_requests_invoice ON apollo_finance_credit_requests (operator_id, invoice_id);

            CREATE TABLE apollo_finance_credit_notes (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                branch_id varchar(64),
                customer_type varchar(8) NOT NULL,
                agency_id uuid,
                reservation_id uuid,
                customer_name varchar(255) NOT NULL,
                currency varchar(3) NOT NULL,
                note_date date NOT NULL,
                base_amount numeric(12,2) NOT NULL,
                tax_amount numeric(12,2) NOT NULL,
                total_amount numeric(12,2) NOT NULL,
                reason varchar(500) NOT NULL,
                notice varchar(200) NOT NULL CHECK (btrim(notice) <> ''),
                issued_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                issued_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, id) REFERENCES apollo_finance_credit_requests (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TABLE apollo_finance_credit_note_lines (
                operator_id varchar(64) NOT NULL,
                note_id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                position integer NOT NULL,
                service_id uuid NOT NULL,
                type varchar(16) NOT NULL,
                reservation_id uuid NOT NULL,
                reservation_code varchar(16) NOT NULL,
                branch_id varchar(64),
                agency_reference varchar(120),
                holder_name varchar(160) NOT NULL,
                service_date date NOT NULL,
                description varchar(400) NOT NULL,
                charge_unit varchar(16) NOT NULL,
                quantity integer NOT NULL,
                base_amount numeric(12,2) NOT NULL,
                tax_treatment varchar(16) NOT NULL,
                tax_amount numeric(12,2) NOT NULL,
                total_amount numeric(12,2) NOT NULL,
                CONSTRAINT apollo_finance_credit_note_lines_once PRIMARY KEY (operator_id, invoice_id, position),
                FOREIGN KEY (operator_id, note_id) REFERENCES apollo_finance_credit_notes (operator_id, id),
                FOREIGN KEY (operator_id, invoice_id, position) REFERENCES apollo_finance_invoice_lines (operator_id, invoice_id, position)
            );
            CREATE INDEX apollo_finance_credit_note_lines_note ON apollo_finance_credit_note_lines (operator_id, note_id);

            CREATE TRIGGER apollo_finance_credit_requests_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_credit_requests FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_credit_notes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_credit_notes FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_credit_note_lines_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_credit_note_lines FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- The note is what a second person approved, copies its invoice and reverses its entry.
            CREATE FUNCTION apollo_finance_seal_credit_note() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF EXISTS (SELECT 1 FROM (SELECT DISTINCT operator_id, note_id FROM added) a WHERE NOT EXISTS (
                    SELECT 1 FROM apollo_finance_credit_notes n
                        JOIN apollo_finance_credit_requests r ON r.operator_id = n.operator_id AND r.id = n.id AND r.invoice_id = n.invoice_id
                        JOIN apollo_finance_approvals p ON p.operator_id = n.operator_id AND p.kind = 'credit_note' AND p.subject_id = n.id
                            AND p.status = 'approved' AND p.reason = n.reason AND p.decided_by_user_id = n.issued_by_user_id
                        JOIN apollo_finance_invoices i ON i.operator_id = n.operator_id AND i.id = n.invoice_id
                        JOIN apollo_finance_entries o ON o.operator_id = i.operator_id AND o.id = i.entry_id
                        JOIN apollo_finance_entries e ON e.operator_id = n.operator_id AND e.id = n.entry_id AND e.reverses_entry_id = o.id
                        CROSS JOIN LATERAL (SELECT array_agg(c.position ORDER BY c.position) AS positions, sum(c.base_amount) AS base, sum(c.tax_amount) AS tax,
                                bool_and(c.invoice_id = n.invoice_id AND to_jsonb(c) - ARRAY['note_id'] = to_jsonb(l) - ARRAY['reservation_revision', 'round']) AS copied
                            FROM apollo_finance_credit_note_lines c
                            JOIN apollo_finance_invoice_lines l ON l.operator_id = c.operator_id AND l.invoice_id = c.invoice_id AND l.position = c.position
                            WHERE c.operator_id = n.operator_id AND c.note_id = n.id) lines
                        CROSS JOIN LATERAL (SELECT sum(m.amount_currency) FILTER (WHERE x.id = e.id) AS total,
                                sum(m.debit) = round(sum(m.amount_currency) * coalesce(o.rate, 1), 2) AS exact
                            FROM apollo_finance_entries x JOIN accounts_account_move_lines m ON m.move_id = x.move_id AND m.debit > 0
                            WHERE x.operator_id = o.operator_id AND x.reverses_entry_id = o.id) ledger
                        WHERE n.operator_id = a.operator_id AND n.id = a.note_id
                            AND lines.copied AND lines.positions = r.positions AND ledger.exact
                            AND (n.base_amount, n.tax_amount, n.total_amount) = (r.base_amount, r.tax_amount, r.total_amount)
                            AND (n.base_amount, n.tax_amount, n.total_amount) = (lines.base, lines.tax, ledger.total)
                            AND (n.branch_id, n.customer_type, n.agency_id, n.reservation_id, n.customer_name, n.currency)
                                IS NOT DISTINCT FROM (i.branch_id, i.customer_type, i.agency_id, i.reservation_id, i.customer_name, i.currency)
                            AND (e.journal, e.entry_date, e.currency, e.branch_id, e.rate_id, e.rate)
                                IS NOT DISTINCT FROM ('credit_notes'::varchar, n.note_date, n.currency, n.branch_id, o.rate_id, o.rate)
                            AND n.note_date >= i.invoice_date
                            AND NOT EXISTS (SELECT 1 FROM accounts_account_move_lines m WHERE m.move_id = e.move_id AND NOT EXISTS (
                                SELECT 1 FROM accounts_account_move_lines s WHERE s.move_id = o.move_id AND s.account_id = m.account_id AND (s.debit > 0) = (m.credit > 0)))
                )) THEN
                    RAISE EXCEPTION 'The credit note does not match what was approved, its invoice or its entry' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_credit_note_lines_seal AFTER INSERT ON apollo_finance_credit_note_lines
                REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_seal_credit_note();
            CREATE FUNCTION apollo_finance_require_credit_note_lines() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_credit_note_lines l WHERE l.operator_id = NEW.operator_id AND l.note_id = NEW.id) THEN
                    RAISE EXCEPTION 'A credit note needs its lines' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_credit_notes_have_lines AFTER INSERT ON apollo_finance_credit_notes
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION apollo_finance_require_credit_note_lines();

            -- A credited service can be invoiced again, in the next round. Two invoices at once would take the same one.
            ALTER TABLE apollo_finance_invoice_lines ADD COLUMN round integer NOT NULL DEFAULT 1 CHECK (round > 0),
                DROP CONSTRAINT apollo_finance_invoice_lines_once;
            ALTER TABLE apollo_finance_invoice_lines ADD CONSTRAINT apollo_finance_invoice_lines_once UNIQUE (operator_id, service_id, round);
            CREATE FUNCTION apollo_finance_invoice_round() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                previous record;
            BEGIN
                SELECT l.invoice_id, l.position, l.round INTO previous FROM apollo_finance_invoice_lines l
                    WHERE l.operator_id = NEW.operator_id AND l.service_id = NEW.service_id ORDER BY l.round DESC LIMIT 1;
                IF FOUND AND NOT EXISTS (SELECT 1 FROM apollo_finance_credit_note_lines c
                    WHERE c.operator_id = NEW.operator_id AND c.invoice_id = previous.invoice_id AND c.position = previous.position) THEN
                    RAISE EXCEPTION 'The service is already invoiced' USING ERRCODE = '23505', CONSTRAINT = 'apollo_finance_invoice_lines_once';
                END IF;
                NEW.round := coalesce(previous.round, 0) + 1;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_invoice_lines_round BEFORE INSERT
                ON apollo_finance_invoice_lines FOR EACH ROW EXECUTE FUNCTION apollo_finance_invoice_round();
            SQL);
        $this->reseal(self::SEAL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_entries, apollo_finance_invoice_lines, apollo_finance_credit_requests, apollo_finance_credit_notes,
                apollo_finance_credit_note_lines IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_credit_requests) OR EXISTS (SELECT 1 FROM apollo_finance_entries WHERE reverses_entry_id IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cannot roll back the credit notes: requests or notes exist';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_invoice_lines_round ON apollo_finance_invoice_lines;
            ALTER TABLE apollo_finance_invoice_lines DROP CONSTRAINT apollo_finance_invoice_lines_once, DROP COLUMN round;
            ALTER TABLE apollo_finance_invoice_lines ADD CONSTRAINT apollo_finance_invoice_lines_once UNIQUE (operator_id, service_id);
            DROP TABLE apollo_finance_credit_note_lines, apollo_finance_credit_notes, apollo_finance_credit_requests;
            DROP FUNCTION apollo_finance_invoice_round(), apollo_finance_seal_credit_note(), apollo_finance_require_credit_note_lines();
            DROP INDEX apollo_finance_approvals_credit_note;
            SQL);
        $this->reseal(array_flip(self::SEAL));
        DB::unprepared('ALTER TABLE apollo_finance_entries DROP COLUMN reverses_entry_id');
    }

    /** @param array<string, string> $changes Each one must appear exactly once in the function that is installed. */
    private function reseal(array $changes): void
    {
        $definition = DB::selectOne("SELECT pg_get_functiondef('apollo_finance_seal_entry()'::regprocedure) AS source")->source;
        foreach ($changes as $from => $to) {
            if (substr_count($definition, $from) !== 1) {
                throw new RuntimeException('Unexpected seal of the finance entries.');
            }
            $definition = str_replace($from, $to, $definition);
        }
        DB::unprepared($definition);
    }
};
