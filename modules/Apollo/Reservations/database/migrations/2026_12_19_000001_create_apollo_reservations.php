<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE FUNCTION apollo_reservations_normalize(value text) RETURNS text
                LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog
                RETURN lower(btrim(regexp_replace(
                    regexp_replace(normalize(value, NFD), U&'[\0300-\036f]', '', 'g'),
                    U&'[[:space:]\00a0\1680\2000-\200a\2028\2029\202f\205f\3000]+', ' ', 'g')));

            CREATE TABLE apollo_reservation_sequences (
                operator_id varchar(64) PRIMARY KEY CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                last_number bigint NOT NULL CHECK (last_number >= 0)
            );

            CREATE TABLE apollo_reservations (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                branch_id varchar(64) CHECK (branch_id IS NULL OR branch_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                code varchar(16) NOT NULL CHECK (code ~ '^R-[0-9]{6,}$'),
                type varchar(16) NOT NULL CHECK (type = 'transfer'),
                holder_name varchar(160) NOT NULL CHECK (apollo_reservations_normalize(holder_name) <> ''
                    AND holder_name !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_holder_name text GENERATED ALWAYS AS (apollo_reservations_normalize(holder_name)) STORED NOT NULL,
                email varchar(254) CHECK (email IS NULL OR (char_length(email) > 0 AND email !~ '[\u0000-\u001f\u007f-\u009f]')),
                phone varchar(40) CHECK (phone IS NULL OR phone ~ '^[0-9+(). xX#-]{1,40}$'),
                adults integer NOT NULL CHECK (adults BETWEEN 0 AND 999),
                children integer NOT NULL CHECK (children BETWEEN 0 AND 999),
                infants integer NOT NULL CHECK (infants BETWEEN 0 AND 999),
                language varchar(2) CHECK (language IS NULL OR language ~ '^[a-z]{2}$'),
                public_notes varchar(2000) CHECK (public_notes IS NULL OR public_notes !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'),
                internal_notes varchar(2000) CHECK (internal_notes IS NULL OR internal_notes !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'),
                source varchar(16) NOT NULL CHECK (source IN ('agency', 'representative', 'office')),
                channel varchar(3) GENERATED ALWAYS AS (CASE WHEN source = 'agency' THEN 'b2b' ELSE 'b2c' END) STORED NOT NULL,
                agency_id uuid,
                contact_id uuid,
                agency_reference varchar(120) CHECK (agency_reference IS NULL OR (apollo_reservations_normalize(agency_reference) <> ''
                    AND agency_reference !~ '[\u0000-\u001f\u007f-\u009f]')),
                representative_user_id bigint CHECK (representative_user_id IS NULL OR representative_user_id > 0),
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, code),
                CHECK (adults + children + infants >= 1),
                CHECK (CASE
                    WHEN source = 'agency' THEN agency_id IS NOT NULL AND representative_user_id IS NULL
                    WHEN source = 'representative' THEN representative_user_id IS NOT NULL AND agency_id IS NULL AND contact_id IS NULL AND agency_reference IS NULL
                    ELSE agency_id IS NULL AND contact_id IS NULL AND agency_reference IS NULL AND representative_user_id IS NULL
                END)
            );
            CREATE INDEX apollo_reservations_branch_code ON apollo_reservations (operator_id, branch_id, code);
            CREATE INDEX apollo_reservations_agency ON apollo_reservations (operator_id, agency_id) WHERE agency_id IS NOT NULL;

            CREATE TABLE apollo_reservation_members (
                operator_id varchar(64) NOT NULL,
                reservation_id uuid NOT NULL,
                position integer NOT NULL CHECK (position BETWEEN 1 AND 200),
                name varchar(160) NOT NULL CHECK (apollo_reservations_normalize(name) <> ''
                    AND name !~ '[\u0000-\u001f\u007f-\u009f]'),
                PRIMARY KEY (operator_id, reservation_id, position),
                FOREIGN KEY (operator_id, reservation_id) REFERENCES apollo_reservations (operator_id, id)
            );

            CREATE TABLE apollo_reservation_routes (
                operator_id varchar(64) NOT NULL,
                id uuid NOT NULL,
                reservation_id uuid NOT NULL,
                position integer NOT NULL CHECK (position > 0),
                origin_id uuid NOT NULL,
                destination_id uuid NOT NULL,
                classification varchar(16) NOT NULL CHECK (classification IN ('arrival', 'departure', 'interhotel', 'interport')),
                mode varchar(7) NOT NULL CHECK (mode IN ('private', 'shared')),
                scheduled_at timestamptz NOT NULL,
                business_date date NOT NULL CHECK (business_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
                flight varchar(20) CHECK (flight IS NULL OR (apollo_reservations_normalize(flight) <> ''
                    AND flight !~ '[\u0000-\u001f\u007f-\u009f]')),
                zone_id uuid,
                rate_status varchar(16) NOT NULL CHECK (rate_status IN ('authorized', 'pending')),
                rate_id uuid,
                rate_revision integer CHECK (rate_revision IS NULL OR rate_revision > 0),
                rate_amount numeric(12,2) CHECK (rate_amount IS NULL OR rate_amount BETWEEN 0.01 AND 9999999999.99),
                rate_charge_unit varchar(7) CHECK (rate_charge_unit IS NULL OR rate_charge_unit IN ('service', 'person')),
                rate_currency varchar(3) CHECK (rate_currency IS NULL OR rate_currency IN ('USD', 'DOP', 'EUR')),
                rate_vehicle varchar(80) CHECK (rate_vehicle IS NULL OR (apollo_reservations_normalize(rate_vehicle) <> ''
                    AND rate_vehicle !~ '[\u0000-\u001f\u007f-\u009f]')),
                rate_max_passengers integer CHECK (rate_max_passengers IS NULL OR rate_max_passengers > 0),
                total_amount numeric(15,2) CHECK (total_amount IS NULL OR total_amount >= 0.01),
                total_status varchar(16) NOT NULL CHECK (total_status IN ('calculated', 'rule_pending', 'rate_pending')),
                PRIMARY KEY (operator_id, id),
                UNIQUE (operator_id, reservation_id, position),
                FOREIGN KEY (operator_id, reservation_id) REFERENCES apollo_reservations (operator_id, id),
                CHECK (CASE
                    WHEN rate_status = 'authorized' THEN
                        zone_id IS NOT NULL AND rate_id IS NOT NULL AND rate_revision IS NOT NULL
                        AND rate_amount IS NOT NULL AND rate_charge_unit IS NOT NULL AND rate_currency IS NOT NULL
                        AND rate_vehicle IS NOT NULL AND rate_max_passengers IS NOT NULL
                        AND total_status IN ('calculated', 'rule_pending')
                    ELSE
                        rate_id IS NULL AND rate_revision IS NULL AND rate_amount IS NULL
                        AND rate_charge_unit IS NULL AND rate_currency IS NULL AND rate_vehicle IS NULL
                        AND rate_max_passengers IS NULL AND total_amount IS NULL AND total_status = 'rate_pending'
                END),
                CHECK ((total_status = 'calculated') = (total_amount IS NOT NULL))
            );
            CREATE INDEX apollo_reservation_routes_schedule ON apollo_reservation_routes (operator_id, scheduled_at, reservation_id);
            CREATE INDEX apollo_reservation_routes_business ON apollo_reservation_routes (operator_id, business_date, mode, rate_status, reservation_id);

            CREATE TABLE apollo_reservation_changes (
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
                FOREIGN KEY (operator_id, entity_id) REFERENCES apollo_reservations (operator_id, id)
            );

            CREATE FUNCTION apollo_reservations_retain_history() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Reservations and changes must be retained' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_reservation_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                ON apollo_reservation_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            CREATE TRIGGER apollo_reservations_retain BEFORE DELETE OR TRUNCATE
                ON apollo_reservations FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            CREATE TRIGGER apollo_reservation_routes_retain BEFORE DELETE OR TRUNCATE
                ON apollo_reservation_routes FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            CREATE TRIGGER apollo_reservation_sequences_retain BEFORE DELETE OR TRUNCATE
                ON apollo_reservation_sequences FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DROP TABLE apollo_reservation_changes, apollo_reservation_routes, apollo_reservation_members, apollo_reservations, apollo_reservation_sequences;
            DROP FUNCTION apollo_reservations_retain_history();
            DROP FUNCTION apollo_reservations_normalize(text);
            SQL);
    }
};
