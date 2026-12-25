<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_finance_periods (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                month varchar(7) NOT NULL CHECK (month ~ '^[2-9][0-9]{3}-(0[1-9]|1[0-2])$'),
                status varchar(6) NOT NULL CHECK (status IN ('open', 'closed')),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, month)
            );

            CREATE TABLE apollo_finance_approvals (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                kind varchar(40) NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
                subject_id uuid NOT NULL,
                subject_revision integer NOT NULL CHECK (subject_revision > 0),
                subject varchar(200) NOT NULL,
                reason varchar(500) NOT NULL CHECK (btrim(reason) <> ''),
                status varchar(8) NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
                requested_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                requested_by_membership_id uuid NOT NULL,
                requested_at timestamptz NOT NULL,
                decided_by_user_id bigint REFERENCES users (id) ON DELETE RESTRICT,
                decided_by_membership_id uuid,
                decided_at timestamptz,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                CHECK (num_nonnulls(decided_by_user_id, decided_by_membership_id, decided_at) = CASE status WHEN 'pending' THEN 0 ELSE 3 END),
                CONSTRAINT apollo_finance_approvals_second_person CHECK (decided_by_user_id <> requested_by_user_id)
            );
            CREATE UNIQUE INDEX apollo_finance_approvals_pending ON apollo_finance_approvals (operator_id, kind, subject_id) WHERE status = 'pending';
            CREATE INDEX apollo_finance_approvals_listing ON apollo_finance_approvals (operator_id, requested_at DESC);

            CREATE TRIGGER apollo_finance_periods_retain BEFORE DELETE OR TRUNCATE
                ON apollo_finance_periods FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_approvals_retain BEFORE DELETE OR TRUNCATE
                ON apollo_finance_approvals FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- A request is decided once and nothing else about it changes.
            CREATE FUNCTION apollo_finance_guard_approval() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                decision constant text[] := ARRAY['status', 'decided_by_user_id', 'decided_by_membership_id', 'decided_at', 'revision'];
            BEGIN
                IF OLD.status <> 'pending' OR NEW.revision <> OLD.revision + 1
                    OR to_jsonb(NEW) - decision IS DISTINCT FROM to_jsonb(OLD) - decision THEN
                    RAISE EXCEPTION 'A finance approval is decided once' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_approvals_guard BEFORE UPDATE
                ON apollo_finance_approvals FOR EACH ROW EXECUTE FUNCTION apollo_finance_guard_approval();

            -- The approval belongs to one revision of the period, so it opens it once.
            CREATE FUNCTION apollo_finance_guard_period() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF (NEW.operator_id, NEW.id, NEW.month) IS DISTINCT FROM (OLD.operator_id, OLD.id, OLD.month) OR NEW.revision <> OLD.revision + 1 THEN
                    RAISE EXCEPTION 'An accounting period keeps its month' USING ERRCODE = '23514';
                END IF;
                IF OLD.status = 'closed' AND NOT EXISTS (SELECT 1 FROM apollo_finance_approvals a
                    WHERE a.operator_id = OLD.operator_id AND a.kind = 'period_reopening' AND a.subject_id = OLD.id
                        AND a.subject_revision = OLD.revision AND a.status = 'approved') THEN
                    RAISE EXCEPTION 'Reopening a period needs a second person' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_periods_guard BEFORE UPDATE
                ON apollo_finance_periods FOR EACH ROW EXECUTE FUNCTION apollo_finance_guard_period();

            -- The lock makes a closure wait for the entries that are being posted, and the other way around.
            CREATE FUNCTION apollo_finance_require_open_period() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                PERFORM 1 FROM apollo_finance_periods p
                    WHERE p.operator_id = NEW.operator_id AND p.month = to_char(NEW.entry_date, 'YYYY-MM') AND p.status = 'open'
                    FOR SHARE;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'The accounting period is not open' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_entries_period BEFORE INSERT
                ON apollo_finance_entries FOR EACH ROW EXECUTE FUNCTION apollo_finance_require_open_period();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_periods, apollo_finance_approvals IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_periods) OR EXISTS (SELECT 1 FROM apollo_finance_approvals) THEN
                    RAISE EXCEPTION 'Cannot roll back accounting periods: periods or approvals exist';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_entries_period ON apollo_finance_entries;
            DROP TABLE apollo_finance_approvals, apollo_finance_periods;
            DROP FUNCTION apollo_finance_require_open_period(), apollo_finance_guard_period(), apollo_finance_guard_approval();
            SQL);
    }
};
