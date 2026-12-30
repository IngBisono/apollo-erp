<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Only recalculations need a link. The original choice already has its own operation and signature.
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_service_costs
                ADD COLUMN choice_revision integer CHECK (choice_revision IS NULL OR
                    (choice_revision < revision AND rate_id IS NOT NULL AND fingerprint IS NULL)),
                ADD FOREIGN KEY (operator_id, service_id, choice_revision)
                    REFERENCES apollo_operations_service_costs (operator_id, service_id, revision);

            CREATE TABLE apollo_operations_cost_repeats (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                service_id uuid NOT NULL,
                revision integer NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (operator_id, operation_id),
                FOREIGN KEY (operator_id, service_id, revision)
                    REFERENCES apollo_operations_service_costs (operator_id, service_id, revision)
            );
            CREATE TRIGGER apollo_operations_cost_repeats_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_cost_repeats FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_service_costs, apollo_operations_cost_repeats IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_service_costs WHERE choice_revision IS NOT NULL)
                    OR EXISTS (SELECT 1 FROM apollo_operations_cost_repeats) THEN
                    RAISE EXCEPTION 'Cannot roll back retained or repeated service cost choices';
                END IF;
            END $$;
            DROP TABLE apollo_operations_cost_repeats;
            ALTER TABLE apollo_operations_service_costs DROP COLUMN choice_revision;
            SQL);
    }
};
