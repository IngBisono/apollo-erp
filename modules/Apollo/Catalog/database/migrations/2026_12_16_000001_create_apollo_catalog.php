<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // btree_gist supplies equality for operator and place in the date-range exclusion.
        DB::unprepared(<<<'SQL'
            CREATE EXTENSION IF NOT EXISTS btree_gist;

            CREATE FUNCTION apollo_catalog_normalize(value text) RETURNS text
                LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
                RETURN lower(btrim(regexp_replace(
                    regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'),
                    U&'[[:space:]\00a0\1680\2000-\200a\2028\2029\202f\205f\3000]+', ' ', 'g')));

            CREATE TABLE apollo_catalog_zones (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                code varchar(32) NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,31}$'),
                name varchar(160) NOT NULL CHECK (apollo_catalog_normalize(name) <> ''),
                normalized_name text GENERATED ALWAYS AS (apollo_catalog_normalize(name)) STORED,
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, code),
                UNIQUE (operator_id, normalized_name)
            );

            CREATE TABLE apollo_catalog_places (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                type varchar(17) NOT NULL CHECK (type IN ('airport', 'seaport', 'lodging', 'point_of_interest')),
                zone_eligible boolean GENERATED ALWAYS AS (type IN ('lodging', 'point_of_interest')) STORED,
                name varchar(160) NOT NULL CHECK (apollo_catalog_normalize(name) <> ''),
                normalized_name text GENERATED ALWAYS AS (apollo_catalog_normalize(name)) STORED,
                iata_code varchar(3) CHECK (iata_code IS NULL OR (type = 'airport' AND iata_code ~ '^[A-Z]{3}$')),
                aliases jsonb NOT NULL CHECK (jsonb_typeof(aliases) = 'array' AND jsonb_array_length(aliases) <= 5
                    AND NOT jsonb_path_exists(aliases, '$[*] ? (@.type() != "string")')),
                access_instructions varchar(500),
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, id, zone_eligible),
                UNIQUE (operator_id, type, normalized_name),
                UNIQUE (operator_id, iata_code)
            );

            CREATE TABLE apollo_catalog_place_zones (
                operator_id varchar(64) NOT NULL,
                place_id uuid NOT NULL,
                zone_id uuid NOT NULL,
                zone_eligible boolean NOT NULL DEFAULT true CHECK (zone_eligible),
                starts_on date NOT NULL CHECK (isfinite(starts_on) AND starts_on >= DATE '0001-01-01' AND starts_on <= DATE '9999-12-31'),
                ends_on date CHECK (isfinite(ends_on) AND ends_on > starts_on AND ends_on <= DATE '9999-12-31'),
                PRIMARY KEY (operator_id, place_id, starts_on),
                FOREIGN KEY (operator_id, place_id, zone_eligible) REFERENCES apollo_catalog_places (operator_id, id, zone_eligible),
                FOREIGN KEY (operator_id, zone_id) REFERENCES apollo_catalog_zones (operator_id, id),
                EXCLUDE USING gist (operator_id WITH =, place_id WITH =, daterange(starts_on, ends_on, '[)') WITH &&)
            );
            CREATE INDEX apollo_catalog_place_zones_zone ON apollo_catalog_place_zones (operator_id, zone_id, starts_on);

            CREATE TABLE apollo_catalog_changes (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                entity varchar(6) NOT NULL CHECK (entity IN ('zones', 'places')),
                entity_id uuid NOT NULL,
                zone_id uuid GENERATED ALWAYS AS (CASE WHEN entity = 'zones' THEN entity_id END) STORED,
                place_id uuid GENERATED ALWAYS AS (CASE WHEN entity = 'places' THEN entity_id END) STORED,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                before jsonb,
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, entity, entity_id, revision),
                FOREIGN KEY (operator_id, zone_id) REFERENCES apollo_catalog_zones (operator_id, id),
                FOREIGN KEY (operator_id, place_id) REFERENCES apollo_catalog_places (operator_id, id)
            );
            CREATE FUNCTION apollo_catalog_reject_removal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Catalog data and changes must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_catalog_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_catalog_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_catalog_reject_removal();
            CREATE TRIGGER apollo_catalog_zones_retain BEFORE DELETE OR TRUNCATE
                ON apollo_catalog_zones FOR EACH STATEMENT EXECUTE FUNCTION apollo_catalog_reject_removal();
            CREATE TRIGGER apollo_catalog_places_retain BEFORE DELETE OR TRUNCATE
                ON apollo_catalog_places FOR EACH STATEMENT EXECUTE FUNCTION apollo_catalog_reject_removal();
            CREATE TRIGGER apollo_catalog_place_zones_retain BEFORE DELETE OR TRUNCATE
                ON apollo_catalog_place_zones FOR EACH STATEMENT EXECUTE FUNCTION apollo_catalog_reject_removal();
            SQL);
    }

    public function down(): void
    {
        // An extension can be used by other modules or predate this migration.
        DB::unprepared(<<<'SQL'
            DROP TABLE apollo_catalog_changes, apollo_catalog_place_zones, apollo_catalog_places, apollo_catalog_zones;
            DROP FUNCTION apollo_catalog_reject_removal();
            DROP FUNCTION apollo_catalog_normalize(text);
            SQL);
    }
};
