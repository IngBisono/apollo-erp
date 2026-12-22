<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_missions
                ADD COLUMN closed boolean NOT NULL DEFAULT false,
                ADD CONSTRAINT apollo_operations_missions_closed_check
                    CHECK (NOT closed OR (execution_status = 'pending' AND NOT route_changed));
            DO $$
            DECLARE
                fields_constraint text;
            BEGIN
                SELECT conname INTO STRICT fields_constraint
                FROM pg_constraint
                WHERE conrelid = 'apollo_operations_mission_events'::regclass
                    AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%jsonb_typeof(changed_fields)%';
                EXECUTE format('ALTER TABLE apollo_operations_mission_events DROP CONSTRAINT %I', fields_constraint);
            END $$;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                ADD CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                    'route_reviewed', 'assigned', 'unassigned', 'execution_transition')),
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight","lead_name"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 7
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DO $$
            BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_missions WHERE closed)
                    OR EXISTS (SELECT 1 FROM apollo_operations_mission_events
                        WHERE event_type = 'route_removed' OR changed_fields ? 'lead_name') THEN
                    RAISE EXCEPTION 'Cannot roll back transfer route sync: closed missions or route removal/lead name history exists';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                DROP CONSTRAINT apollo_operations_mission_events_changed_fields_check,
                ADD CHECK (event_type IN ('mission_created', 'route_changed', 'route_reviewed',
                    'assigned', 'unassigned', 'execution_transition')),
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 6
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            ALTER TABLE apollo_operations_missions DROP COLUMN closed;
            SQL);
    }
};
