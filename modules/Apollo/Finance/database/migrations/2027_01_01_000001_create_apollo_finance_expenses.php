<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_expenses (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                entry_id uuid NOT NULL,
                branch_id varchar(64) NOT NULL CHECK (branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                method varchar(8) NOT NULL CHECK (method IN ('cash', 'transfer')),
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                expense_date date NOT NULL,
                category varchar(24) NOT NULL CHECK (category IN ('vehicle_wash', 'souvenirs', 'fuel', 'tolls', 'parking', 'other')),
                description varchar(200) CHECK (description IS NULL OR btrim(description) <> ''),
                recipient varchar(120) NOT NULL CHECK (btrim(recipient) <> ''),
                reservation_id uuid,
                reservation_code varchar(16),
                merchant varchar(120) CHECK (merchant IS NULL OR btrim(merchant) <> ''),
                receipt_number varchar(60) CHECK (receipt_number IS NULL OR btrim(receipt_number) <> ''),
                merchant_key text CHECK (merchant_key IS NULL OR (merchant_key <> '' AND merchant_key !~ '\s')),
                receipt_number_key text CHECK (receipt_number_key IS NULL OR (receipt_number_key <> '' AND receipt_number_key !~ '\s')),
                receipt_round integer NOT NULL DEFAULT 1 CHECK (receipt_round > 0),
                no_receipt_reason varchar(500) CHECK (no_receipt_reason IS NULL OR btrim(no_receipt_reason) <> ''),
                registered_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                registered_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                CONSTRAINT apollo_finance_expenses_receipt UNIQUE (operator_id, merchant_key, receipt_number_key, receipt_round),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                CHECK ((reservation_id IS NULL) = (reservation_code IS NULL)),
                CHECK (category <> 'other' OR description IS NOT NULL),
                CHECK (
                    (merchant IS NOT NULL AND receipt_number IS NOT NULL AND merchant_key IS NOT NULL AND receipt_number_key IS NOT NULL AND no_receipt_reason IS NULL)
                    OR (merchant IS NULL AND receipt_number IS NULL AND merchant_key IS NULL AND receipt_number_key IS NULL AND no_receipt_reason IS NOT NULL)
                )
            );
            CREATE INDEX apollo_finance_expenses_listing ON apollo_finance_expenses (operator_id, expense_date DESC, registered_at DESC);
            CREATE INDEX apollo_finance_expenses_category ON apollo_finance_expenses (operator_id, category, expense_date DESC);

            CREATE TABLE apollo_finance_expense_voids (
                operator_id varchar(64) NOT NULL,
                expense_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                void_date date NOT NULL,
                voided_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                voided_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, expense_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, expense_id) REFERENCES apollo_finance_expenses (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TRIGGER apollo_finance_expenses_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_expenses FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_expense_voids_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_expense_voids FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- A registered expense keeps its receipt number until a second person approves its void.
            CREATE FUNCTION apollo_finance_expense_stands(operator varchar, expense uuid) RETURNS boolean
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT NOT EXISTS (SELECT 1 FROM apollo_finance_expense_voids v WHERE v.operator_id = operator AND v.expense_id = expense);
            $$;

            CREATE FUNCTION apollo_finance_expense_receipt_round() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                previous record;
            BEGIN
                SELECT x.id, x.receipt_round INTO previous FROM apollo_finance_expenses x
                    WHERE x.operator_id = NEW.operator_id
                        AND x.merchant_key = NEW.merchant_key
                        AND x.receipt_number_key = NEW.receipt_number_key
                    ORDER BY x.receipt_round DESC LIMIT 1;
                IF FOUND AND apollo_finance_expense_stands(NEW.operator_id, previous.id) THEN
                    RAISE EXCEPTION 'That expense receipt is already registered' USING ERRCODE = '23505', CONSTRAINT = 'apollo_finance_expenses_receipt';
                END IF;
                NEW.receipt_round := coalesce(previous.receipt_round, 0) + 1;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_expenses_round BEFORE INSERT
                ON apollo_finance_expenses FOR EACH ROW WHEN (NEW.receipt_number_key IS NOT NULL) EXECUTE FUNCTION apollo_finance_expense_receipt_round();

            CREATE FUNCTION apollo_finance_seal_expense() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                box constant varchar := (CASE NEW.method WHEN 'cash' THEN 'cash_' ELSE 'bank_' END) || lower(NEW.currency);
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_entries e
                    CROSS JOIN LATERAL (SELECT count(*) AS lines,
                            sum(m.amount_currency) FILTER (WHERE a.role = 'expense_' || NEW.category AND m.debit > 0) AS spent,
                            -sum(m.amount_currency) FILTER (WHERE a.role = box AND m.credit > 0) AS paid
                        FROM accounts_account_move_lines m
                        JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE e.operator_id = NEW.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id IS NULL
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = (box, NEW.branch_id, NEW.expense_date, NEW.currency)
                        AND (ledger.lines, ledger.spent, ledger.paid) = (2, NEW.amount, NEW.amount))
                    OR (NEW.method = 'cash' AND apollo_finance_box_lowest(NEW.operator_id, NEW.branch_id, box, NEW.expense_date) < 0) THEN
                    RAISE EXCEPTION 'The expense does not match its entry or its cash box' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_expenses_seal BEFORE INSERT
                ON apollo_finance_expenses FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_expense();

            CREATE FUNCTION apollo_finance_seal_expense_void() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_expenses x
                    JOIN apollo_finance_approvals p ON p.operator_id = x.operator_id AND p.id = NEW.approval_id AND p.kind = 'expense_void'
                        AND p.subject_id = x.id AND p.status = 'approved' AND p.decided_by_user_id = NEW.voided_by_user_id
                    JOIN apollo_finance_entries o ON o.operator_id = x.operator_id AND o.id = x.entry_id
                    JOIN apollo_finance_entries e ON e.operator_id = x.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id = o.id
                    WHERE x.operator_id = NEW.operator_id AND x.id = NEW.expense_id AND NEW.void_date >= x.expense_date
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = (o.journal, o.branch_id, NEW.void_date, o.currency)
                        AND e.rate IS NOT DISTINCT FROM o.rate
                        AND NOT EXISTS (
                            (SELECT m.account_id, m.debit, m.credit, m.amount_currency FROM accounts_account_move_lines m WHERE m.move_id = e.move_id)
                            EXCEPT ALL (SELECT s.account_id, s.credit, s.debit, -s.amount_currency FROM accounts_account_move_lines s WHERE s.move_id = o.move_id))) THEN
                    RAISE EXCEPTION 'The void does not match what was approved or its expense' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_expense_voids_seal BEFORE INSERT
                ON apollo_finance_expense_voids FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_expense_void();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_entries, apollo_finance_expenses IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_expenses) THEN
                    RAISE EXCEPTION 'Cannot roll back expenses: registered expenses exist';
                END IF;
            END $$;
            DROP TABLE apollo_finance_expense_voids, apollo_finance_expenses;
            DROP FUNCTION apollo_finance_expense_stands(varchar, uuid), apollo_finance_expense_receipt_round(), apollo_finance_seal_expense(), apollo_finance_seal_expense_void();
            SQL);
    }
};
