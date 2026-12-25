<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_books (
                operator_id varchar(64) PRIMARY KEY CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                company_id bigint NOT NULL UNIQUE REFERENCES companies (id) ON DELETE RESTRICT
            );
            CREATE TABLE apollo_finance_accounts (
                operator_id varchar(64) NOT NULL REFERENCES apollo_finance_books (operator_id),
                role varchar(40) NOT NULL CHECK (role ~ '^[a-z][a-z0-9_]{1,39}$'),
                branch_id varchar(64) NOT NULL DEFAULT '' CHECK (branch_id = '' OR branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                currency varchar(3) CHECK (currency IN ('DOP', 'USD')),
                account_id bigint NOT NULL UNIQUE REFERENCES accounts_accounts (id) ON DELETE RESTRICT,
                PRIMARY KEY (operator_id, role, branch_id)
            );
            CREATE TABLE apollo_finance_journals (
                operator_id varchar(64) NOT NULL REFERENCES apollo_finance_books (operator_id),
                role varchar(40) NOT NULL CHECK (role ~ '^[a-z][a-z0-9_]{1,39}$'),
                branch_id varchar(64) NOT NULL DEFAULT '' CHECK (branch_id = '' OR branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                journal_id bigint NOT NULL UNIQUE REFERENCES accounts_journals (id) ON DELETE RESTRICT,
                PRIMARY KEY (operator_id, role, branch_id)
            );

            CREATE TABLE apollo_finance_operations (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                operation_id uuid NOT NULL,
                entity varchar(40) NOT NULL,
                entity_id uuid NOT NULL,
                action varchar(40) NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, entity, entity_id, revision)
            );

            CREATE TABLE apollo_finance_exchange_rates (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                rate_date date NOT NULL,
                currency varchar(3) NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
                rate numeric(18,8) NOT NULL CHECK (rate > 0),
                status varchar(8) NOT NULL CHECK (status IN ('proposed', 'approved')),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, currency, rate_date)
            );

            CREATE TABLE apollo_finance_entries (
                operator_id varchar(64) NOT NULL REFERENCES apollo_finance_books (operator_id),
                id uuid NOT NULL,
                move_id bigint NOT NULL UNIQUE REFERENCES accounts_account_moves (id) ON DELETE RESTRICT,
                number varchar(120) NOT NULL,
                journal varchar(40) NOT NULL,
                branch_id varchar(64) CHECK (branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                entry_date date NOT NULL,
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                rate_id uuid,
                rate numeric(18,8),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, number),
                CHECK ((currency = 'DOP') = (rate_id IS NULL) AND (rate_id IS NULL) = (rate IS NULL)),
                FOREIGN KEY (operator_id, rate_id) REFERENCES apollo_finance_exchange_rates (operator_id, id)
            );
            CREATE INDEX apollo_finance_entries_listing ON apollo_finance_entries (operator_id, entry_date DESC, number DESC);
            CREATE INDEX apollo_finance_entries_rate ON apollo_finance_entries (operator_id, rate_id) WHERE rate_id IS NOT NULL;

            CREATE FUNCTION apollo_finance_retain() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Finance records must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_finance_operations_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_operations FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_entries_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_entries FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_exchange_rates_retain BEFORE DELETE OR TRUNCATE
                ON apollo_finance_exchange_rates FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_books_retain BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_books FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_accounts_retain BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_accounts FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_journals_retain BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_journals FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- A rate stops changing with the first entry that uses it.
            CREATE FUNCTION apollo_finance_freeze_rate() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF (NEW.operator_id, NEW.id, NEW.currency, NEW.rate_date) IS DISTINCT FROM (OLD.operator_id, OLD.id, OLD.currency, OLD.rate_date)
                    OR EXISTS (SELECT 1 FROM apollo_finance_entries e WHERE e.operator_id = OLD.operator_id AND e.rate_id = OLD.id) THEN
                    RAISE EXCEPTION 'A used exchange rate cannot change' USING ERRCODE = '23514', CONSTRAINT = 'apollo_finance_rate_used';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_exchange_rates_freeze BEFORE UPDATE
                ON apollo_finance_exchange_rates FOR EACH ROW EXECUTE FUNCTION apollo_finance_freeze_rate();

            -- Inserting the Apollo record seals the move: it must already be posted, balanced and valued at the approved rate.
            CREATE FUNCTION apollo_finance_seal_entry() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                totals record;
            BEGIN
                PERFORM 1 FROM accounts_account_moves m
                    JOIN apollo_finance_books b ON b.operator_id = NEW.operator_id AND b.company_id = m.company_id
                    JOIN apollo_finance_journals j ON j.operator_id = NEW.operator_id AND j.journal_id = m.journal_id AND j.role = NEW.journal
                        AND j.branch_id IN ('', coalesce(NEW.branch_id, ''))
                    WHERE m.id = NEW.move_id AND m.state = 'posted' AND m.move_type = 'entry' AND m.date = NEW.entry_date AND m.name = NEW.number
                    FOR UPDATE OF m;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'The ledger move does not match the finance entry' USING ERRCODE = '23514';
                END IF;
                IF NEW.rate_id IS NOT NULL THEN
                    PERFORM 1 FROM apollo_finance_exchange_rates r
                        WHERE r.operator_id = NEW.operator_id AND r.id = NEW.rate_id AND r.status = 'approved'
                            AND r.rate_date = NEW.entry_date AND r.currency = NEW.currency AND r.rate = NEW.rate
                        FOR SHARE;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'The entry needs the approved rate of its date' USING ERRCODE = '23514';
                    END IF;
                END IF;
                SELECT sum(l.debit) AS debit, sum(l.credit) AS credit,
                    sum(l.amount_currency) FILTER (WHERE l.debit > 0) AS debit_amount,
                    -sum(l.amount_currency) FILTER (WHERE l.credit > 0) AS credit_amount,
                    bool_and(l.parent_state = 'posted' AND l.company_id = m.company_id AND l.journal_id = m.journal_id AND l.date = m.date
                        AND a.account_id IS NOT NULL AND c.name = NEW.currency
                        AND l.debit >= 0 AND l.credit >= 0 AND (l.debit = 0) <> (l.credit = 0) AND l.balance = l.debit - l.credit
                        AND l.balance = round(l.balance, 2) AND l.amount_currency = round(l.amount_currency, 2)
                        AND abs(l.balance - l.amount_currency * coalesce(NEW.rate, 1)) < 0.01) AS valid
                    INTO totals
                    FROM accounts_account_move_lines l
                    JOIN accounts_account_moves m ON m.id = l.move_id
                    JOIN currencies c ON c.id = l.currency_id
                    LEFT JOIN apollo_finance_accounts a ON a.operator_id = NEW.operator_id AND a.account_id = l.account_id
                        AND a.branch_id IN ('', coalesce(NEW.branch_id, ''))
                    WHERE l.move_id = NEW.move_id;
                IF totals.valid IS NOT TRUE OR totals.debit <> totals.credit OR totals.debit_amount <> totals.credit_amount
                    OR totals.debit <> round(totals.debit_amount * coalesce(NEW.rate, 1), 2) THEN
                    RAISE EXCEPTION 'The ledger move is not balanced at the approved rate' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_entries_seal BEFORE INSERT
                ON apollo_finance_entries FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_entry();

            -- AureusERP keeps writing balances, payment state and matching on a sealed move. Everything else is frozen,
            -- and listing what may change keeps columns added by a later AureusERP version frozen too.
            CREATE FUNCTION apollo_finance_freeze_move() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                mutable constant text[] := ARRAY['amount_residual', 'amount_residual_signed', 'payment_state', 'updated_at',
                    'invoice_partner_display_name', 'access_token', 'is_move_sent', 'sending_data', 'checked'];
            BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_entries e WHERE e.move_id = OLD.id)
                    AND (TG_OP = 'DELETE' OR to_jsonb(NEW) - mutable IS DISTINCT FROM to_jsonb(OLD) - mutable) THEN
                    RAISE EXCEPTION 'A posted finance entry cannot change' USING ERRCODE = '23514';
                END IF;
                RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
            END;
            $$;
            CREATE TRIGGER apollo_finance_moves_freeze BEFORE UPDATE OR DELETE
                ON accounts_account_moves FOR EACH ROW EXECUTE FUNCTION apollo_finance_freeze_move();

            CREATE FUNCTION apollo_finance_freeze_line() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                mutable constant text[] := ARRAY['amount_residual', 'amount_residual_currency', 'reconciled', 'reconcile_id',
                    'full_reconcile_id', 'matching_number', 'statement_id', 'statement_line_id', 'updated_at'];
            BEGIN
                IF TG_OP = 'UPDATE' AND to_jsonb(NEW) - mutable IS NOT DISTINCT FROM to_jsonb(OLD) - mutable THEN
                    RETURN NEW;
                END IF;
                IF EXISTS (SELECT 1 FROM apollo_finance_entries e
                    WHERE (TG_OP <> 'INSERT' AND e.move_id = OLD.move_id) OR (TG_OP <> 'DELETE' AND e.move_id = NEW.move_id)) THEN
                    RAISE EXCEPTION 'A posted finance entry cannot change' USING ERRCODE = '23514';
                END IF;
                RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
            END;
            $$;
            CREATE TRIGGER apollo_finance_lines_freeze BEFORE INSERT OR UPDATE OR DELETE
                ON accounts_account_move_lines FOR EACH ROW EXECUTE FUNCTION apollo_finance_freeze_line();

            CREATE FUNCTION apollo_finance_refuse_truncate() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_entries) THEN
                    RAISE EXCEPTION 'A posted finance entry cannot change' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_moves_no_truncate BEFORE TRUNCATE
                ON accounts_account_moves FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_refuse_truncate();
            CREATE TRIGGER apollo_finance_lines_no_truncate BEFORE TRUNCATE
                ON accounts_account_move_lines FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_refuse_truncate();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_books, apollo_finance_accounts, apollo_finance_journals, apollo_finance_operations,
                apollo_finance_exchange_rates, apollo_finance_entries IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                -- Without these links the accounts and journals of a provisioned catalog would be orphans in AureusERP.
                IF EXISTS (SELECT 1 FROM apollo_finance_books) OR EXISTS (SELECT 1 FROM apollo_finance_accounts)
                    OR EXISTS (SELECT 1 FROM apollo_finance_journals) OR EXISTS (SELECT 1 FROM apollo_finance_operations) OR EXISTS (SELECT 1 FROM apollo_finance_exchange_rates)
                    OR EXISTS (SELECT 1 FROM apollo_finance_entries) THEN
                    RAISE EXCEPTION 'Cannot roll back the finance ledger: a provisioned catalog, operations, exchange rates or entries exist';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_moves_no_truncate ON accounts_account_moves;
            DROP TRIGGER apollo_finance_moves_freeze ON accounts_account_moves;
            DROP TRIGGER apollo_finance_lines_no_truncate ON accounts_account_move_lines;
            DROP TRIGGER apollo_finance_lines_freeze ON accounts_account_move_lines;
            DROP TABLE apollo_finance_entries, apollo_finance_exchange_rates, apollo_finance_operations, apollo_finance_journals,
                apollo_finance_accounts, apollo_finance_books;
            DROP FUNCTION apollo_finance_refuse_truncate(), apollo_finance_freeze_line(), apollo_finance_freeze_move(),
                apollo_finance_seal_entry(), apollo_finance_freeze_rate(), apollo_finance_retain();
            SQL);
    }
};
