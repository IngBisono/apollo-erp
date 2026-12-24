<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_operations_drivers (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                name varchar(80) NOT NULL CHECK (apollo_operations_normalize(name) <> ''
                    AND name !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_name text GENERATED ALWAYS AS (apollo_operations_normalize(name)) STORED NOT NULL,
                phone varchar(40) CHECK (phone ~ '^[0-9+(). xX#-]{1,40}$'),
                languages jsonb NOT NULL CHECK (jsonb_typeof(languages) = 'array' AND jsonb_array_length(languages) <= 10),
                license_expires_on date,
                active boolean NOT NULL,
                unavailability jsonb NOT NULL CHECK (jsonb_typeof(unavailability) = 'array' AND jsonb_array_length(unavailability) <= 100),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id)
            );
            CREATE INDEX apollo_operations_drivers_list ON apollo_operations_drivers (operator_id, normalized_name, id);

            CREATE TABLE apollo_operations_vehicles (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                name varchar(80) NOT NULL CHECK (apollo_operations_normalize(name) <> ''
                    AND name !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_name text GENERATED ALWAYS AS (apollo_operations_normalize(name)) STORED NOT NULL,
                plate varchar(20) CHECK (plate IS NULL OR (apollo_operations_normalize(plate) <> ''
                    AND plate !~ '[\u0000-\u001f\u007f-\u009f]')),
                normalized_plate text GENERATED ALWAYS AS (apollo_operations_normalize(plate)) STORED,
                vehicle_type varchar(80) NOT NULL CHECK (apollo_operations_normalize(vehicle_type) <> ''
                    AND vehicle_type !~ '[\u0000-\u001f\u007f-\u009f]'),
                passenger_capacity integer NOT NULL CHECK (passenger_capacity BETWEEN 1 AND 999),
                luggage_capacity integer CHECK (luggage_capacity BETWEEN 0 AND 999),
                active boolean NOT NULL,
                unavailability jsonb NOT NULL CHECK (jsonb_typeof(unavailability) = 'array' AND jsonb_array_length(unavailability) <= 100),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id)
            );
            CREATE INDEX apollo_operations_vehicles_list ON apollo_operations_vehicles (operator_id, normalized_name, id);

            CREATE TABLE apollo_operations_fleet_changes (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                entity varchar(10) NOT NULL CHECK (entity IN ('drivers', 'vehicles')),
                entity_id uuid NOT NULL,
                driver_id uuid GENERATED ALWAYS AS (CASE WHEN entity = 'drivers' THEN entity_id END) STORED,
                vehicle_id uuid GENERATED ALWAYS AS (CASE WHEN entity = 'vehicles' THEN entity_id END) STORED,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, entity, entity_id, revision),
                FOREIGN KEY (operator_id, driver_id) REFERENCES apollo_operations_drivers (operator_id, id),
                FOREIGN KEY (operator_id, vehicle_id) REFERENCES apollo_operations_vehicles (operator_id, id)
            );

            CREATE TRIGGER apollo_operations_drivers_retain BEFORE DELETE OR TRUNCATE
                ON apollo_operations_drivers FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_vehicles_retain BEFORE DELETE OR TRUNCATE
                ON apollo_operations_vehicles FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();
            CREATE TRIGGER apollo_operations_fleet_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_operations_fleet_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_operations_retain_history();

            ALTER TABLE apollo_operations_missions
                ADD COLUMN driver_id uuid,
                ADD COLUMN vehicle_id uuid,
                ADD CONSTRAINT apollo_operations_missions_fleet_check CHECK (
                    (driver_id IS NULL) = (vehicle_id IS NULL)
                    AND (driver_id IS NULL OR assignment_kind IS NOT DISTINCT FROM 'own')),
                ADD CONSTRAINT apollo_operations_missions_driver_fk
                    FOREIGN KEY (operator_id, driver_id) REFERENCES apollo_operations_drivers (operator_id, id),
                ADD CONSTRAINT apollo_operations_missions_vehicle_fk
                    FOREIGN KEY (operator_id, vehicle_id) REFERENCES apollo_operations_vehicles (operator_id, id);
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_missions, apollo_operations_drivers, apollo_operations_vehicles, apollo_operations_fleet_changes IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_drivers)
                    OR EXISTS (SELECT 1 FROM apollo_operations_vehicles)
                    OR EXISTS (SELECT 1 FROM apollo_operations_fleet_changes) THEN
                    RAISE EXCEPTION 'Cannot roll back operations fleet: drivers, vehicles or their history exist';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_missions
                DROP CONSTRAINT apollo_operations_missions_vehicle_fk,
                DROP CONSTRAINT apollo_operations_missions_driver_fk,
                DROP CONSTRAINT apollo_operations_missions_fleet_check,
                DROP COLUMN vehicle_id,
                DROP COLUMN driver_id;
            DROP TABLE apollo_operations_fleet_changes, apollo_operations_vehicles, apollo_operations_drivers;
            SQL);
    }
};
