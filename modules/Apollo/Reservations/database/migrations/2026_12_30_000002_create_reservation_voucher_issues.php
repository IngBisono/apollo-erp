<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // The PDF is kept because the logo, the texts and the design may change after it was issued.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_reservation_voucher_issues (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                reservation_id uuid NOT NULL,
                revision integer NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                content jsonb NOT NULL CHECK (jsonb_typeof(content) = 'object'),
                pdf bytea NOT NULL CHECK (substring(pdf FROM 1 FOR 5) = '%PDF-'::bytea),
                issued_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, reservation_id, fingerprint),
                FOREIGN KEY (operator_id, reservation_id, revision)
                    REFERENCES apollo_reservation_changes (operator_id, entity_id, revision),
                CONSTRAINT apollo_reservation_voucher_issues_content CHECK (
                    (content->>'revision')::integer = revision AND content->>'status' = 'active')
            );
            CREATE TRIGGER apollo_reservation_voucher_issues_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_reservation_voucher_issues FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservation_voucher_issues IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservation_voucher_issues) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with issued vouchers';
                END IF;
            END $$;
            DROP TABLE apollo_reservation_voucher_issues;
            SQL);
    }
};
