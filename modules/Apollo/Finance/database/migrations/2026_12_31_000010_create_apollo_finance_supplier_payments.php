<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    // Keep the seal installed by 000005 for customer receipts. Supplier allocations use two different source entries too.
    private const SEAL = [
        'coalesce(NEW.reverses_entry_id, NEW.receipt_entry_id)'        => 'coalesce(NEW.reverses_entry_id, NEW.receipt_entry_id, NEW.payment_entry_id)',
        "NEW.receipt_entry_id IS NULL OR a.role = 'customer_advances'" => "(NEW.receipt_entry_id IS NULL AND NEW.payment_entry_id IS NULL)
                            OR (NEW.receipt_entry_id IS NOT NULL AND a.role = 'customer_advances') OR (NEW.payment_entry_id IS NOT NULL AND a.role = 'supplier_advances')",
        "WHEN a.role = 'receivable' THEN"               => "WHEN (NEW.receipt_entry_id IS NOT NULL AND a.role = 'receivable') OR (NEW.payment_entry_id IS NOT NULL AND a.role = 'payable') THEN",
        'o.id = NEW.invoice_entry_id'                   => 'o.id = coalesce(NEW.invoice_entry_id, NEW.supplier_invoice_entry_id)',
        'NEW.receipt_entry_id IS NULL AND totals.debit' => 'NEW.receipt_entry_id IS NULL AND NEW.payment_entry_id IS NULL AND totals.debit',
    ];

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_finance_entries ADD COLUMN payment_entry_id uuid, ADD COLUMN supplier_invoice_entry_id uuid,
                ADD FOREIGN KEY (operator_id, payment_entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                ADD FOREIGN KEY (operator_id, supplier_invoice_entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                ADD CONSTRAINT apollo_finance_entries_settle_supplier CHECK (num_nonnulls(payment_entry_id, supplier_invoice_entry_id) = 0
                    OR (num_nonnulls(payment_entry_id, supplier_invoice_entry_id) = 2 AND num_nonnulls(receipt_entry_id, invoice_entry_id, reverses_entry_id, cash_closing_id) = 0));
            CREATE INDEX apollo_finance_entries_of_payment ON apollo_finance_entries (operator_id, payment_entry_id) WHERE payment_entry_id IS NOT NULL;
            CREATE INDEX apollo_finance_entries_of_bill ON apollo_finance_entries (operator_id, supplier_invoice_entry_id) WHERE supplier_invoice_entry_id IS NOT NULL;

            CREATE TABLE apollo_finance_supplier_payments (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                approval_id uuid NOT NULL,
                supplier_id uuid NOT NULL,
                supplier_name varchar(255) NOT NULL CHECK (btrim(supplier_name) <> ''),
                branch_id varchar(64) NOT NULL CHECK (branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                cross_branch boolean NOT NULL,
                payment_date date NOT NULL,
                currency varchar(3) NOT NULL CHECK (currency IN ('DOP', 'USD')),
                method varchar(8) NOT NULL CHECK (method IN ('transfer', 'cash')),
                reference varchar(120) CHECK (btrim(reference) <> ''),
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                allocation_count integer NOT NULL CHECK (allocation_count BETWEEN 0 AND 50),
                registered_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                registered_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, approval_id),
                CHECK (method = 'cash' OR reference IS NOT NULL),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id) DEFERRABLE INITIALLY DEFERRED
            );
            CREATE INDEX apollo_finance_supplier_payment_dates ON apollo_finance_supplier_payments (operator_id, payment_date DESC, registered_at DESC);

            CREATE TABLE apollo_finance_supplier_allocations (
                operator_id varchar(64) NOT NULL,
                payment_id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                settled_before numeric(12,2) NOT NULL CHECK (settled_before >= 0),
                PRIMARY KEY (operator_id, payment_id, invoice_id),
                FOREIGN KEY (operator_id, payment_id) REFERENCES apollo_finance_supplier_payments (operator_id, id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_supplier_invoice_postings (operator_id, invoice_id)
            );

            CREATE TABLE apollo_finance_supplier_payment_postings (
                operator_id varchar(64) NOT NULL,
                payment_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                posted_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                posted_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, payment_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, payment_id) REFERENCES apollo_finance_supplier_payments (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );
            CREATE TABLE apollo_finance_supplier_payment_reversals (
                operator_id varchar(64) NOT NULL,
                payment_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                reversed_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                reversed_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, payment_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, payment_id) REFERENCES apollo_finance_supplier_payment_postings (operator_id, payment_id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE TABLE apollo_finance_supplier_applications (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                payment_id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                application_date date NOT NULL,
                entry_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                actor_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                created_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                UNIQUE (operator_id, payment_id, invoice_id),
                FOREIGN KEY (operator_id, payment_id, invoice_id) REFERENCES apollo_finance_supplier_allocations (operator_id, payment_id, invoice_id),
                FOREIGN KEY (operator_id, payment_id) REFERENCES apollo_finance_supplier_payment_postings (operator_id, payment_id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id)
            );
            CREATE INDEX apollo_finance_supplier_paid_invoice ON apollo_finance_supplier_applications (operator_id, invoice_id);

            CREATE TABLE apollo_finance_supplier_release_requests (
                operator_id varchar(64) NOT NULL,
                approval_id uuid NOT NULL,
                application_id uuid NOT NULL,
                PRIMARY KEY (operator_id, approval_id, application_id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, application_id) REFERENCES apollo_finance_supplier_applications (operator_id, id)
            );
            CREATE TABLE apollo_finance_supplier_releases (
                operator_id varchar(64) NOT NULL,
                application_id uuid NOT NULL,
                release_date date NOT NULL,
                entry_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                actor_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                created_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, application_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, approval_id, application_id) REFERENCES apollo_finance_supplier_release_requests (operator_id, approval_id, application_id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );

            CREATE VIEW apollo_finance_supplier_active AS
                SELECT a.* FROM apollo_finance_supplier_applications a
                WHERE NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_releases r WHERE (r.operator_id, r.application_id) = (a.operator_id, a.id));

            -- The allocation list is complete when the immutable request arrives. No line can be added later.
            CREATE FUNCTION apollo_finance_check_supplier_proposal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_payments p
                    JOIN apollo_finance_approvals q ON q.operator_id = p.operator_id AND q.id = p.approval_id AND q.kind = 'supplier_payment'
                        AND q.subject_id = p.id AND q.subject_revision = 1 AND q.requested_by_user_id = p.registered_by_user_id
                    CROSS JOIN LATERAL (SELECT count(*) AS n, sum(l.amount) AS allocated,
                            bool_or(i.branch_id IS DISTINCT FROM p.branch_id) AS shared,
                            bool_and(i.supplier_id = p.supplier_id AND i.currency = p.currency AND i.invoice_date <= p.payment_date
                                AND l.amount + l.settled_before <= i.total_amount) AS valid
                        FROM apollo_finance_supplier_allocations l JOIN apollo_finance_supplier_invoices i ON (i.operator_id, i.id) = (l.operator_id, l.invoice_id)
                        WHERE (l.operator_id, l.payment_id) = (p.operator_id, p.id)) lines
                    WHERE p.operator_id = NEW.operator_id AND p.id = (to_jsonb(NEW)->>TG_ARGV[0])::uuid
                        AND lines.n = p.allocation_count AND coalesce(lines.allocated, 0) <= p.amount
                        AND coalesce(lines.shared, false) = p.cross_branch AND coalesce(lines.valid, true)) THEN
                    RAISE EXCEPTION 'Invalid supplier payment proposal' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_supplier_proposal AFTER INSERT ON apollo_finance_supplier_payments
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_proposal('id');
            CREATE CONSTRAINT TRIGGER apollo_finance_supplier_distribution AFTER INSERT ON apollo_finance_supplier_allocations
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_proposal('payment_id');

            -- Freeze exactly which applications the second person will withdraw, even for a rejected request.
            CREATE FUNCTION apollo_finance_snapshot_supplier_releases() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                INSERT INTO apollo_finance_supplier_release_requests (operator_id, approval_id, application_id)
                    SELECT a.operator_id, NEW.id, a.id FROM apollo_finance_supplier_active a WHERE a.operator_id = NEW.operator_id
                        AND CASE NEW.kind WHEN 'supplier_invoice_void' THEN a.invoice_id ELSE a.payment_id END = NEW.subject_id;
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_snapshot_supplier_releases AFTER INSERT ON apollo_finance_approvals
                FOR EACH ROW WHEN (NEW.kind IN ('supplier_invoice_void', 'supplier_payment_reversal')) EXECUTE FUNCTION apollo_finance_snapshot_supplier_releases();

            CREATE FUNCTION apollo_finance_check_supplier_posting() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_payments p
                    JOIN apollo_finance_approvals q ON (q.operator_id, q.id) = (p.operator_id, p.approval_id)
                    JOIN apollo_finance_entries e ON e.operator_id = p.operator_id AND e.id = NEW.entry_id
                    CROSS JOIN LATERAL (SELECT count(*) AS n, sum(m.amount_currency) FILTER (WHERE a.role = 'supplier_advances' AND m.debit > 0) AS advance,
                            -sum(m.amount_currency) FILTER (WHERE a.role = e.journal AND m.credit > 0) AS paid
                        FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE (p.operator_id, p.id) = (NEW.operator_id, NEW.payment_id) AND q.id = NEW.approval_id
                        AND q.status = 'approved' AND q.decided_by_user_id = NEW.posted_by_user_id
                        AND (e.entry_date, e.branch_id, e.currency) = (p.payment_date, p.branch_id, p.currency)
                        AND e.journal = (CASE p.method WHEN 'cash' THEN 'cash_' ELSE 'bank_' END) || lower(p.currency)
                        AND num_nonnulls(e.reverses_entry_id, e.payment_entry_id, e.receipt_entry_id, e.cash_closing_id) = 0
                        AND (p.method <> 'cash' OR apollo_finance_box_lowest(p.operator_id, p.branch_id, e.journal, p.payment_date) >= 0)
                        AND (ledger.n, ledger.advance, ledger.paid) = (2, p.amount, p.amount)) THEN
                    RAISE EXCEPTION 'Invalid supplier payment posting' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_payment_seal BEFORE INSERT ON apollo_finance_supplier_payment_postings
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_posting();

            -- A withdrawal can be out of order. Reconcile both running totals in their own currencies and at their own rates.
            CREATE FUNCTION apollo_finance_check_supplier_balance(op varchar, source_id uuid, total numeric, applied numeric, account_role varchar) RETURNS void
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                direction integer := CASE account_role WHEN 'payable' THEN -1 ELSE 1 END;
            BEGIN
                IF applied > total OR NOT EXISTS (SELECT 1 FROM apollo_finance_entries o
                    JOIN apollo_finance_entries e ON e.operator_id = op AND (e.id = o.id OR e.payment_entry_id = o.id OR e.supplier_invoice_entry_id = o.id)
                    JOIN accounts_account_move_lines m ON m.move_id = e.move_id
                    JOIN apollo_finance_accounts a ON a.operator_id = op AND a.account_id = m.account_id AND a.role = account_role
                    WHERE o.operator_id = op AND o.id = source_id GROUP BY o.rate
                    HAVING direction * sum(m.amount_currency) = total - applied
                        AND direction * sum(m.balance) = round(total * coalesce(o.rate, 1), 2) - round(applied * coalesce(o.rate, 1), 2)) THEN
                    RAISE EXCEPTION 'The supplier balance does not match the ledger' USING ERRCODE = '23514';
                END IF;
            END;
            $$;

            CREATE FUNCTION apollo_finance_check_supplier_application() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            DECLARE
                applying boolean := TG_TABLE_NAME = 'apollo_finance_supplier_applications';
                item apollo_finance_supplier_applications;
                movement date;
                sources record;
                used numeric;
                settled numeric;
            BEGIN
                IF applying THEN
                    item := NEW;
                    movement := item.application_date;
                ELSE
                    SELECT * INTO STRICT item FROM apollo_finance_supplier_applications WHERE operator_id = NEW.operator_id AND id = NEW.application_id;
                    movement := NEW.release_date;
                END IF;
                PERFORM pg_advisory_xact_lock(hashtextextended('apollo.finance.supplier_invoice.' || item.operator_id || '.' || item.invoice_id, 0));
                PERFORM pg_advisory_xact_lock(hashtextextended('apollo.finance.supplier_payment.' || item.operator_id || '.' || item.payment_id, 0));
                SELECT p.amount, i.total_amount, b.entry_id AS bill, t.entry_id AS payment, l.settled_before INTO sources
                    FROM apollo_finance_supplier_payments p
                    JOIN apollo_finance_supplier_payment_postings t ON (t.operator_id, t.payment_id) = (p.operator_id, p.id)
                    JOIN apollo_finance_supplier_allocations l ON (l.operator_id, l.payment_id, l.invoice_id) = (p.operator_id, p.id, item.invoice_id)
                    JOIN apollo_finance_supplier_invoices i ON (i.operator_id, i.id) = (l.operator_id, l.invoice_id)
                    JOIN apollo_finance_supplier_invoice_postings b ON (b.operator_id, b.invoice_id) = (i.operator_id, i.id)
                    JOIN apollo_finance_approvals q ON q.operator_id = p.operator_id AND q.id = NEW.approval_id AND q.status = 'approved' AND q.decided_by_user_id = NEW.actor_user_id
                    JOIN apollo_finance_entries e ON e.operator_id = p.operator_id AND e.id = NEW.entry_id
                    JOIN apollo_finance_entries o ON o.operator_id = t.operator_id AND o.id = t.entry_id
                    CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE a.role = 'supplier_advances') AS advances,
                            count(*) FILTER (WHERE a.role = 'payable') AS debts,
                            sum(m.amount_currency) FILTER (WHERE a.role = 'payable') AS paid,
                            count(*) FILTER (WHERE a.role = 'exchange_difference') AS differences
                        FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE (p.operator_id, p.id) = (item.operator_id, item.payment_id)
                        AND item.amount = l.amount AND item.application_date = p.payment_date AND movement >= item.application_date
                        AND (e.payment_entry_id, e.supplier_invoice_entry_id, e.journal, e.entry_date, e.currency) = (t.entry_id, b.entry_id, 'general', movement, i.currency)
                        AND e.branch_id IS NOT DISTINCT FROM i.branch_id AND e.rate_id IS NOT DISTINCT FROM o.rate_id
                        AND ledger.advances = 1 AND ledger.debts = 1 AND ledger.differences <= 1 AND ledger.paid = CASE WHEN applying THEN item.amount ELSE -item.amount END
                        AND NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_voids v WHERE (v.operator_id, v.invoice_id) = (i.operator_id, i.id))
                        AND NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_reversals r WHERE (r.operator_id, r.payment_id) = (p.operator_id, p.id))
                        AND CASE WHEN applying THEN q.id = p.approval_id AND NOT EXISTS (SELECT 1 FROM apollo_finance_approvals w
                            WHERE w.operator_id = i.operator_id AND w.kind = 'supplier_invoice_void' AND w.subject_id = i.id AND w.status = 'pending')
                            WHEN q.kind = 'supplier_payment_reversal' THEN q.subject_id = p.id
                            WHEN q.kind = 'supplier_invoice_void' THEN q.subject_id = i.id ELSE false END;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Invalid supplier application or withdrawal' USING ERRCODE = '23514';
                END IF;
                SELECT coalesce(sum(amount), 0) INTO used FROM apollo_finance_supplier_active WHERE operator_id = item.operator_id AND payment_id = item.payment_id;
                SELECT coalesce(sum(amount), 0) INTO settled FROM apollo_finance_supplier_active WHERE operator_id = item.operator_id AND invoice_id = item.invoice_id;
                IF applying AND settled <> sources.settled_before + item.amount THEN
                    RAISE EXCEPTION 'The supplier invoice balance changed' USING ERRCODE = '23514';
                END IF;
                PERFORM apollo_finance_check_supplier_balance(item.operator_id, sources.payment, sources.amount, used, 'supplier_advances');
                PERFORM apollo_finance_check_supplier_balance(item.operator_id, sources.bill, sources.total_amount, settled, 'payable');
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_applications_seal AFTER INSERT ON apollo_finance_supplier_applications
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_application();
            CREATE TRIGGER apollo_finance_supplier_releases_seal AFTER INSERT ON apollo_finance_supplier_releases
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_application();

            CREATE FUNCTION apollo_finance_check_supplier_reversal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF TG_TABLE_NAME = 'apollo_finance_supplier_invoice_voids' THEN
                    PERFORM pg_advisory_xact_lock(hashtextextended('apollo.finance.supplier_invoice.' || NEW.operator_id || '.' || NEW.invoice_id, 0));
                    IF EXISTS (SELECT 1 FROM apollo_finance_supplier_active WHERE operator_id = NEW.operator_id AND invoice_id = NEW.invoice_id) THEN
                        RAISE EXCEPTION 'The supplier invoice still has applications' USING ERRCODE = '23514';
                    END IF;
                    RETURN NEW;
                END IF;
                PERFORM pg_advisory_xact_lock(hashtextextended('apollo.finance.supplier_payment.' || NEW.operator_id || '.' || NEW.payment_id, 0));
                IF EXISTS (SELECT 1 FROM apollo_finance_supplier_active WHERE operator_id = NEW.operator_id AND payment_id = NEW.payment_id)
                    OR NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_postings t
                        JOIN apollo_finance_approvals q ON q.operator_id = t.operator_id AND q.id = NEW.approval_id AND q.kind = 'supplier_payment_reversal'
                            AND q.subject_id = t.payment_id AND q.status = 'approved' AND q.decided_by_user_id = NEW.reversed_by_user_id
                        JOIN apollo_finance_entries o ON o.operator_id = t.operator_id AND o.id = t.entry_id
                        JOIN apollo_finance_entries e ON e.operator_id = t.operator_id AND e.id = NEW.entry_id AND e.reverses_entry_id = o.id
                        WHERE (t.operator_id, t.payment_id) = (NEW.operator_id, NEW.payment_id) AND e.entry_date >= o.entry_date
                            AND (e.journal, e.branch_id, e.currency) = (o.journal, o.branch_id, o.currency) AND e.rate_id IS NOT DISTINCT FROM o.rate_id
                            AND NOT EXISTS (
                                (SELECT l.account_id, l.debit, l.credit, l.amount_currency FROM accounts_account_move_lines l WHERE l.move_id = e.move_id)
                                EXCEPT ALL (SELECT l.account_id, l.credit, l.debit, -l.amount_currency FROM accounts_account_move_lines l WHERE l.move_id = o.move_id))) THEN
                    RAISE EXCEPTION 'Invalid supplier payment reversal' USING ERRCODE = '23514';
                END IF;
                RETURN NEW;
            END;
            $$;
            CREATE TRIGGER apollo_finance_supplier_reversal_seal BEFORE INSERT ON apollo_finance_supplier_payment_reversals
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_reversal();
            CREATE TRIGGER apollo_finance_supplier_void_unpaid BEFORE INSERT ON apollo_finance_supplier_invoice_voids
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_reversal();

            -- A decision cannot commit without its effects. An entry against advances cannot stand on its own either.
            CREATE FUNCTION apollo_finance_complete_supplier_decision() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NEW.kind = 'supplier_payment' THEN
                    IF EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_postings t
                        JOIN apollo_finance_supplier_payments p ON (p.operator_id, p.id) = (t.operator_id, t.payment_id)
                        WHERE (t.operator_id, t.approval_id) = (NEW.operator_id, NEW.id) AND p.allocation_count =
                            (SELECT count(*) FROM apollo_finance_supplier_applications a WHERE a.operator_id = p.operator_id AND a.payment_id = p.id)) THEN
                        RETURN NULL;
                    END IF;
                ELSIF NEW.kind = 'supplier_payment_reversal' THEN
                    IF EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_reversals r WHERE (r.operator_id, r.approval_id) = (NEW.operator_id, NEW.id)) THEN
                        RETURN NULL;
                    END IF;
                ELSIF EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_voids v WHERE (v.operator_id, v.approval_id) = (NEW.operator_id, NEW.id)) THEN
                    RETURN NULL;
                END IF;
                RAISE EXCEPTION 'Incomplete supplier decision' USING ERRCODE = '23514';
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_supplier_decision AFTER INSERT OR UPDATE ON apollo_finance_approvals
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.status = 'approved' AND NEW.kind IN ('supplier_payment', 'supplier_payment_reversal', 'supplier_invoice_void'))
                EXECUTE FUNCTION apollo_finance_complete_supplier_decision();
            CREATE FUNCTION apollo_finance_complete_supplier_entry() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NEW.payment_entry_id IS NOT NULL THEN
                    IF EXISTS (SELECT 1 FROM apollo_finance_supplier_applications WHERE operator_id = NEW.operator_id AND entry_id = NEW.id)
                        OR EXISTS (SELECT 1 FROM apollo_finance_supplier_releases WHERE operator_id = NEW.operator_id AND entry_id = NEW.id) THEN
                        RETURN NULL;
                    END IF;
                ELSIF NEW.reverses_entry_id IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_postings WHERE operator_id = NEW.operator_id AND entry_id = NEW.reverses_entry_id)
                    OR EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_postings WHERE operator_id = NEW.operator_id AND entry_id = NEW.reverses_entry_id)) THEN
                    IF EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_voids WHERE operator_id = NEW.operator_id AND entry_id = NEW.id)
                        OR EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_reversals WHERE operator_id = NEW.operator_id AND entry_id = NEW.id) THEN
                        RETURN NULL;
                    END IF;
                ELSIF NOT EXISTS (SELECT 1 FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = NEW.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = NEW.move_id AND a.role = 'supplier_advances')
                    OR EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_postings WHERE operator_id = NEW.operator_id AND entry_id = NEW.id) THEN
                    RETURN NULL;
                END IF;
                RAISE EXCEPTION 'Missing supplier payment or application' USING ERRCODE = '23514';
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_supplier_entry AFTER INSERT ON apollo_finance_entries
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION apollo_finance_complete_supplier_entry();
            SQL);

        foreach (['payments', 'allocations', 'payment_postings', 'payment_reversals', 'applications', 'release_requests', 'releases'] as $suffix) {
            DB::unprepared("CREATE TRIGGER apollo_finance_supplier_{$suffix}_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_supplier_{$suffix} FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain()");
        }
        $this->reseal(self::SEAL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_entries, apollo_finance_supplier_payments IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_supplier_payments) THEN
                    RAISE EXCEPTION 'Cannot roll back supplier payments: proposals exist';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_supplier_entry ON apollo_finance_entries;
            DROP TRIGGER apollo_finance_supplier_void_unpaid ON apollo_finance_supplier_invoice_voids;
            DROP TRIGGER apollo_finance_supplier_decision ON apollo_finance_approvals;
            DROP TRIGGER apollo_finance_snapshot_supplier_releases ON apollo_finance_approvals;
            DROP VIEW apollo_finance_supplier_active;
            DROP TABLE apollo_finance_supplier_releases, apollo_finance_supplier_release_requests, apollo_finance_supplier_applications,
                apollo_finance_supplier_payment_reversals, apollo_finance_supplier_payment_postings, apollo_finance_supplier_allocations, apollo_finance_supplier_payments;
            DROP FUNCTION apollo_finance_check_supplier_proposal(), apollo_finance_snapshot_supplier_releases(), apollo_finance_check_supplier_posting(),
                apollo_finance_check_supplier_balance(varchar, uuid, numeric, numeric, varchar), apollo_finance_check_supplier_application(),
                apollo_finance_check_supplier_reversal(), apollo_finance_complete_supplier_decision(), apollo_finance_complete_supplier_entry();
            SQL);
        $this->reseal(array_flip(self::SEAL));
        DB::unprepared('ALTER TABLE apollo_finance_entries DROP COLUMN payment_entry_id, DROP COLUMN supplier_invoice_entry_id');
    }

    private function reseal(array $changes): void
    {
        $definition = DB::selectOne("SELECT pg_get_functiondef('apollo_finance_seal_entry()'::regprocedure) AS source")->source;
        foreach ($changes as $from => $to) {
            if (substr_count($definition, $from) !== 1) {
                throw new RuntimeException('Unexpected finance entry seal');
            }
            $definition = str_replace($from, $to, $definition);
        }
        DB::unprepared($definition);
    }
};
