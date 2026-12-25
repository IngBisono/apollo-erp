<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_operations_service_costs (
                operator_id varchar(64) NOT NULL,
                service_id uuid NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                mission_id uuid NOT NULL,
                mission_revision integer NOT NULL,
                status varchar(16) NOT NULL CHECK (status IN ('agreed', 'rule_pending', 'ambiguous', 'none', 'released')),
                supplier_id uuid,
                service_date date,
                basis jsonb CHECK (jsonb_typeof(basis) = 'object'),
                rate_id uuid,
                rate_revision integer CHECK (rate_revision > 0),
                currency varchar(3) CHECK (currency IN ('USD', 'DOP')),
                amount numeric(16,2) CHECK (amount >= 0),
                lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
                candidates jsonb NOT NULL CHECK (jsonb_typeof(candidates) = 'array'),
                committed_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, service_id, revision),
                FOREIGN KEY (operator_id, mission_id, service_id)
                    REFERENCES apollo_operations_mission_services (operator_id, mission_id, service_id),
                FOREIGN KEY (operator_id, mission_id, mission_revision)
                    REFERENCES apollo_operations_mission_events (operator_id, mission_id, revision),
                CHECK (num_nonnulls(supplier_id, service_date, basis) = CASE status WHEN 'released' THEN 0 ELSE 3 END),
                CHECK (num_nonnulls(rate_id, rate_revision, currency) = CASE WHEN status IN ('agreed', 'rule_pending') THEN 3 ELSE 0 END),
                CHECK ((amount IS NOT NULL) = (status = 'agreed')),
                CHECK ((jsonb_array_length(candidates) > 1) = (status = 'ambiguous'))
            );
            CREATE TRIGGER apollo_operations_service_costs_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_service_costs FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_service_costs IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_service_costs) THEN
                    RAISE EXCEPTION 'Cannot roll back operations service costs: committed costs exist';
                END IF;
            END $$;
            DROP TABLE apollo_operations_service_costs;
            SQL);
    }
};
