<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_service_costs
                ADD COLUMN quantity_source varchar(8)
                    CONSTRAINT apollo_operations_service_costs_quantity_source_check CHECK (quantity_source IN ('sold', 'minimum')),
                ADD COLUMN operation_id uuid,
                ADD COLUMN actor_user_id bigint CONSTRAINT apollo_operations_service_costs_actor_check CHECK (actor_user_id > 0),
                ADD COLUMN actor_membership_id uuid,
                ADD COLUMN fingerprint varchar(64)
                    CONSTRAINT apollo_operations_service_costs_fingerprint_check CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                ADD COLUMN reason varchar(500)
                    CONSTRAINT apollo_operations_service_costs_reason_check CHECK (apollo_operations_normalize(reason) <> ''
                        AND reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'),
                ADD CONSTRAINT apollo_operations_service_costs_author_check
                    CHECK (num_nonnulls(operation_id, actor_user_id, actor_membership_id) IN (0, 3)
                        AND (fingerprint IS NULL OR operation_id IS NOT NULL) AND (reason IS NULL OR fingerprint IS NOT NULL)),
                ADD CONSTRAINT apollo_operations_service_costs_operation_unique UNIQUE (operator_id, operation_id);
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_service_costs IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_service_costs WHERE num_nonnulls(quantity_source, operation_id) > 0) THEN
                    RAISE EXCEPTION 'Cannot roll back chosen service costs: chosen costs or unit quantities exist';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_service_costs
                DROP CONSTRAINT apollo_operations_service_costs_operation_unique,
                DROP CONSTRAINT apollo_operations_service_costs_author_check,
                DROP COLUMN reason, DROP COLUMN fingerprint, DROP COLUMN actor_membership_id, DROP COLUMN actor_user_id,
                DROP COLUMN operation_id, DROP COLUMN quantity_source;
            SQL);
    }
};
