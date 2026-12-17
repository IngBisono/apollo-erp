<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE FUNCTION apollo_operations_normalize(value text) RETURNS text
                LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
                RETURN lower(btrim(regexp_replace(
                    regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'),
                    U&'[[:space:]\00a0\1680\2000-\200a\2028\2029\202f\205f\3000]+', ' ', 'g')));

            CREATE TABLE apollo_operations_services (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                route_id uuid NOT NULL,
                reservation_id uuid NOT NULL,
                branch_id varchar(64) CHECK (branch_id IS NULL OR branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, route_id)
            );
            CREATE INDEX apollo_operations_services_reservation ON apollo_operations_services (operator_id, reservation_id);

            CREATE TABLE apollo_operations_missions (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                branch_id varchar(64) CHECK (branch_id IS NULL OR branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                planning_status varchar(16) NOT NULL CHECK (planning_status IN ('unassigned', 'assigned')),
                execution_status varchar(16) NOT NULL CHECK (execution_status IN ('pending', 'in_progress', 'completed')),
                route_changed boolean NOT NULL DEFAULT false,
                assignment_kind varchar(16) CHECK (assignment_kind IS NULL OR assignment_kind IN ('own', 'supplier')),
                supplier_id uuid,
                driver_name varchar(80) CHECK (driver_name IS NULL OR (apollo_operations_normalize(driver_name) <> ''
                    AND driver_name !~ '[\u0000-\u001f\u007f-\u009f]')),
                vehicle_label varchar(80) CHECK (vehicle_label IS NULL OR (apollo_operations_normalize(vehicle_label) <> ''
                    AND vehicle_label !~ '[\u0000-\u001f\u007f-\u009f]')),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                CHECK (CASE
                    WHEN planning_status = 'unassigned' THEN
                        assignment_kind IS NULL AND supplier_id IS NULL AND driver_name IS NULL
                        AND vehicle_label IS NULL AND execution_status = 'pending' AND NOT route_changed
                    ELSE assignment_kind IS NOT NULL
                END),
                CHECK (CASE
                    WHEN assignment_kind = 'own' THEN
                        supplier_id IS NULL AND driver_name IS NOT NULL AND vehicle_label IS NOT NULL
                    WHEN assignment_kind = 'supplier' THEN
                        supplier_id IS NOT NULL
                    ELSE true
                END)
            );
            CREATE INDEX apollo_operations_missions_status ON apollo_operations_missions (operator_id, branch_id, planning_status, execution_status);

            CREATE TABLE apollo_operations_mission_services (
                operator_id varchar(64) NOT NULL,
                mission_id uuid NOT NULL,
                service_id uuid NOT NULL,
                position integer NOT NULL CHECK (position > 0),
                PRIMARY KEY (operator_id, mission_id, service_id),
                UNIQUE (operator_id, service_id),
                UNIQUE (operator_id, mission_id, position),
                FOREIGN KEY (operator_id, mission_id) REFERENCES apollo_operations_missions (operator_id, id),
                FOREIGN KEY (operator_id, service_id) REFERENCES apollo_operations_services (operator_id, id)
            );

            CREATE TABLE apollo_operations_mission_stops (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                mission_id uuid NOT NULL,
                service_id uuid NOT NULL,
                position integer NOT NULL CHECK (position > 0),
                stop_type varchar(16) NOT NULL CHECK (stop_type IN ('pickup', 'dropoff')),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, mission_id, position),
                UNIQUE (operator_id, service_id, stop_type),
                FOREIGN KEY (operator_id, mission_id, service_id) REFERENCES apollo_operations_mission_services (operator_id, mission_id, service_id)
            );

            CREATE TABLE apollo_operations_mission_events (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                mission_id uuid NOT NULL,
                event_type varchar(32) NOT NULL CHECK (event_type IN ('mission_created', 'route_changed', 'route_reviewed', 'assigned', 'unassigned', 'execution_transition')),
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                reason varchar(500) CHECK (reason IS NULL OR (apollo_operations_normalize(reason) <> ''
                    AND reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]')),
                changed_fields jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(changed_fields) = 'array'
                    AND changed_fields <@ '["origin","destination","scheduled_at","mode","passengers"]'::jsonb
                    AND CASE
                        WHEN event_type = 'route_changed' THEN jsonb_array_length(changed_fields) BETWEEN 1 AND 5
                        ELSE changed_fields = '[]'::jsonb
                    END),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, mission_id, revision),
                FOREIGN KEY (operator_id, mission_id) REFERENCES apollo_operations_missions (operator_id, id)
            );
            CREATE INDEX apollo_operations_mission_events_history ON apollo_operations_mission_events (operator_id, mission_id, revision DESC);

            CREATE FUNCTION apollo_operations_retain_history() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Operations services, missions and events must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_operations_mission_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_mission_events FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_services_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_services FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_missions_retain BEFORE DELETE OR TRUNCATE
                ON apollo_operations_missions FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_mission_services_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_mission_services FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_mission_stops_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_mission_stops FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DROP TABLE apollo_operations_mission_events, apollo_operations_mission_stops, apollo_operations_mission_services, apollo_operations_missions, apollo_operations_services;
            DROP FUNCTION apollo_operations_retain_history();
            DROP FUNCTION apollo_operations_normalize(text);
            SQL);
    }
};
