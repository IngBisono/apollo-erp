<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            DO $$
            DECLARE
                constraint_name text;
            BEGIN
                FOR constraint_name IN
                    SELECT conname
                    FROM pg_constraint
                    WHERE conrelid = 'apollo_operations_mission_events'::regclass
                      AND contype = 'c'
                      AND pg_get_constraintdef(oid) LIKE '%changed_fields%'
                LOOP
                    EXECUTE format('ALTER TABLE apollo_operations_mission_events DROP CONSTRAINT %I', constraint_name);
                END LOOP;
            END
            $$;
            ALTER TABLE apollo_operations_mission_events
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 6
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT IF EXISTS apollo_operations_mission_events_changed_fields_check;
            ALTER TABLE apollo_operations_mission_events
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 5
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            SQL);
    }
};
