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
                ADD COLUMN closed_cause varchar(32) CONSTRAINT apollo_operations_missions_closed_cause_check
                    CHECK (closed_cause IN ('route_removed', 'reservation_suspended', 'reservation_cancelled')),
                ADD COLUMN closed_scheduled_at timestamptz;
            UPDATE apollo_operations_missions SET closed_cause = 'route_removed' WHERE closed;
            ALTER TABLE apollo_operations_missions
                ADD CONSTRAINT apollo_operations_missions_closed_state_check CHECK (
                    closed = (closed_cause IS NOT NULL) AND (closed OR closed_scheduled_at IS NULL));
            CREATE INDEX apollo_operations_missions_withdrawn
                ON apollo_operations_missions (operator_id, closed_scheduled_at) WHERE closed;

            CREATE FUNCTION apollo_operations_keep_withdrawn() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Missions withdrawn by route removal or cancellation cannot be reopened' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_operations_missions_withdrawn_final BEFORE UPDATE
                ON apollo_operations_missions FOR EACH ROW
                WHEN (OLD.closed_cause IN ('route_removed', 'reservation_cancelled')
                    AND NEW.closed_cause IS DISTINCT FROM OLD.closed_cause)
                EXECUTE FUNCTION apollo_operations_keep_withdrawn();

            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                ADD CONSTRAINT apollo_operations_mission_events_event_type_check
                    CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                        'reservation_suspended', 'reservation_cancelled', 'reservation_reactivated',
                        'route_reviewed', 'assigned', 'unassigned', 'execution_transition'));
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_missions IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_missions WHERE closed_cause <> 'route_removed')
                    OR EXISTS (SELECT 1 FROM apollo_operations_mission_events
                        WHERE event_type IN ('reservation_suspended', 'reservation_cancelled', 'reservation_reactivated')) THEN
                    RAISE EXCEPTION 'Cannot roll back reservation withdrawals: suspended or cancelled mission history exists';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                ADD CONSTRAINT apollo_operations_mission_events_event_type_check
                    CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                        'route_reviewed', 'assigned', 'unassigned', 'execution_transition'));
            DROP TRIGGER apollo_operations_missions_withdrawn_final ON apollo_operations_missions;
            DROP FUNCTION apollo_operations_keep_withdrawn();
            ALTER TABLE apollo_operations_missions DROP COLUMN closed_scheduled_at, DROP COLUMN closed_cause;
            SQL);
    }
};
