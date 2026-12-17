<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE FUNCTION apollo_excursions_normalize(value text) RETURNS text
                LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
                RETURN lower(btrim(regexp_replace(
                    regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'),
                    U&'[[:space:]\00a0\1680\2000-\200a\2028\2029\202f\205f\3000]+', ' ', 'g')));

            CREATE TABLE apollo_excursions (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                name varchar(160) NOT NULL CHECK (apollo_excursions_normalize(name) <> ''
                    AND name !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_name text GENERATED ALWAYS AS (apollo_excursions_normalize(name)) STORED NOT NULL,
                description varchar(2000) CHECK (description IS NULL OR (apollo_excursions_normalize(description) <> ''
                    AND description !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]')),
                active boolean NOT NULL,
                duration_minutes integer CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 10080),
                transport_included boolean NOT NULL,
                children_allowed boolean NOT NULL,
                infants_allowed boolean NOT NULL,
                min_passengers integer CHECK (min_passengers IS NULL OR min_passengers BETWEEN 1 AND 999),
                max_passengers integer CHECK (max_passengers IS NULL OR max_passengers BETWEEN 1 AND 999),
                weekdays jsonb NOT NULL CHECK (jsonb_typeof(weekdays) = 'array'
                    AND jsonb_array_length(weekdays) BETWEEN 1 AND 7),
                seasons jsonb NOT NULL CHECK (jsonb_typeof(seasons) = 'array'),
                closed_dates jsonb NOT NULL CHECK (jsonb_typeof(closed_dates) = 'array'
                    AND jsonb_array_length(closed_dates) <= 366),
                supplier_ids jsonb NOT NULL CHECK (jsonb_typeof(supplier_ids) = 'array'
                    AND jsonb_array_length(supplier_ids) <= 20),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, normalized_name),
                CHECK (min_passengers IS NULL OR max_passengers IS NULL OR min_passengers <= max_passengers)
            );
            CREATE INDEX apollo_excursions_directory ON apollo_excursions (operator_id, active, normalized_name, id);

            CREATE TABLE apollo_excursion_shifts (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                excursion_id uuid NOT NULL,
                id uuid NOT NULL,
                position integer NOT NULL CHECK (position > 0),
                name varchar(80) NOT NULL CHECK (apollo_excursions_normalize(name) <> ''
                    AND name !~ '[\u0000-\u001f\u007f-\u009f]'),
                departure_time varchar(5) NOT NULL CHECK (departure_time ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'),
                active boolean NOT NULL,
                PRIMARY KEY (operator_id, excursion_id, id),
                FOREIGN KEY (operator_id, excursion_id) REFERENCES apollo_excursions (operator_id, id)
            );
            CREATE INDEX apollo_excursion_shifts_order ON apollo_excursion_shifts (operator_id, excursion_id, position, id);

            CREATE TABLE apollo_excursion_pickups (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                excursion_id uuid NOT NULL,
                place_id uuid NOT NULL,
                shift_id uuid,
                supplier_id uuid,
                pickup_time varchar(5) NOT NULL CHECK (pickup_time ~ '^(?:[01][0-9]|2[0-3]):[0-5][0-9]$'),
                location varchar(160) NOT NULL CHECK (apollo_excursions_normalize(location) <> ''
                    AND location !~ '[\u0000-\u001f\u007f-\u009f]'),
                instructions varchar(500) CHECK (instructions IS NULL OR (apollo_excursions_normalize(instructions) <> ''
                    AND instructions !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]')),
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                FOREIGN KEY (operator_id, excursion_id) REFERENCES apollo_excursions (operator_id, id),
                FOREIGN KEY (operator_id, excursion_id, shift_id) REFERENCES apollo_excursion_shifts (operator_id, excursion_id, id)
            );
            CREATE UNIQUE INDEX apollo_excursion_pickups_active_unique
                ON apollo_excursion_pickups (
                    operator_id,
                    excursion_id,
                    place_id,
                    coalesce(shift_id, '00000000-0000-0000-0000-000000000000'::uuid),
                    coalesce(supplier_id, '00000000-0000-0000-0000-000000000000'::uuid)
                )
                WHERE active;
            CREATE INDEX apollo_excursion_pickups_lookup
                ON apollo_excursion_pickups (operator_id, excursion_id, place_id, active);

            CREATE TABLE apollo_excursion_changes (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                entity varchar(10) NOT NULL CHECK (entity IN ('excursions', 'pickups')),
                entity_id uuid NOT NULL,
                excursion_id uuid GENERATED ALWAYS AS (CASE WHEN entity = 'excursions' THEN entity_id END) STORED,
                pickup_id uuid GENERATED ALWAYS AS (CASE WHEN entity = 'pickups' THEN entity_id END) STORED,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, entity, entity_id, revision),
                FOREIGN KEY (operator_id, excursion_id) REFERENCES apollo_excursions (operator_id, id),
                FOREIGN KEY (operator_id, pickup_id) REFERENCES apollo_excursion_pickups (operator_id, id)
            );
            CREATE INDEX apollo_excursion_changes_history ON apollo_excursion_changes (operator_id, entity, entity_id, revision DESC);

            CREATE FUNCTION apollo_excursions_retain_history() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Excursions, shifts, pickups and changes must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_excursion_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_excursion_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_excursions_retain_history();
            CREATE TRIGGER apollo_excursions_retain BEFORE DELETE OR TRUNCATE
                ON apollo_excursions FOR EACH STATEMENT EXECUTE FUNCTION apollo_excursions_retain_history();
            CREATE TRIGGER apollo_excursion_shifts_retain BEFORE DELETE OR TRUNCATE
                ON apollo_excursion_shifts FOR EACH STATEMENT EXECUTE FUNCTION apollo_excursions_retain_history();
            CREATE TRIGGER apollo_excursion_pickups_retain BEFORE DELETE OR TRUNCATE
                ON apollo_excursion_pickups FOR EACH STATEMENT EXECUTE FUNCTION apollo_excursions_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DROP TABLE apollo_excursion_changes, apollo_excursion_pickups, apollo_excursion_shifts, apollo_excursions;
            DROP FUNCTION apollo_excursions_retain_history();
            DROP FUNCTION apollo_excursions_normalize(text);
            SQL);
    }
};
