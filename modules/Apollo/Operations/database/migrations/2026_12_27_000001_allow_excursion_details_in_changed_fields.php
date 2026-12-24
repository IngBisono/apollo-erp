<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT IF EXISTS apollo_operations_mission_events_changed_fields_check,
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight","lead_name","excursion","service_date","shift","lodging","pickup","supplier","details"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 8
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_mission_events IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_mission_events
                    WHERE changed_fields ? 'details' OR jsonb_array_length(changed_fields) > 7) THEN
                    RAISE EXCEPTION 'Cannot roll back excursion details change tracking: mission event history with details exists';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT IF EXISTS apollo_operations_mission_events_changed_fields_check,
                ADD CONSTRAINT apollo_operations_mission_events_changed_fields_check CHECK (
                    jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers","flight","lead_name","excursion","service_date","shift","lodging","pickup","supplier"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 7
                        ELSE changed_fields = '[]'::jsonb
                    END
                );
            SQL);
    }
};
