<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            -- A bank statement compared with the ledger. While it is open its marks and notes change, and the log keeps every step.
            CREATE TABLE apollo_finance_bank_reconciliations (
                operator_id varchar(64) NOT NULL REFERENCES apollo_finance_books (operator_id),
                id uuid NOT NULL,
                branch_id varchar(64) NOT NULL,
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                statement_date date NOT NULL,
                statement_balance numeric(14,2) NOT NULL,
                entry_ids uuid[] NOT NULL DEFAULT '{}',
                items jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array'),
                status varchar(9) NOT NULL CHECK (status IN ('open', 'closed', 'discarded')),
                revision integer NOT NULL CHECK (revision > 0),
                opened_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                opened_at timestamptz NOT NULL,
                closed_by_user_id bigint REFERENCES users (id) ON DELETE RESTRICT,
                closed_at timestamptz,
                book_balance numeric(14,2),
                transit_ids uuid[],
                PRIMARY KEY (operator_id, id),
                CHECK (num_nonnulls(closed_by_user_id, closed_at, book_balance, transit_ids) = CASE status WHEN 'closed' THEN 4 ELSE 0 END)
            );
            CREATE UNIQUE INDEX apollo_finance_bank_reconciliations_open ON apollo_finance_bank_reconciliations (operator_id, branch_id, currency) WHERE status = 'open';
            CREATE INDEX apollo_finance_bank_reconciliations_listing ON apollo_finance_bank_reconciliations (operator_id, branch_id, currency, statement_date DESC);
            CREATE TRIGGER apollo_finance_bank_reconciliations_retain BEFORE DELETE OR TRUNCATE
                ON apollo_finance_bank_reconciliations FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- Movements of a bank up to a day that no closed reconciliation found in a statement.
            CREATE FUNCTION apollo_finance_unreconciled(operator varchar, branch varchar, box varchar, through date) RETURNS TABLE (entry_id uuid, amount numeric)
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT m.entry_id, sum(m.amount) FROM apollo_finance_box_movements m
                    WHERE (m.operator_id, m.branch_id, m.role) = (operator, branch, box) AND m.entry_date <= through
                        AND NOT EXISTS (SELECT 1 FROM apollo_finance_bank_reconciliations r WHERE (r.operator_id, r.branch_id, r.currency, r.status) = (m.operator_id, m.branch_id, m.currency, 'closed')
                            AND m.entry_id = ANY (r.entry_ids))
                    GROUP BY m.entry_id;
            $$;

            -- What the ledger says about each one: live while it is open, and as it was when it was closed.
            CREATE VIEW apollo_finance_bank_sheets AS
                SELECT r.*, box.role, now.book, now.transit, sums.transit_amount, sums.marked_amount, notes.items_amount,
                    r.statement_balance - (now.book - sums.transit_amount + notes.items_amount) AS unexplained_amount
                FROM apollo_finance_bank_reconciliations r
                CROSS JOIN LATERAL (SELECT 'bank_' || lower(r.currency) AS role) box
                CROSS JOIN LATERAL (SELECT coalesce(r.book_balance, apollo_finance_box_balance(r.operator_id, r.branch_id, box.role, r.statement_date)) AS book,
                    coalesce(r.transit_ids, (SELECT coalesce(array_agg(u.entry_id ORDER BY u.entry_id), '{}') FROM apollo_finance_unreconciled(r.operator_id, r.branch_id, box.role, r.statement_date) u
                        WHERE u.entry_id <> ALL (r.entry_ids))) AS transit) now
                CROSS JOIN LATERAL (SELECT coalesce(sum(m.amount) FILTER (WHERE m.entry_id = ANY (now.transit)), 0.00) AS transit_amount, coalesce(sum(m.amount) FILTER (WHERE m.entry_id = ANY (r.entry_ids)), 0.00) AS marked_amount
                    FROM apollo_finance_box_movements m WHERE (m.operator_id, m.branch_id, m.role) = (r.operator_id, r.branch_id, box.role) AND m.entry_id = ANY (now.transit || r.entry_ids)) sums
                CROSS JOIN LATERAL (SELECT coalesce(sum((i ->> 'amount')::numeric(14,2)), 0.00) AS items_amount FROM jsonb_array_elements(r.items) i) notes;

            -- A movement of the bank waits for the reconciliation that is being closed, and the other way around.
            CREATE FUNCTION apollo_finance_hold_banks() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                PERFORM apollo_finance_hold_box(NEW.operator_id, bank.branch_id, bank.role) FROM (SELECT DISTINCT a.branch_id, a.role FROM accounts_account_move_lines l
                    JOIN apollo_finance_accounts a ON a.operator_id = NEW.operator_id AND a.account_id = l.account_id AND a.role IN ('bank_dop', 'bank_usd')
                    WHERE l.move_id = NEW.move_id ORDER BY 1, 2) bank;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_entries_bank BEFORE INSERT
                ON apollo_finance_entries FOR EACH ROW EXECUTE FUNCTION apollo_finance_hold_banks();

            -- It only closes when everything is explained, and a closed one only opens again with a second person.
            CREATE FUNCTION apollo_finance_guard_bank_reconciliation() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                bank constant varchar := 'bank_' || lower(NEW.currency);
                fixed constant text[] := ARRAY['status', 'revision', 'closed_by_user_id', 'closed_at', 'book_balance', 'transit_ids'];
                pending record;
            BEGIN
                IF TG_OP = 'INSERT' THEN
                    IF NEW.status <> 'open' OR NEW.revision <> 1 OR NOT EXISTS (SELECT 1 FROM apollo_finance_accounts a WHERE (a.operator_id, a.branch_id, a.role) = (NEW.operator_id, NEW.branch_id, bank)) THEN
                        RAISE EXCEPTION 'A reconciliation starts open in an existing bank' USING ERRCODE = '23514';
                    END IF;
                ELSIF (NEW.operator_id, NEW.id, NEW.branch_id, NEW.currency, NEW.opened_by_user_id, NEW.opened_at) IS DISTINCT FROM (OLD.operator_id, OLD.id, OLD.branch_id, OLD.currency, OLD.opened_by_user_id, OLD.opened_at)
                    OR NEW.revision <> OLD.revision + 1 OR OLD.status = 'discarded' OR (NEW.status <> 'open' AND to_jsonb(NEW) - fixed IS DISTINCT FROM to_jsonb(OLD) - fixed) THEN
                    RAISE EXCEPTION 'A reconciliation keeps its bank and its history' USING ERRCODE = '23514';
                ELSIF OLD.status = 'closed' AND (NEW.status <> 'open' OR to_jsonb(NEW) - fixed IS DISTINCT FROM to_jsonb(OLD) - fixed OR NOT EXISTS (SELECT 1 FROM apollo_finance_approvals p
                    WHERE p.operator_id = OLD.operator_id AND p.kind = 'bank_reopening' AND p.subject_id = OLD.id AND p.subject_revision = OLD.revision AND p.status = 'approved')) THEN
                    RAISE EXCEPTION 'Reopening a reconciliation needs a second person' USING ERRCODE = '23514';
                END IF;
                IF NEW.status = 'discarded' THEN
                    RETURN NEW;
                END IF;
                PERFORM apollo_finance_hold_box(NEW.operator_id, NEW.branch_id, bank);
                IF EXISTS (SELECT 1 FROM apollo_finance_bank_reconciliations r WHERE (r.operator_id, r.branch_id, r.currency, r.status) = (NEW.operator_id, NEW.branch_id, NEW.currency, 'closed')
                    AND r.id <> NEW.id AND r.statement_date >= NEW.statement_date) THEN
                    RAISE EXCEPTION 'A later statement is already reconciled' USING ERRCODE = '23514';
                END IF;
                IF NEW.status = 'closed' THEN
                    SELECT count(*) FILTER (WHERE u.entry_id = ANY (NEW.entry_ids)) AS marked, coalesce(sum(u.amount) FILTER (WHERE u.entry_id <> ALL (NEW.entry_ids)), 0) AS transit_amount,
                        coalesce(array_agg(u.entry_id ORDER BY u.entry_id) FILTER (WHERE u.entry_id <> ALL (NEW.entry_ids)), '{}') AS transit
                        INTO pending FROM apollo_finance_unreconciled(NEW.operator_id, NEW.branch_id, bank, NEW.statement_date) u;
                    IF pending.marked <> cardinality(NEW.entry_ids) OR pending.transit <> NEW.transit_ids
                        OR NEW.book_balance <> apollo_finance_box_balance(NEW.operator_id, NEW.branch_id, bank, NEW.statement_date)
                        OR NEW.statement_balance <> NEW.book_balance - pending.transit_amount + (SELECT coalesce(sum((i ->> 'amount')::numeric(14,2)), 0) FROM jsonb_array_elements(NEW.items) i) THEN
                        RAISE EXCEPTION 'The statement does not match the ledger' USING ERRCODE = '23514';
                    END IF;
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_bank_reconciliations_guard BEFORE INSERT OR UPDATE
                ON apollo_finance_bank_reconciliations FOR EACH ROW EXECUTE FUNCTION apollo_finance_guard_bank_reconciliation();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_entries, apollo_finance_bank_reconciliations IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_bank_reconciliations) THEN
                    RAISE EXCEPTION 'Cannot roll back the bank reconciliations: a statement was compared';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_entries_bank ON apollo_finance_entries;
            DROP VIEW apollo_finance_bank_sheets;
            DROP FUNCTION apollo_finance_unreconciled(varchar, varchar, varchar, date), apollo_finance_hold_banks();
            DROP TABLE apollo_finance_bank_reconciliations;
            DROP FUNCTION apollo_finance_guard_bank_reconciliation();
            SQL);
    }
};
