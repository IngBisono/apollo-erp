<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE EXTENSION IF NOT EXISTS btree_gist;
            CREATE FUNCTION apollo_rates_normalize(value text) RETURNS text
                LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
                RETURN lower(btrim(regexp_replace(
                    regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'),
                    U&'[[:space:]\00a0\1680\2000-\200a\2028\2029\202f\205f\3000]+', ' ', 'g')));

            CREATE TABLE apollo_rates_transfers (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                origin_id uuid NOT NULL,
                zone_id uuid NOT NULL,
                mode varchar(7) NOT NULL CHECK (mode IN ('private', 'shared')),
                vehicle varchar(80) NOT NULL CHECK (apollo_rates_normalize(vehicle) <> '' AND vehicle !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_vehicle text GENERATED ALWAYS AS (apollo_rates_normalize(vehicle)) STORED NOT NULL,
                max_passengers integer NOT NULL CHECK (max_passengers > 0),
                charge_unit varchar(7) NOT NULL CHECK (charge_unit IN ('service', 'person')),
                currency varchar(3) NOT NULL CHECK (currency IN ('USD', 'DOP', 'EUR')),
                amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 0.01 AND 9999999999.99),
                starts_on date NOT NULL CHECK (starts_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
                ends_on date CHECK (ends_on > starts_on AND ends_on <= DATE '9999-12-31'),
                agency_id uuid,
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                CONSTRAINT apollo_rates_transfer_overlap EXCLUDE USING gist (
                    operator_id WITH =, origin_id WITH =, zone_id WITH =, mode WITH =,
                    normalized_vehicle WITH =, (coalesce(agency_id::text, '')) WITH =, currency WITH =,
                    (daterange(starts_on, ends_on, '[)')) WITH &&
                ) WHERE (active)
            );
            CREATE INDEX apollo_rates_transfer_options ON apollo_rates_transfers (operator_id, origin_id, zone_id, mode, agency_id)
                WHERE active;

            CREATE TABLE apollo_rates_transfer_changes (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                entity_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, entity_id, revision),
                FOREIGN KEY (operator_id, entity_id) REFERENCES apollo_rates_transfers (operator_id, id)
            );

            CREATE FUNCTION apollo_rates_retain_history() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Transfer rates and changes must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_rates_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_rates_transfer_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_rates_retain_history();
            CREATE TRIGGER apollo_rates_transfers_retain BEFORE DELETE OR TRUNCATE
                ON apollo_rates_transfers FOR EACH STATEMENT EXECUTE FUNCTION apollo_rates_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DROP TABLE apollo_rates_transfer_changes, apollo_rates_transfers;
            DROP FUNCTION apollo_rates_retain_history();
            DROP FUNCTION apollo_rates_normalize(text);
            SQL);
    }
};
