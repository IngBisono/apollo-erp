<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_receipts (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                entry_id uuid NOT NULL,
                branch_id varchar(64) NOT NULL,
                agency_id uuid,
                reservation_id uuid,
                customer_name varchar(255) NOT NULL CHECK (btrim(customer_name) <> ''),
                method varchar(8) NOT NULL CHECK (method IN ('cash', 'transfer', 'terminal')),
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                receipt_date date NOT NULL,
                reference varchar(120) CHECK (btrim(reference) <> ''),
                registered_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                registered_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                CHECK (num_nonnulls(agency_id, reservation_id) = 1),
                CHECK (method = 'cash' OR reference IS NOT NULL)
            );
            CREATE INDEX apollo_finance_receipts_listing ON apollo_finance_receipts (operator_id, receipt_date DESC, registered_at DESC);
            CREATE INDEX apollo_finance_receipts_agency ON apollo_finance_receipts (operator_id, agency_id, receipt_date DESC) WHERE agency_id IS NOT NULL;
            CREATE INDEX apollo_finance_receipts_reservation ON apollo_finance_receipts (operator_id, reservation_id) WHERE reservation_id IS NOT NULL;

            CREATE TABLE apollo_finance_receipt_reversals (
                operator_id varchar(64) NOT NULL,
                receipt_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                reversal_date date NOT NULL,
                reversed_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                reversed_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, receipt_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, receipt_id) REFERENCES apollo_finance_receipts (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );
            CREATE INDEX apollo_finance_approvals_subject ON apollo_finance_approvals (operator_id, subject_id, kind);

            CREATE TRIGGER apollo_finance_receipts_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_receipts FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_receipt_reversals_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_receipt_reversals FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- The whole amount enters one box or bank of the branch and is owed to the customer.
            CREATE FUNCTION apollo_finance_seal_receipt() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                box constant text := CASE NEW.method WHEN 'cash' THEN 'cash_' ELSE 'bank_' END || lower(NEW.currency);
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_entries e
                    CROSS JOIN LATERAL (SELECT count(*) AS lines, sum(m.amount_currency) FILTER (WHERE a.role = box AND a.branch_id = NEW.branch_id AND m.debit > 0) AS received,
                            -sum(m.amount_currency) FILTER (WHERE a.role = 'customer_advances' AND m.credit > 0) AS owed
                        FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE e.operator_id = NEW.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id IS NULL
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = (box, NEW.branch_id, NEW.receipt_date, NEW.currency)
                        AND (ledger.lines, ledger.received, ledger.owed) = (2, NEW.amount, NEW.amount)) THEN
                    RAISE EXCEPTION 'The receipt does not match its entry' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_receipts_seal BEFORE INSERT
                ON apollo_finance_receipts FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_receipt();

            -- A second person approved it, and its entry takes back the whole receipt.
            CREATE FUNCTION apollo_finance_seal_receipt_reversal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_receipts r
                    JOIN apollo_finance_approvals p ON p.operator_id = r.operator_id AND p.id = NEW.approval_id AND p.kind = 'receipt_reversal'
                        AND p.subject_id = r.id AND p.status = 'approved' AND p.decided_by_user_id = NEW.reversed_by_user_id
                    JOIN apollo_finance_entries o ON o.operator_id = r.operator_id AND o.id = r.entry_id
                    JOIN apollo_finance_entries e ON e.operator_id = r.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id = o.id
                    WHERE r.operator_id = NEW.operator_id AND r.id = NEW.receipt_id AND NEW.reversal_date >= r.receipt_date
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = (o.journal, o.branch_id, NEW.reversal_date, o.currency)
                        AND e.rate IS NOT DISTINCT FROM o.rate
                        AND NOT EXISTS (
                            (SELECT m.account_id, m.debit, m.credit, m.amount_currency FROM accounts_account_move_lines m WHERE m.move_id = e.move_id)
                            EXCEPT ALL (SELECT s.account_id, s.credit, s.debit, -s.amount_currency FROM accounts_account_move_lines s WHERE s.move_id = o.move_id))) THEN
                    RAISE EXCEPTION 'The reversal does not match what was approved or its receipt' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_receipt_reversals_seal BEFORE INSERT
                ON apollo_finance_receipt_reversals FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_receipt_reversal();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_receipts, apollo_finance_receipt_reversals IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_receipts) THEN
                    RAISE EXCEPTION 'Cannot roll back the receipts: money was received';
                END IF;
            END $$;
            DROP TABLE apollo_finance_receipt_reversals, apollo_finance_receipts;
            DROP FUNCTION apollo_finance_seal_receipt(), apollo_finance_seal_receipt_reversal();
            DROP INDEX apollo_finance_approvals_subject;
            SQL);
    }
};
