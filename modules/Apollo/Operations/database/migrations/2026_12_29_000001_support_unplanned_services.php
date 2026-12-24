<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_services
                ADD COLUMN origin varchar(16) NOT NULL DEFAULT 'reservation'
                    CONSTRAINT apollo_operations_services_origin_check CHECK (origin IN ('reservation', 'go_show', 'agency_urgent')),
                ALTER COLUMN reservation_id DROP NOT NULL,
                DROP CONSTRAINT apollo_operations_services_route_type_check,
                ADD CONSTRAINT apollo_operations_services_route_type_check CHECK (CASE
                    WHEN origin = 'reservation' THEN reservation_id IS NOT NULL
                        AND (service_type = 'transfer') = (route_id IS NOT NULL)
                    ELSE service_type = 'transfer' AND reservation_id IS NULL AND route_id IS NULL
                END);

            CREATE TABLE apollo_operations_unplanned_services (
                operator_id varchar(64) NOT NULL,
                service_id uuid NOT NULL,
                lead_name varchar(160) NOT NULL CHECK (apollo_operations_normalize(lead_name) <> ''
                    AND lead_name !~ '[\u0000-\u001f\u007f-\u009f]'),
                adults integer NOT NULL CHECK (adults BETWEEN 0 AND 999),
                children integer NOT NULL CHECK (children BETWEEN 0 AND 999),
                infants integer NOT NULL CHECK (infants BETWEEN 0 AND 999),
                origin_id uuid NOT NULL,
                destination_id uuid NOT NULL,
                kind varchar(16) NOT NULL CHECK (kind IN ('arrival', 'departure', 'interport', 'local')),
                scheduled_at timestamptz NOT NULL,
                business_date date NOT NULL,
                mode varchar(7) NOT NULL CHECK (mode IN ('private', 'shared')),
                flight varchar(20) CHECK (flight IS NULL OR (apollo_operations_normalize(flight) <> ''
                    AND flight !~ '[\u0000-\u001f\u007f-\u009f]')),
                phone varchar(40) CHECK (phone ~ '^[0-9+(). xX#-]{1,40}$'),
                language varchar(2) CHECK (language ~ '^[a-z]{2}$'),
                claimed_agency_name varchar(160) CHECK (claimed_agency_name IS NULL OR (apollo_operations_normalize(claimed_agency_name) <> ''
                    AND claimed_agency_name !~ '[\u0000-\u001f\u007f-\u009f]')),
                internal_note varchar(2000) CHECK (internal_note IS NULL OR (apollo_operations_normalize(internal_note) <> ''
                    AND internal_note !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]')),
                authorized_by varchar(160) NOT NULL CHECK (apollo_operations_normalize(authorized_by) <> ''
                    AND authorized_by !~ '[\u0000-\u001f\u007f-\u009f]'),
                authorization_reason varchar(500) NOT NULL CHECK (apollo_operations_normalize(authorization_reason) <> ''
                    AND authorization_reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'),
                evidence_kinds jsonb NOT NULL CHECK (jsonb_typeof(evidence_kinds) = 'array'),
                evidence_note varchar(500) CHECK (evidence_note IS NULL OR (apollo_operations_normalize(evidence_note) <> ''
                    AND evidence_note !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]')),
                PRIMARY KEY (operator_id, service_id),
                FOREIGN KEY (operator_id, service_id) REFERENCES apollo_operations_services (operator_id, id),
                CHECK (adults + children + infants >= 1),
                CHECK (origin_id <> destination_id),
                CHECK (business_date = (scheduled_at AT TIME ZONE 'America/Santo_Domingo')::date)
            );
            CREATE INDEX apollo_operations_unplanned_services_date ON apollo_operations_unplanned_services (operator_id, business_date);

            CREATE TABLE apollo_operations_regularizations (
                operator_id varchar(64) NOT NULL,
                service_id uuid NOT NULL,
                status varchar(16) NOT NULL CHECK (status IN ('pending', 'investigating', 'regularized', 'rejected')),
                resolution varchar(500) CHECK (resolution IS NULL OR (apollo_operations_normalize(resolution) <> ''
                    AND resolution !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]')),
                linked_service_id uuid,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, service_id),
                CONSTRAINT apollo_operations_regularizations_linked_unique UNIQUE (operator_id, linked_service_id),
                FOREIGN KEY (operator_id, service_id) REFERENCES apollo_operations_unplanned_services (operator_id, service_id),
                FOREIGN KEY (operator_id, linked_service_id) REFERENCES apollo_operations_services (operator_id, id),
                CHECK ((status = 'regularized') = (linked_service_id IS NOT NULL)),
                CHECK ((status = 'rejected') = (resolution IS NOT NULL))
            );
            CREATE INDEX apollo_operations_regularizations_status ON apollo_operations_regularizations (operator_id, status);

            CREATE TABLE apollo_operations_regularization_events (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                service_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                reason varchar(500) NOT NULL CHECK (apollo_operations_normalize(reason) <> ''
                    AND reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, service_id, revision),
                FOREIGN KEY (operator_id, service_id) REFERENCES apollo_operations_regularizations (operator_id, service_id)
            );

            CREATE TRIGGER apollo_operations_unplanned_services_immutable BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_unplanned_services FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_regularizations_retain BEFORE DELETE OR TRUNCATE
                ON apollo_operations_regularizations FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_regularization_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_regularization_events FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();

            ALTER TABLE apollo_operations_missions
                DROP CONSTRAINT apollo_operations_missions_closed_cause_check,
                ADD CONSTRAINT apollo_operations_missions_closed_cause_check
                    CHECK (closed_cause IN ('route_removed', 'reservation_suspended', 'reservation_cancelled',
                        'unplanned_linked', 'unplanned_rejected'));
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                ADD CONSTRAINT apollo_operations_mission_events_event_type_check
                    CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                        'reservation_suspended', 'reservation_cancelled', 'reservation_reactivated',
                        'route_reviewed', 'assigned', 'unassigned', 'execution_transition', 'no_show_recorded',
                        'unplanned_linked', 'unplanned_unlinked', 'unplanned_rejected', 'unplanned_reopened'));
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_services, apollo_operations_missions, apollo_operations_mission_events,
                apollo_operations_unplanned_services, apollo_operations_regularizations, apollo_operations_regularization_events IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_services WHERE origin <> 'reservation')
                    OR EXISTS (SELECT 1 FROM apollo_operations_missions WHERE closed_cause IN ('unplanned_linked', 'unplanned_rejected'))
                    OR EXISTS (SELECT 1 FROM apollo_operations_mission_events WHERE event_type LIKE 'unplanned\_%') THEN
                    RAISE EXCEPTION 'Cannot roll back unplanned operations services: unplanned services or their history exist';
                END IF;
            END $$;
            DROP TABLE apollo_operations_regularization_events, apollo_operations_regularizations, apollo_operations_unplanned_services;
            ALTER TABLE apollo_operations_mission_events
                DROP CONSTRAINT apollo_operations_mission_events_event_type_check,
                ADD CONSTRAINT apollo_operations_mission_events_event_type_check
                    CHECK (event_type IN ('mission_created', 'route_changed', 'route_removed',
                        'reservation_suspended', 'reservation_cancelled', 'reservation_reactivated',
                        'route_reviewed', 'assigned', 'unassigned', 'execution_transition', 'no_show_recorded'));
            ALTER TABLE apollo_operations_missions
                DROP CONSTRAINT apollo_operations_missions_closed_cause_check,
                ADD CONSTRAINT apollo_operations_missions_closed_cause_check
                    CHECK (closed_cause IN ('route_removed', 'reservation_suspended', 'reservation_cancelled'));
            ALTER TABLE apollo_operations_services
                DROP CONSTRAINT apollo_operations_services_route_type_check,
                DROP COLUMN origin,
                ALTER COLUMN reservation_id SET NOT NULL,
                ADD CONSTRAINT apollo_operations_services_route_type_check CHECK (
                    (service_type = 'transfer' AND route_id IS NOT NULL)
                    OR (service_type = 'excursion' AND route_id IS NULL)
                );
            SQL);
    }
};
