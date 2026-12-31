<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            -- The original proposal stays immutable. Only its own applications carry the approval of the payment.
            DO $$
            DECLARE
                constraint_name text;
            BEGIN
                FOR constraint_name IN SELECT conname FROM pg_constraint
                    WHERE conrelid = 'apollo_finance_supplier_applications'::regclass AND
                        (confrelid = 'apollo_finance_supplier_allocations'::regclass OR (contype = 'u' AND cardinality(conkey) = 3))
                LOOP
                    EXECUTE format('ALTER TABLE apollo_finance_supplier_applications DROP CONSTRAINT %I', constraint_name);
                END LOOP;
            END $$;
            ALTER TABLE apollo_finance_supplier_applications ALTER COLUMN approval_id DROP NOT NULL,
                ADD CONSTRAINT supplier_application_invoice FOREIGN KEY (operator_id, invoice_id)
                    REFERENCES apollo_finance_supplier_invoice_postings (operator_id, invoice_id);
            CREATE UNIQUE INDEX supplier_original_allocation ON apollo_finance_supplier_applications (operator_id, payment_id, invoice_id)
                WHERE approval_id IS NOT NULL;
            CREATE INDEX supplier_applications_by_payment ON apollo_finance_supplier_applications (operator_id, payment_id);
            CREATE INDEX supplier_requests_by_application ON apollo_finance_supplier_release_requests (operator_id, application_id);

            CREATE FUNCTION apollo_finance_local_payment(op varchar, payment uuid, branch varchar) RETURNS boolean
                LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
                SELECT NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_applications a
                    JOIN apollo_finance_supplier_invoices i ON (i.operator_id, i.id) = (a.operator_id, a.invoice_id)
                    WHERE a.operator_id = op AND a.payment_id = payment AND i.branch_id IS DISTINCT FROM branch)
            $$;

            CREATE FUNCTION apollo_finance_supplier_single_release() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF TG_OP = 'INSERT' THEN
                    INSERT INTO apollo_finance_supplier_release_requests (operator_id, approval_id, application_id)
                        SELECT a.operator_id, NEW.id, a.id FROM apollo_finance_supplier_active a
                        WHERE (a.operator_id, a.id) = (NEW.operator_id, NEW.subject_id) AND NEW.subject_revision = 1 AND NEW.status = 'pending';
                    IF FOUND THEN
                        RETURN NULL;
                    END IF;
                ELSIF EXISTS (SELECT 1 FROM apollo_finance_supplier_releases r
                    WHERE (r.operator_id, r.application_id, r.approval_id) = (NEW.operator_id, NEW.subject_id, NEW.id)) THEN
                    RETURN NULL;
                END IF;
                RAISE EXCEPTION 'Invalid supplier release decision' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER supplier_single_release AFTER INSERT ON apollo_finance_approvals
                FOR EACH ROW WHEN (NEW.kind = 'supplier_application_release') EXECUTE FUNCTION apollo_finance_supplier_single_release();
            CREATE CONSTRAINT TRIGGER supplier_single_release_effect AFTER UPDATE ON apollo_finance_approvals
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.kind = 'supplier_application_release' AND NEW.status = 'approved')
                EXECUTE FUNCTION apollo_finance_supplier_single_release();

            DROP TRIGGER apollo_finance_supplier_applications_seal ON apollo_finance_supplier_applications;
            DROP TRIGGER apollo_finance_supplier_releases_seal ON apollo_finance_supplier_releases;
            ALTER FUNCTION apollo_finance_check_supplier_application() RENAME TO apollo_finance_check_original_allocation;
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
                    LEFT JOIN apollo_finance_supplier_allocations l ON item.approval_id IS NOT NULL AND (l.operator_id, l.payment_id, l.invoice_id) = (p.operator_id, p.id, item.invoice_id)
                    JOIN apollo_finance_supplier_invoices i ON (i.operator_id, i.id) = (item.operator_id, item.invoice_id)
                    JOIN apollo_finance_supplier_invoice_postings b ON (b.operator_id, b.invoice_id) = (i.operator_id, i.id)
                    LEFT JOIN apollo_finance_approvals q ON q.operator_id = p.operator_id AND q.id = NEW.approval_id AND q.status = 'approved' AND q.decided_by_user_id = NEW.actor_user_id
                    JOIN apollo_finance_entries e ON e.operator_id = p.operator_id AND e.id = NEW.entry_id
                    JOIN apollo_finance_entries o ON o.operator_id = t.operator_id AND o.id = t.entry_id
                    CROSS JOIN LATERAL (SELECT count(*) FILTER (WHERE a.role = 'supplier_advances') AS advances,
                            count(*) FILTER (WHERE a.role = 'payable') AS debts,
                            sum(m.amount_currency) FILTER (WHERE a.role = 'payable') AS paid,
                            count(*) FILTER (WHERE a.role = 'exchange_difference') AS differences
                        FROM accounts_account_move_lines m JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id
                        WHERE m.move_id = e.move_id) ledger
                    WHERE (p.operator_id, p.id) = (item.operator_id, item.payment_id)
                        AND p.supplier_id = i.supplier_id AND p.currency = i.currency AND movement >= item.application_date
                        AND item.application_date >= greatest(p.payment_date, i.invoice_date)
                        AND CASE WHEN item.approval_id IS NULL THEN item.actor_user_id <> i.registered_by_user_id
                            -- A later application may never substitute for an approved allocation.
                            AND p.allocation_count = (SELECT count(*) FROM apollo_finance_supplier_applications original
                                WHERE original.operator_id = p.operator_id AND original.payment_id = p.id AND original.approval_id IS NOT NULL)
                            AND EXISTS (SELECT 1 FROM apollo_finance_operations op WHERE op.operator_id = item.operator_id
                                AND op.operation_id = item.entry_id AND op.entity = 'entry' AND op.actor_user_id = item.actor_user_id)
                            ELSE item.amount = l.amount AND item.application_date = p.payment_date AND item.approval_id = p.approval_id END
                        AND (e.payment_entry_id, e.supplier_invoice_entry_id, e.journal, e.entry_date, e.currency) = (t.entry_id, b.entry_id, 'general', movement, i.currency)
                        AND e.branch_id IS NOT DISTINCT FROM i.branch_id AND e.rate_id IS NOT DISTINCT FROM o.rate_id
                        AND ledger.advances = 1 AND ledger.debts = 1 AND ledger.differences <= 1 AND ledger.paid = CASE WHEN applying THEN item.amount ELSE -item.amount END
                        AND NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_invoice_voids v WHERE (v.operator_id, v.invoice_id) = (i.operator_id, i.id))
                        AND NOT EXISTS (SELECT 1 FROM apollo_finance_supplier_payment_reversals r WHERE (r.operator_id, r.payment_id) = (p.operator_id, p.id))
                        AND CASE WHEN applying THEN (NEW.approval_id IS NULL OR q.id = p.approval_id)
                            AND NOT EXISTS (SELECT 1 FROM apollo_finance_approvals w
                                WHERE w.operator_id = p.operator_id AND w.kind = 'supplier_payment_reversal' AND w.subject_id = p.id AND w.status = 'pending')
                            AND NOT EXISTS (SELECT 1 FROM apollo_finance_approvals w
                            WHERE w.operator_id = i.operator_id AND w.kind = 'supplier_invoice_void' AND w.subject_id = i.id AND w.status = 'pending')
                            WHEN q.kind = 'supplier_application_release' THEN q.subject_id = item.id AND q.subject_revision = 1
                            WHEN q.kind = 'supplier_payment_reversal' THEN q.subject_id = p.id
                            WHEN q.kind = 'supplier_invoice_void' THEN q.subject_id = i.id ELSE false END;
                IF NOT FOUND THEN
                    RAISE EXCEPTION 'Invalid supplier application or withdrawal' USING ERRCODE = '23514';
                END IF;
                SELECT coalesce(sum(amount), 0) INTO used FROM apollo_finance_supplier_active WHERE operator_id = item.operator_id AND payment_id = item.payment_id;
                SELECT coalesce(sum(amount), 0) INTO settled FROM apollo_finance_supplier_active WHERE operator_id = item.operator_id AND invoice_id = item.invoice_id;
                IF applying AND item.approval_id IS NOT NULL AND settled <> sources.settled_before + item.amount THEN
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
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_supplier_applications, apollo_finance_approvals IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_supplier_applications WHERE approval_id IS NULL)
                    OR EXISTS (SELECT 1 FROM apollo_finance_approvals WHERE kind = 'supplier_application_release') THEN
                    RAISE EXCEPTION 'Cannot roll back supplier advances: applications or decisions exist';
                END IF;
            END $$;
            DROP TRIGGER supplier_single_release ON apollo_finance_approvals;
            DROP TRIGGER supplier_single_release_effect ON apollo_finance_approvals;
            DROP FUNCTION apollo_finance_supplier_single_release(), apollo_finance_local_payment(varchar, uuid, varchar);
            DROP INDEX supplier_original_allocation, supplier_applications_by_payment, supplier_requests_by_application;
            ALTER TABLE apollo_finance_supplier_applications ALTER COLUMN approval_id SET NOT NULL,
                DROP CONSTRAINT supplier_application_invoice, ADD UNIQUE (operator_id, payment_id, invoice_id),
                ADD FOREIGN KEY (operator_id, payment_id, invoice_id) REFERENCES apollo_finance_supplier_allocations (operator_id, payment_id, invoice_id);
            DROP TRIGGER apollo_finance_supplier_applications_seal ON apollo_finance_supplier_applications;
            DROP TRIGGER apollo_finance_supplier_releases_seal ON apollo_finance_supplier_releases;
            DROP FUNCTION apollo_finance_check_supplier_application();
            ALTER FUNCTION apollo_finance_check_original_allocation() RENAME TO apollo_finance_check_supplier_application;
            CREATE TRIGGER apollo_finance_supplier_applications_seal AFTER INSERT ON apollo_finance_supplier_applications
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_application();
            CREATE TRIGGER apollo_finance_supplier_releases_seal AFTER INSERT ON apollo_finance_supplier_releases
                FOR EACH ROW EXECUTE FUNCTION apollo_finance_check_supplier_application();
            SQL);
    }
};
