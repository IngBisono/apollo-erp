<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Who asked for each voucher, also when an earlier issue was returned. Every issue was requested by its own actor.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_reservation_voucher_requests (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                issue_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                requested_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                FOREIGN KEY (operator_id, issue_id) REFERENCES apollo_reservation_voucher_issues (operator_id, operation_id)
            );
            CREATE INDEX apollo_reservation_voucher_requests_issue ON apollo_reservation_voucher_requests (operator_id, issue_id, requested_at);
            INSERT INTO apollo_reservation_voucher_requests (operator_id, operation_id, issue_id, actor_user_id, actor_membership_id, requested_at)
                SELECT operator_id, operation_id, operation_id, actor_user_id, actor_membership_id, issued_at FROM apollo_reservation_voucher_issues;
            CREATE TRIGGER apollo_reservation_voucher_requests_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_reservation_voucher_requests FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            SQL);
    }

    public function down(): void
    {
        // The request that created an issue is also recorded in the issue; the others exist only here.
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservation_voucher_requests IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservation_voucher_requests WHERE operation_id <> issue_id) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with repeated voucher requests';
                END IF;
            END $$;
            DROP TABLE apollo_reservation_voucher_requests;
            SQL);
    }
};
