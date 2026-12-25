<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Costs live apart from sale rates. A supplier has one price per service and date, so the currency is not part
        // of the exclusion as it is in sale rates: two currencies would be two debts for the same service.
        DB::unprepared(<<<'SQL'
            CREATE TABLE apollo_rates_supplier_transfers (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                supplier_id uuid NOT NULL,
                origin_id uuid NOT NULL,
                zone_id uuid NOT NULL,
                mode varchar(7) NOT NULL CHECK (mode IN ('private', 'shared')),
                vehicle varchar(80) NOT NULL CHECK (apollo_rates_normalize(vehicle) <> '' AND vehicle !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_vehicle text GENERATED ALWAYS AS (apollo_rates_normalize(vehicle)) STORED NOT NULL,
                max_passengers integer NOT NULL CHECK (max_passengers > 0),
                charge_unit varchar(7) NOT NULL CHECK (charge_unit IN ('service', 'person')),
                currency varchar(3) NOT NULL CHECK (currency IN ('USD', 'DOP')),
                amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 0.01 AND 9999999999.99),
                child_amount numeric(12,2) CHECK (child_amount BETWEEN 0 AND 9999999999.99),
                infant_amount numeric(12,2) CHECK (infant_amount BETWEEN 0 AND 9999999999.99),
                starts_on date NOT NULL CHECK (starts_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
                ends_on date CHECK (ends_on > starts_on AND ends_on <= DATE '9999-12-31'),
                applies_both_directions boolean NOT NULL,
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                CONSTRAINT apollo_rates_supplier_transfers_age_amounts CHECK (
                    charge_unit = 'person' OR (child_amount IS NULL AND infant_amount IS NULL)),
                CONSTRAINT apollo_rates_supplier_transfer_overlap EXCLUDE USING gist (
                    operator_id WITH =, supplier_id WITH =, origin_id WITH =, zone_id WITH =, mode WITH =,
                    normalized_vehicle WITH =, (daterange(starts_on, ends_on, '[)')) WITH &&
                ) WHERE (active)
            );

            CREATE TABLE apollo_rates_supplier_excursions (
                operator_id varchar(64) NOT NULL CHECK (operator_id ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
                id uuid NOT NULL,
                supplier_id uuid NOT NULL,
                excursion_id uuid NOT NULL,
                shift_id uuid,
                charge_unit varchar(6) NOT NULL CHECK (charge_unit IN ('person', 'group', 'unit')),
                currency varchar(3) NOT NULL CHECK (currency IN ('USD', 'DOP')),
                amount numeric(12,2) NOT NULL CHECK (amount BETWEEN 0.01 AND 9999999999.99),
                child_amount numeric(12,2) CHECK (child_amount BETWEEN 0 AND 9999999999.99),
                infant_amount numeric(12,2) CHECK (infant_amount BETWEEN 0 AND 9999999999.99),
                max_passengers integer CHECK (max_passengers > 0),
                unit_name varchar(80) CHECK (apollo_rates_normalize(unit_name) <> '' AND unit_name !~ '[\u0000-\u001f\u007f-\u009f]'),
                normalized_unit_name text GENERATED ALWAYS AS (apollo_rates_normalize(unit_name)) STORED,
                unit_capacity integer CHECK (unit_capacity > 0),
                starts_on date NOT NULL CHECK (starts_on BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
                ends_on date CHECK (ends_on > starts_on AND ends_on <= DATE '9999-12-31'),
                active boolean NOT NULL,
                revision integer NOT NULL CHECK (revision > 0),
                PRIMARY KEY (operator_id, id),
                CONSTRAINT apollo_rates_supplier_excursions_unit_terms CHECK (
                    (charge_unit = 'person' OR (child_amount IS NULL AND infant_amount IS NULL))
                    AND (charge_unit = 'group') = (max_passengers IS NOT NULL)
                    AND (charge_unit = 'unit') = (unit_name IS NOT NULL)
                    AND (charge_unit = 'unit') = (unit_capacity IS NOT NULL)),
                CONSTRAINT apollo_rates_supplier_excursion_overlap EXCLUDE USING gist (
                    operator_id WITH =, supplier_id WITH =, excursion_id WITH =, (coalesce(shift_id::text, '')) WITH =,
                    charge_unit WITH =, (coalesce(normalized_unit_name, '')) WITH =,
                    (daterange(starts_on, ends_on, '[)')) WITH &&
                ) WHERE (active)
            );

            CREATE FUNCTION apollo_rates_retain_supplier_history() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Supplier rates and changes must be retained' USING ERRCODE = '23514';
            END;
            $$;
            SQL);
        foreach (['transfer', 'excursion'] as $kind) {
            DB::unprepared(<<<SQL
                CREATE TABLE apollo_rates_supplier_{$kind}_changes (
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
                    FOREIGN KEY (operator_id, entity_id) REFERENCES apollo_rates_supplier_{$kind}s (operator_id, id)
                );
                CREATE TRIGGER apollo_rates_supplier_{$kind}_changes_append_only BEFORE UPDATE OR DELETE OR TRUNCATE
                    ON apollo_rates_supplier_{$kind}_changes FOR EACH STATEMENT EXECUTE FUNCTION apollo_rates_retain_supplier_history();
                CREATE TRIGGER apollo_rates_supplier_{$kind}s_retain BEFORE DELETE OR TRUNCATE
                    ON apollo_rates_supplier_{$kind}s FOR EACH STATEMENT EXECUTE FUNCTION apollo_rates_retain_supplier_history();
                SQL);
        }
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_rates_supplier_transfers, apollo_rates_supplier_excursions IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_rates_supplier_transfers) OR EXISTS (SELECT 1 FROM apollo_rates_supplier_excursions) THEN
                    RAISE EXCEPTION 'Cannot roll back supplier rates: recorded rates and history exist';
                END IF;
            END $$;
            DROP TABLE apollo_rates_supplier_transfer_changes, apollo_rates_supplier_excursion_changes,
                apollo_rates_supplier_transfers, apollo_rates_supplier_excursions;
            DROP FUNCTION apollo_rates_retain_supplier_history();
            SQL);
    }
};
