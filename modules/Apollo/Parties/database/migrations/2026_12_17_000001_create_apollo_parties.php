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

            CREATE FUNCTION apollo_parties_normalize(value text) RETURNS text
                LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
                RETURN lower(btrim(regexp_replace(
                    regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'),
                    U&'[[:space:]\00a0\1680\2000-\200a\2028\2029\202f\205f\3000]+', ' ', 'g')));

            CREATE TABLE apollo_parties_profiles (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                kind varchar(9) NOT NULL CHECK (kind IN ('agencies', 'contacts', 'suppliers')),
                partner_id bigint NOT NULL CHECK (partner_id > 0),
                agency_id uuid,
                agency_kind varchar(9) GENERATED ALWAYS AS (CASE WHEN agency_id IS NOT NULL THEN 'agencies' END) STORED,
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                reference_policy varchar(8),
                services jsonb NOT NULL,
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, id, kind),
                UNIQUE (partner_id, kind),
                EXCLUDE USING gist (partner_id WITH =, operator_id WITH <>),
                FOREIGN KEY (operator_id, agency_id, agency_kind) REFERENCES apollo_parties_profiles (operator_id, id, kind),
                CHECK ((kind = 'contacts') = (agency_id IS NOT NULL)),
                CHECK (CASE WHEN kind = 'agencies'
                    THEN reference_policy IS NOT NULL AND reference_policy IN ('required', 'optional', 'unused')
                    ELSE reference_policy IS NULL END),
                CHECK (CASE WHEN kind = 'suppliers'
                    THEN services IN ('["excursion"]', '["transport"]', '["excursion","transport"]')
                    ELSE services = '[]'::jsonb END)
            );
            CREATE INDEX apollo_parties_directory ON apollo_parties_profiles (operator_id, kind, agency_id, id);

            CREATE TABLE apollo_parties_changes (
                operator_id varchar(64) NOT NULL,
                operation_id uuid NOT NULL,
                actor_user_id bigint NOT NULL CHECK (actor_user_id > 0),
                actor_membership_id uuid NOT NULL,
                entity_id uuid NOT NULL,
                fingerprint varchar(64) NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
                before jsonb CHECK (before IS NULL OR jsonb_typeof(before) = 'object'),
                after jsonb NOT NULL CHECK (jsonb_typeof(after) = 'object'),
                revision integer GENERATED ALWAYS AS ((after->>'revision')::integer) STORED NOT NULL CHECK (revision > 0),
                canonical_fields jsonb NOT NULL CHECK (jsonb_typeof(canonical_fields) = 'array'
                    AND canonical_fields <@ '["name","tax_id","email","phone"]'),
                occurred_at timestamptz NOT NULL,
                PRIMARY KEY (operator_id, operation_id),
                UNIQUE (operator_id, entity_id, revision),
                FOREIGN KEY (operator_id, entity_id) REFERENCES apollo_parties_profiles (operator_id, id)
            );

            CREATE FUNCTION apollo_parties_reject_removal() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Party profiles and changes must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_parties_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_parties_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_parties_reject_removal();
            CREATE TRIGGER apollo_parties_profiles_retain BEFORE DELETE OR TRUNCATE
                ON apollo_parties_profiles FOR EACH STATEMENT EXECUTE FUNCTION apollo_parties_reject_removal();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DROP TABLE apollo_parties_changes, apollo_parties_profiles;
            DROP FUNCTION apollo_parties_reject_removal();
            DROP FUNCTION apollo_parties_normalize(text);
            SQL);
    }
};
