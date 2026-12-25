<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    /**
     * An application moves the same amount between an advance, valued at the rate of its receipt, and a receivable, valued
     * at the one of its invoice. What differs in pesos goes to the exchange difference and is not worth any dollar.
     */
    private const ENTRY = [
        'o.id = NEW.reverses_entry_id'                                      => 'o.id = coalesce(NEW.reverses_entry_id, NEW.receipt_entry_id)',
        'abs(l.balance - l.amount_currency * coalesce(NEW.rate, 1)) < 0.01' => "CASE WHEN NEW.receipt_entry_id IS NULL OR a.role = 'customer_advances' THEN abs(l.balance - l.amount_currency * coalesce(NEW.rate, 1)) < 0.01
                            WHEN a.role = 'receivable' THEN abs(l.balance - l.amount_currency * coalesce((SELECT o.rate FROM apollo_finance_entries o
                                WHERE o.operator_id = NEW.operator_id AND o.id = NEW.invoice_entry_id), 1)) < 0.01
                            ELSE a.role = 'exchange_difference' AND l.amount_currency = 0 END",
        'OR (NEW.reverses_entry_id IS NULL AND totals.debit' => 'OR (NEW.reverses_entry_id IS NULL AND NEW.receipt_entry_id IS NULL AND totals.debit',
    ];

    /**
     * What is paid also counts in the pesos of a credit note, so the balance of the whole invoice is verified instead.
     * Each note is verified on its own: joined with the new lines, PostgreSQL may compare them with those of every note.
     */
    private const CREDIT_NOTE = [
        'BEGIN'                                                                                           => 'DECLARE a record; BEGIN',
        'IF EXISTS (SELECT 1 FROM (SELECT DISTINCT operator_id, note_id FROM added) a WHERE NOT EXISTS (' => 'FOR a IN SELECT DISTINCT operator_id, note_id FROM added LOOP IF NOT EXISTS (',
        ')) THEN'                                                                                         => ') THEN',
        'END IF;'                                                                                         => 'END IF; END LOOP;',
        'lines.positions = r.positions AND ledger.exact'                                                  => 'lines.positions = r.positions',
    ];

    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_finance_entries ADD COLUMN receipt_entry_id uuid, ADD COLUMN invoice_entry_id uuid,
                ADD FOREIGN KEY (operator_id, receipt_entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                ADD FOREIGN KEY (operator_id, invoice_entry_id) REFERENCES apollo_finance_entries (operator_id, id),
                ADD CONSTRAINT apollo_finance_entries_settles CHECK (num_nonnulls(receipt_entry_id, invoice_entry_id) = 0
                    OR (num_nonnulls(receipt_entry_id, invoice_entry_id) = 2 AND reverses_entry_id IS NULL));
            CREATE INDEX apollo_finance_entries_of_receipt ON apollo_finance_entries (operator_id, receipt_entry_id) WHERE receipt_entry_id IS NOT NULL;
            CREATE INDEX apollo_finance_entries_of_invoice ON apollo_finance_entries (operator_id, invoice_entry_id) WHERE invoice_entry_id IS NOT NULL;

            -- AureusERP reads the lines of a move without an index, and every seal does it several times.
            CREATE INDEX apollo_finance_move_lines ON accounts_account_move_lines (move_id);

            CREATE TABLE apollo_finance_receipt_applications (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                receipt_id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                application_date date NOT NULL,
                applied_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                applied_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, id, receipt_id, invoice_id),
                UNIQUE (operator_id, entry_id),
                FOREIGN KEY (operator_id, receipt_id) REFERENCES apollo_finance_receipts (operator_id, id),
                FOREIGN KEY (operator_id, invoice_id) REFERENCES apollo_finance_invoices (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );
            CREATE INDEX apollo_finance_receipt_applications_receipt ON apollo_finance_receipt_applications (operator_id, receipt_id);
            CREATE INDEX apollo_finance_receipt_applications_invoice ON apollo_finance_receipt_applications (operator_id, invoice_id);

            -- All or part of an application taken back. The money returns to the advance of the customer.
            CREATE TABLE apollo_finance_receipt_releases (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                application_id uuid NOT NULL,
                receipt_id uuid NOT NULL,
                invoice_id uuid NOT NULL,
                approval_id uuid NOT NULL,
                entry_id uuid NOT NULL,
                amount numeric(12,2) NOT NULL CHECK (amount > 0),
                release_date date NOT NULL,
                released_by_user_id bigint NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
                released_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, entry_id),
                UNIQUE (operator_id, application_id, approval_id),
                FOREIGN KEY (operator_id, application_id, receipt_id, invoice_id) REFERENCES apollo_finance_receipt_applications (operator_id, id, receipt_id, invoice_id),
                FOREIGN KEY (operator_id, approval_id) REFERENCES apollo_finance_approvals (operator_id, id),
                FOREIGN KEY (operator_id, entry_id) REFERENCES apollo_finance_entries (operator_id, id)
            );
            CREATE INDEX apollo_finance_receipt_releases_receipt ON apollo_finance_receipt_releases (operator_id, receipt_id);
            CREATE INDEX apollo_finance_receipt_releases_invoice ON apollo_finance_receipt_releases (operator_id, invoice_id);

            CREATE TRIGGER apollo_finance_receipt_applications_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_receipt_applications FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();
            CREATE TRIGGER apollo_finance_receipt_releases_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_finance_receipt_releases FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_retain();

            -- Pesos are the converted total less the converted part already settled, so any order of parts ends in zero.
            CREATE FUNCTION apollo_finance_verify_invoice(operator varchar, invoice uuid) RETURNS void
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_invoices i
                    JOIN apollo_finance_entries o ON o.operator_id = i.operator_id AND o.id = i.entry_id
                    CROSS JOIN LATERAL (SELECT
                        (SELECT coalesce(sum(a.amount), 0) FROM apollo_finance_receipt_applications a WHERE a.operator_id = i.operator_id AND a.invoice_id = i.id)
                            - (SELECT coalesce(sum(r.amount), 0) FROM apollo_finance_receipt_releases r WHERE r.operator_id = i.operator_id AND r.invoice_id = i.id) AS applied,
                        (SELECT coalesce(sum(c.total_amount), 0) FROM apollo_finance_credit_note_lines c WHERE c.operator_id = i.operator_id AND c.invoice_id = i.id) AS credited) parts
                    CROSS JOIN LATERAL (SELECT sum(m.balance) AS pesos, sum(m.amount_currency) AS amount FROM apollo_finance_entries e
                        JOIN accounts_account_move_lines m ON m.move_id = e.move_id
                        JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id AND a.role = 'receivable'
                        WHERE e.operator_id = i.operator_id AND (e.id = o.id OR e.reverses_entry_id = o.id OR e.invoice_entry_id = o.id)) ledger
                    WHERE i.operator_id = operator AND i.id = invoice AND parts.applied >= 0 AND parts.applied + parts.credited <= i.total_amount
                        AND ledger.amount = i.total_amount - parts.applied - parts.credited
                        AND ledger.pesos = round(i.total_amount * coalesce(o.rate, 1), 2) - round((parts.applied + parts.credited) * coalesce(o.rate, 1), 2)) THEN
                    RAISE EXCEPTION 'The invoice does not match its receivable' USING ERRCODE = '23514';
                END IF;
            END;
            $$;
            CREATE FUNCTION apollo_finance_verify_receipt(operator varchar, receipt uuid) RETURNS void
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_receipts p
                    JOIN apollo_finance_entries o ON o.operator_id = p.operator_id AND o.id = p.entry_id
                    CROSS JOIN LATERAL (SELECT
                        CASE WHEN EXISTS (SELECT 1 FROM apollo_finance_receipt_reversals b WHERE b.operator_id = p.operator_id AND b.receipt_id = p.id) THEN 0 ELSE p.amount END AS received,
                        (SELECT coalesce(sum(a.amount), 0) FROM apollo_finance_receipt_applications a WHERE a.operator_id = p.operator_id AND a.receipt_id = p.id)
                            - (SELECT coalesce(sum(r.amount), 0) FROM apollo_finance_receipt_releases r WHERE r.operator_id = p.operator_id AND r.receipt_id = p.id) AS applied) parts
                    CROSS JOIN LATERAL (SELECT -sum(m.balance) AS pesos, -sum(m.amount_currency) AS amount FROM apollo_finance_entries e
                        JOIN accounts_account_move_lines m ON m.move_id = e.move_id
                        JOIN apollo_finance_accounts a ON a.operator_id = e.operator_id AND a.account_id = m.account_id AND a.role = 'customer_advances'
                        WHERE e.operator_id = p.operator_id AND (e.id = o.id OR e.reverses_entry_id = o.id OR e.receipt_entry_id = o.id)) ledger
                    WHERE p.operator_id = operator AND p.id = receipt AND parts.applied BETWEEN 0 AND parts.received
                        AND ledger.amount = parts.received - parts.applied
                        AND ledger.pesos = round(parts.received * coalesce(o.rate, 1), 2) - round(parts.applied * coalesce(o.rate, 1), 2)) THEN
                    RAISE EXCEPTION 'The receipt does not match its advance' USING ERRCODE = '23514';
                END IF;
            END;
            $$;

            -- Same customer and currency, and an entry that says the same.
            CREATE FUNCTION apollo_finance_seal_application() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_receipts p
                    JOIN apollo_finance_invoices i ON i.operator_id = p.operator_id AND i.id = NEW.invoice_id AND i.currency = p.currency
                        AND (i.agency_id, i.reservation_id) IS NOT DISTINCT FROM (p.agency_id, p.reservation_id)
                    JOIN apollo_finance_entries e ON e.operator_id = p.operator_id AND e.id = NEW.entry_id AND e.receipt_entry_id = p.entry_id AND e.invoice_entry_id = i.entry_id
                    WHERE p.operator_id = NEW.operator_id AND p.id = NEW.receipt_id AND NEW.application_date >= greatest(p.receipt_date, i.invoice_date)
                        AND (e.journal, e.entry_date, e.currency) = ('general', NEW.application_date, p.currency) AND e.branch_id IS NOT DISTINCT FROM i.branch_id
                        AND NEW.amount = (SELECT sum(m.amount_currency) FROM accounts_account_move_lines m WHERE m.move_id = e.move_id AND m.amount_currency > 0 AND m.debit > 0)) THEN
                    RAISE EXCEPTION 'The application does not match its receipt, its invoice or its entry' USING ERRCODE = '23514';
                END IF;
                PERFORM apollo_finance_verify_invoice(NEW.operator_id, NEW.invoice_id), apollo_finance_verify_receipt(NEW.operator_id, NEW.receipt_id);
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_receipt_applications_seal AFTER INSERT
                ON apollo_finance_receipt_applications FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_application();

            -- A second person approved it: to undo the application, to reverse its receipt or to credit its invoice.
            CREATE FUNCTION apollo_finance_seal_release() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_receipt_applications a
                    JOIN apollo_finance_entries o ON o.operator_id = a.operator_id AND o.id = a.entry_id
                    JOIN apollo_finance_entries e ON e.operator_id = a.operator_id AND e.id = NEW.entry_id
                        AND (e.receipt_entry_id, e.invoice_entry_id) = (o.receipt_entry_id, o.invoice_entry_id)
                    JOIN apollo_finance_approvals p ON p.operator_id = a.operator_id AND p.id = NEW.approval_id AND p.status = 'approved' AND p.decided_by_user_id = NEW.released_by_user_id
                        AND CASE p.kind WHEN 'application_release' THEN p.subject_id = a.id WHEN 'receipt_reversal' THEN p.subject_id = a.receipt_id
                            WHEN 'credit_note' THEN EXISTS (SELECT 1 FROM apollo_finance_credit_requests c WHERE c.operator_id = a.operator_id AND c.id = p.subject_id AND c.invoice_id = a.invoice_id)
                            ELSE false END
                    WHERE a.operator_id = NEW.operator_id AND a.id = NEW.application_id AND NEW.release_date >= a.application_date
                        AND (e.journal, e.entry_date, e.currency) = ('general', NEW.release_date, o.currency) AND e.branch_id IS NOT DISTINCT FROM o.branch_id
                        AND a.amount >= (SELECT sum(r.amount) FROM apollo_finance_receipt_releases r WHERE r.operator_id = a.operator_id AND r.application_id = a.id)
                        AND NEW.amount = (SELECT sum(m.amount_currency) FROM accounts_account_move_lines m WHERE m.move_id = e.move_id AND m.amount_currency > 0 AND m.debit > 0)) THEN
                    RAISE EXCEPTION 'The release does not match what was approved, its application or its entry' USING ERRCODE = '23514';
                END IF;
                PERFORM apollo_finance_verify_invoice(NEW.operator_id, NEW.invoice_id), apollo_finance_verify_receipt(NEW.operator_id, NEW.receipt_id);
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_receipt_releases_seal AFTER INSERT
                ON apollo_finance_receipt_releases FOR EACH ROW EXECUTE FUNCTION apollo_finance_seal_release();

            CREATE FUNCTION apollo_finance_balance_credit_note() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                PERFORM apollo_finance_verify_invoice(a.operator_id, a.invoice_id) FROM (SELECT DISTINCT operator_id, invoice_id FROM added) a;
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_credit_note_lines_balance AFTER INSERT ON apollo_finance_credit_note_lines
                REFERENCING NEW TABLE AS added FOR EACH STATEMENT EXECUTE FUNCTION apollo_finance_balance_credit_note();
            CREATE FUNCTION apollo_finance_balance_reversal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                PERFORM apollo_finance_verify_receipt(NEW.operator_id, NEW.receipt_id);
                RETURN NULL;
            END;
            $$;
            CREATE TRIGGER apollo_finance_receipt_reversals_balance AFTER INSERT
                ON apollo_finance_receipt_reversals FOR EACH ROW EXECUTE FUNCTION apollo_finance_balance_reversal();

            -- An entry that settles something without saying what would leave the receivable without its reason.
            CREATE FUNCTION apollo_finance_require_application() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM apollo_finance_receipt_applications a WHERE a.operator_id = NEW.operator_id AND a.entry_id = NEW.id)
                    AND NOT EXISTS (SELECT 1 FROM apollo_finance_receipt_releases r WHERE r.operator_id = NEW.operator_id AND r.entry_id = NEW.id) THEN
                    RAISE EXCEPTION 'A settling entry needs its application' USING ERRCODE = '23514';
                END IF;
                RETURN NULL;
            END;
            $$;
            CREATE CONSTRAINT TRIGGER apollo_finance_entries_have_application AFTER INSERT ON apollo_finance_entries
                DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.receipt_entry_id IS NOT NULL) EXECUTE FUNCTION apollo_finance_require_application();
            SQL);
        $this->reseal('apollo_finance_seal_entry', self::ENTRY);
        $this->reseal('apollo_finance_seal_credit_note', self::CREDIT_NOTE);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_finance_entries, apollo_finance_receipt_applications, apollo_finance_receipt_releases IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_finance_receipt_applications) THEN
                    RAISE EXCEPTION 'Cannot roll back the receipt applications: money was applied';
                END IF;
            END $$;
            DROP TRIGGER apollo_finance_entries_have_application ON apollo_finance_entries;
            DROP TRIGGER apollo_finance_credit_note_lines_balance ON apollo_finance_credit_note_lines;
            DROP TRIGGER apollo_finance_receipt_reversals_balance ON apollo_finance_receipt_reversals;
            DROP INDEX apollo_finance_move_lines;
            DROP TABLE apollo_finance_receipt_releases, apollo_finance_receipt_applications;
            DROP FUNCTION apollo_finance_require_application(), apollo_finance_balance_credit_note(), apollo_finance_balance_reversal(), apollo_finance_seal_release(),
                apollo_finance_seal_application(), apollo_finance_verify_invoice(varchar, uuid), apollo_finance_verify_receipt(varchar, uuid);
            SQL);
        $this->reseal('apollo_finance_seal_entry', array_flip(self::ENTRY));
        $this->reseal('apollo_finance_seal_credit_note', array_flip(self::CREDIT_NOTE));
        DB::unprepared('ALTER TABLE apollo_finance_entries DROP COLUMN receipt_entry_id, DROP COLUMN invoice_entry_id');
    }

    /** @param array<string, string> $changes Each one must appear exactly once in the function that is installed. */
    private function reseal(string $function, array $changes): void
    {
        $definition = DB::selectOne("SELECT pg_get_functiondef('{$function}()'::regprocedure) AS source")->source;
        foreach ($changes as $from => $to) {
            if (substr_count($definition, $from) !== 1) {
                throw new RuntimeException('Unexpected seal: '.$function);
            }
            $definition = str_replace($from, $to, $definition);
        }
        DB::unprepared($definition);
    }
};
