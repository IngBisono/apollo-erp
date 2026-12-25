<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE INDEX apollo_finance_account_lines ON accounts_account_move_lines (account_id);

            -- What entered (positive) or left every cash box and bank, in its own currency. Only sealed entries count.
            CREATE VIEW apollo_finance_box_movements AS
                SELECT e.operator_id, a.branch_id, a.role, e.id AS entry_id, l.id AS line_id, e.number, e.entry_date, e.currency, e.reverses_entry_id,
                    m.reference AS description, l.name AS label, round(l.amount_currency, 2) AS amount
                FROM apollo_finance_accounts a
                JOIN accounts_account_move_lines l ON l.account_id = a.account_id
                JOIN accounts_account_moves m ON m.id = l.move_id
                JOIN apollo_finance_entries e ON e.operator_id = a.operator_id AND e.move_id = l.move_id
                WHERE a.role IN ('cash_dop', 'cash_usd', 'bank_dop', 'bank_usd');

            -- Everything that moves or counts one box waits for its turn until the transaction ends.
            CREATE FUNCTION apollo_finance_hold_box(operator varchar, branch varchar, box varchar) RETURNS void
                LANGUAGE sql SET search_path = pg_catalog, public AS $$
                SELECT pg_advisory_xact_lock(hashtextextended('apollo.finance.box.' || operator || '.' || branch || '.' || box, 0));
            $$;
            CREATE FUNCTION apollo_finance_box_balance(operator varchar, branch varchar, box varchar, through date) RETURNS numeric
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT coalesce(sum(m.amount), 0.00) FROM apollo_finance_box_movements m
                    WHERE (m.operator_id, m.branch_id, m.role) = (operator, branch, box) AND m.entry_date <= through;
            $$;
            -- The lowest balance at the end of a day, from the given one on: money already used later cannot leave before.
            CREATE FUNCTION apollo_finance_box_lowest(operator varchar, branch varchar, box varchar, since date) RETURNS numeric
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT least(apollo_finance_box_balance(operator, branch, box, since), min(days.balance)) FROM (
                    SELECT m.entry_date, sum(sum(m.amount)) OVER (ORDER BY m.entry_date) AS balance FROM apollo_finance_box_movements m
                        WHERE (m.operator_id, m.branch_id, m.role) = (operator, branch, box) GROUP BY m.entry_date) days
                    WHERE days.entry_date >= since;
            $$;

            CREATE TABLE apollo_finance_cash_closings (
                operator_id varchar(64) NOT NULL REFERENCES apollo_finance_books (operator_id),
                id uuid NOT NULL,
                branch_id varchar(64) NOT NULL,
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                closing_date date NOT NULL,
                counted_amount numeric(12,2) NOT NULL CHECK (counted_amount >= 0),
                expected_amount numeric(14,2) NOT NULL,
                difference_amount numeric(14,2) NOT NULL CHECK (difference_amount = counted_amount - expected_amount),
                reason varchar(500) CHECK (btrim(reason) <> ''),
                closed_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                closed_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                CHECK (difference_amount = 0 OR reason IS NOT NULL)
            );
            CREATE INDEX apollo_finance_cash_closings_listing ON apollo_finance_cash_closings (operator_id, branch_id, currency, closing_date DESC);

            -- The closing stays: the day can be counted again in another one.
            CREATE TABLE apollo_finance_cash_reopenings (
                operator_id varchar(64) NOT NULL,
                closing_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                reopened_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                reopened_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, closing_id),
                FOREIGN KEY (operator_id, closing_id) REFERENCES apollo_finance_cash_closings (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id)
            );

            ALTER TABLE apollo_finance_entries ADD COLUMN cash_closing_id uuid,
                ADD FOREIGN KEY (operator_id, cash_closing_id) REFERENCES apollo_finance_cash_closings (operator_id, id),
                ADD CONSTRAINT apollo_finance_entries_adjusts CHECK (cash_closing_id IS NULL OR num_nonnulls(reverses_entry_id, receipt_entry_id, invoice_entry_id) = 0);
            CREATE UNIQUE INDEX apollo_finance_entries_of_closing ON apollo_finance_entries (operator_id, cash_closing_id) WHERE cash_closing_id IS NOT NULL;

            CREATE TABLE apollo_finance_cash_adjustments (
                operator_id varchar(64) NOT NULL,
                closing_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                adjusted_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                adjusted_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, closing_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, closing_id) REFERENCES apollo_finance_cash_closings (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TABLE apollo_finance_deposits (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                entry_id uuid NOT NULL,
                branch_id varchar(64) NOT NULL,
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                deposit_date date NOT NULL,
                reference varchar(120) NOT NULL CHECK (btrim(reference) <> ''),
                registered_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                registered_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );
            CREATE INDEX apollo_finance_deposits_listing ON apollo_finance_deposits (operator_id, deposit_date DESC, registered_at DESC);

            CREATE TABLE apollo_finance_deposit_reversals (
                operator_id varchar(64) NOT NULL,
                deposit_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                reversal_date date NOT NULL,
                reversed_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                reversed_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, deposit_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, deposit_id) REFERENCES apollo_finance_deposits (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TRIGGER apollo_finance_cash_closings_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_cash_closings FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_cash_reopenings_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_cash_reopenings FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_cash_adjustments_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_cash_adjustments FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_deposits_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_deposits FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_deposit_reversals_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_deposit_reversals FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- A count covers everything up to its day, so the last one that was not reopened closes the earlier days too.
            CREATE FUNCTION apollo_finance_closed_through(operator varchar, branch varchar, box varchar) RETURNS date
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT max(c.closing_date) FROM apollo_finance_cash_closings c
                    WHERE (c.operator_id, c.branch_id, 'cash_' || lower(c.currency)) = (operator, branch, box)
                        AND NOT EXISTS (SELECT 1 FROM apollo_finance_cash_reopenings r WHERE r.operator_id = c.operator_id AND r.closing_id = c.id);
            $$;
            CREATE FUNCTION apollo_finance_is_last_closing(operator varchar, closing uuid) RETURNS boolean
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT EXISTS (SELECT 1 FROM apollo_finance_cash_closings c WHERE c.operator_id = operator AND c.id = closing
                    AND c.closing_date = apollo_finance_closed_through(c.operator_id, c.branch_id, 'cash_' || lower(c.currency))
                    AND NOT EXISTS (SELECT 1 FROM apollo_finance_cash_reopenings r WHERE r.operator_id = c.operator_id AND r.closing_id = c.id));
            $$;

            -- Whatever moves cash, no entry reaches a day that was already counted. Only the approved difference of that count does.
            CREATE FUNCTION apollo_finance_require_open_box() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                box record;
            BEGIN
                FOR box IN SELECT DISTINCT a.branch_id, a.role FROM accounts_account_move_lines l
                    JOIN apollo_finance_accounts a ON a.operator_id = NEW.operator_id AND a.account_id = l.account_id AND a.role IN ('cash_dop', 'cash_usd')
                    WHERE l.move_id = NEW.move_id ORDER BY 1, 2 LOOP
                    PERFORM apollo_finance_hold_box(NEW.operator_id, box.branch_id, box.role);
                    IF NEW.entry_date <= apollo_finance_closed_through(NEW.operator_id, box.branch_id, box.role)
                        AND NOT (NEW.cash_closing_id IS NOT NULL AND apollo_finance_is_last_closing(NEW.operator_id, NEW.cash_closing_id)) THEN
                        RAISE EXCEPTION 'The cash box is already closed on that day' USING ERRCODE = '23514';
                    END IF;
                END LOOP;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_entries_box BEFORE INSERT
                ON apollo_finance_entries FOR EACH ROW EXECUTE FUNCTION apollo_finance_require_open_box();

            CREATE FUNCTION apollo_finance_seal_cash_closing() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                box constant varchar := 'cash_' || lower(NEW.currency);
            BEGIN
                PERFORM apollo_finance_hold_box(NEW.operator_id, NEW.branch_id, box);
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_accounts a WHERE (a.operator_id, a.branch_id, a.role) = (NEW.operator_id, NEW.branch_id, box))
                    OR NEW.closing_date <= apollo_finance_closed_through(NEW.operator_id, NEW.branch_id, box)
                    OR NEW.expected_amount <> apollo_finance_box_balance(NEW.operator_id, NEW.branch_id, box, NEW.closing_date) THEN
                    RAISE EXCEPTION 'The cash closing does not match its box' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_cash_closings_seal BEFORE INSERT
                ON apollo_finance_cash_closings FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_cash_closing();

            CREATE FUNCTION apollo_finance_seal_cash_reopening() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT apollo_finance_is_last_closing(NEW.operator_id, NEW.closing_id) OR NOT EXISTS (SELECT 1 FROM apollo_finance_approvals p
                    WHERE p.operator_id = NEW.operator_id AND p.id = NEW.approval_id AND p.kind = 'cash_reopening' AND p.subject_id = NEW.closing_id
                        AND p.status = 'approved' AND p.decided_by_user_id = NEW.reopened_by_user_id) THEN
                    RAISE EXCEPTION 'The reopening does not match what was approved' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_cash_reopenings_seal BEFORE INSERT
                ON apollo_finance_cash_reopenings FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_cash_reopening();

            -- The entry moves the difference that was counted, and leaves the box with what was in it.
            CREATE FUNCTION apollo_finance_seal_cash_adjustment() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_cash_closings c
                    JOIN apollo_finance_approvals p ON p.operator_id = c.operator_id AND p.id = NEW.approval_id AND p.kind = 'cash_difference'
                        AND p.subject_id = c.id AND p.status = 'approved' AND p.decided_by_user_id = NEW.adjusted_by_user_id
                    JOIN apollo_finance_entries e ON e.operator_id = c.operator_id AND e.id = NEW.entry_id AND e.cash_closing_id = c.id
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = ('cash_' || lower(c.currency), c.branch_id, c.closing_date, c.currency)
                    CROSS JOIN LATERAL (SELECT count(*) AS lines, sum(m.amount_currency) FILTER (WHERE a.role = e.journal) AS counted,
                            -sum(m.amount_currency) FILTER (WHERE a.role = 'cash_difference') AS explained
                        FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE c.operator_id = NEW.operator_id AND c.id = NEW.closing_id AND (ledger.lines, ledger.counted, ledger.explained) = (2, c.difference_amount, c.difference_amount)) THEN
                    RAISE EXCEPTION 'The adjustment does not match what was approved, its closing or its entry' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_cash_adjustments_seal BEFORE INSERT
                ON apollo_finance_cash_adjustments FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_cash_adjustment();

            CREATE FUNCTION apollo_finance_require_adjustment() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_cash_adjustments a WHERE a.operator_id = NEW.operator_id AND a.entry_id = NEW.id) THEN
                    RAISE EXCEPTION 'An entry in a closed day needs its approved adjustment' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_entries_have_adjustment AFTER INSERT ON apollo_finance_entries
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.cash_closing_id IS NOT NULL) EXECUTE FUNCTION apollo_finance_require_adjustment();

            -- From the cash box to the bank of the same branch and currency, and never more than what was in the box.
            CREATE FUNCTION apollo_finance_seal_deposit() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                box constant varchar := 'cash_' || lower(NEW.currency);
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_entries e
                    CROSS JOIN LATERAL (SELECT count(*) AS lines, -sum(m.amount) FILTER (WHERE m.role = box) AS taken, sum(m.amount) FILTER (WHERE m.role = 'bank_' || lower(NEW.currency)) AS deposited
                        FROM apollo_finance_box_movements m WHERE m.operator_id = e.operator_id AND m.entry_id = e.id AND m.branch_id = NEW.branch_id) ledger
                    WHERE e.operator_id = NEW.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id IS NULL
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = (box, NEW.branch_id, NEW.deposit_date, NEW.currency)
                        AND (ledger.lines, ledger.taken, ledger.deposited) = (2, NEW.amount, NEW.amount))
                    OR apollo_finance_box_lowest(NEW.operator_id, NEW.branch_id, box, NEW.deposit_date) < 0 THEN
                    RAISE EXCEPTION 'The deposit does not match its entry or its cash box' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_deposits_seal BEFORE INSERT
                ON apollo_finance_deposits FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_deposit();

            CREATE FUNCTION apollo_finance_seal_deposit_reversal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_deposits d
                    JOIN apollo_finance_approvals p ON p.operator_id = d.operator_id AND p.id = NEW.approval_id AND p.kind = 'deposit_reversal'
                        AND p.subject_id = d.id AND p.status = 'approved' AND p.decided_by_user_id = NEW.reversed_by_user_id
                    JOIN apollo_finance_entries o ON o.operator_id = d.operator_id AND o.id = d.entry_id
                    JOIN apollo_finance_entries e ON e.operator_id = d.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id = o.id
                    WHERE d.operator_id = NEW.operator_id AND d.id = NEW.deposit_id AND NEW.reversal_date >= d.deposit_date
                        AND (e.journal, e.branch_id, e.entry_date, e.currency) = (o.journal, o.branch_id, NEW.reversal_date, o.currency)
                        AND e.rate IS NOT DISTINCT FROM o.rate
                        AND NOT EXISTS (
                            (SELECT m.account_id, m.debit, m.credit, m.amount_currency FROM accounts_account_move_lines m WHERE m.move_id = e.move_id)
                            EXCEPT ALL (SELECT s.account_id, s.credit, s.debit, -s.amount_currency FROM accounts_account_move_lines s WHERE s.move_id = o.move_id))) THEN
                    RAISE EXCEPTION 'The reversal does not match what was approved or its deposit' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_deposit_reversals_seal BEFORE INSERT
                ON apollo_finance_deposit_reversals FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_deposit_reversal();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_entries, apollo_finance_cash_closings, apollo_finance_deposits IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_cash_closings) OR EXISTS (SELECT 1 FROM apollo_finance_deposits) THEN
                    RAISE EXCEPTION 'Cannot roll back the cash boxes: a day was closed or money was deposited';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_entries_box ON apollo_finance_entries;
            DROP TRIGGER apollo_finance_entries_have_adjustment ON apollo_finance_entries;
            DROP TABLE apollo_finance_deposit_reversals, apollo_finance_deposits, apollo_finance_cash_adjustments, apollo_finance_cash_reopenings;
            ALTER TABLE apollo_finance_entries DROP COLUMN cash_closing_id;
            DROP TABLE apollo_finance_cash_closings;
            DROP FUNCTION apollo_finance_require_open_box(), apollo_finance_require_adjustment(), apollo_finance_seal_cash_closing(), apollo_finance_seal_cash_reopening(),
                apollo_finance_seal_cash_adjustment(), apollo_finance_seal_deposit(), apollo_finance_seal_deposit_reversal(), apollo_finance_is_last_closing(varchar, uuid),
                apollo_finance_closed_through(varchar, varchar, varchar), apollo_finance_box_lowest(varchar, varchar, varchar, date),
                apollo_finance_box_balance(varchar, varchar, varchar, date), apollo_finance_hold_box(varchar, varchar, varchar);
            DROP VIEW apollo_finance_box_movements;
            DROP INDEX apollo_finance_account_lines;
            SQL);
    }
};
