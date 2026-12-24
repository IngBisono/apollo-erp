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
                    WHERE conrelid = 'apollo_operations_missions'::regclass
                      AND contype = 'c'
                      AND pg_get_constraintdef(oid) LIKE '%execution_status%'
                      AND pg_get_constraintdef(oid) NOT LIKE '%planning_status%'
                LOOP
                    EXECUTE format('ALTER TABLE apollo_operations_missions DROP CONSTRAINT %I', constraint_name);
                END LOOP;
            END
            $$;
            ALTER TABLE apollo_operations_missions
                ADD COLUMN no_show_evidence jsonb,
                ADD CONSTRAINT apollo_operations_missions_execution_status_check
                    CHECK (execution_status IN ('pending', 'in_progress', 'completed', 'no_show')),
                ADD CONSTRAINT apollo_operations_missions_no_show_evidence_check CHECK (
                    (execution_status = 'no_show') = (no_show_evidence IS NOT NULL)
                    AND (no_show_evidence IS NULL OR jsonb_typeof(no_show_evidence) = 'object')
                );

            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                ADD COLUMN evidence jsonb,
                ADD CONSTRAINT apollo_operations_mission_events_event_type_check
                    CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                        'reservation_suspended', 'reservation_cancelled', 'reservation_reactivated',
                        'route_reviewed', 'assigned', 'unassigned', 'execution_transition', 'no_show_recorded')),
                ADD CONSTRAINT apollo_operations_mission_events_evidence_check CHECK (
                    (event_type = 'no_show_recorded') = (evidence IS NOT NULL)
                    AND (evidence IS NULL OR jsonb_typeof(evidence) = 'object')
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_missions, apollo_operations_mission_events IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_missions WHERE execution_status = 'no_show' OR no_show_evidence IS NOT NULL)
                    OR EXISTS (SELECT 1 FROM apollo_operations_mission_events WHERE event_type = 'no_show_recorded' OR evidence IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cannot roll back no-show operations support: no-show missions or history exist';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_evidence_check,
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                DROP COLUMN evidence,
                ADD CONSTRAINT apollo_operations_mission_events_event_type_check
                    CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                        'reservation_suspended', 'reservation_cancelled', 'reservation_reactivated',
                        'route_reviewed', 'assigned', 'unassigned', 'execution_transition'));
            ALTER TABLE apollo_operations_missions
                DROP CONSTRAINT apollo_operations_missions_no_show_evidence_check,
                DROP CONSTRAINT apollo_operations_missions_execution_status_check,
                DROP COLUMN no_show_evidence,
                ADD CONSTRAINT apollo_operations_missions_execution_status_check
                    CHECK (execution_status IN ('pending', 'in_progress', 'completed'));
            SQL);
    }
};
