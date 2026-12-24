<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Existing excursions read as pending through the column defaults; no recorded amount is recalculated.
        // A calculated total of 0.00 is free and differs from a missing total.
        // Three age groups of 999 passengers at the maximum amount need 14 integer digits.
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_reservation_routes
                DROP CONSTRAINT apollo_reservation_routes_total_amount_check,
                ALTER COLUMN total_amount TYPE numeric(16,2),
                ADD CONSTRAINT apollo_reservation_routes_total_amount_check CHECK (total_amount >= 0),
                ADD COLUMN rate_child_amount numeric(12,2) CHECK (rate_child_amount BETWEEN 0 AND 9999999999.99),
                ADD COLUMN rate_infant_amount numeric(12,2) CHECK (rate_infant_amount BETWEEN 0 AND 9999999999.99),
                ADD CONSTRAINT apollo_reservation_routes_age_amounts CHECK (
                    rate_charge_unit IS NOT DISTINCT FROM 'person' OR (rate_child_amount IS NULL AND rate_infant_amount IS NULL));

            ALTER TABLE apollo_reservation_excursions
                ADD COLUMN rate_status varchar(16) NOT NULL DEFAULT 'pending' CHECK (rate_status IN ('authorized', 'pending')),
                ADD COLUMN rate_id uuid,
                ADD COLUMN rate_revision integer CHECK (rate_revision > 0),
                ADD COLUMN rate_charge_unit varchar(6) CHECK (rate_charge_unit IN ('person', 'group', 'unit')),
                ADD COLUMN rate_currency varchar(3) CHECK (rate_currency IN ('USD', 'DOP', 'EUR')),
                ADD COLUMN rate_amount numeric(12,2) CHECK (rate_amount BETWEEN 0.01 AND 9999999999.99),
                ADD COLUMN rate_child_amount numeric(12,2) CHECK (rate_child_amount BETWEEN 0 AND 9999999999.99),
                ADD COLUMN rate_infant_amount numeric(12,2) CHECK (rate_infant_amount BETWEEN 0 AND 9999999999.99),
                ADD COLUMN rate_max_passengers integer CHECK (rate_max_passengers BETWEEN 1 AND 999),
                ADD COLUMN rate_unit_name varchar(80) CHECK (apollo_reservations_normalize(rate_unit_name) <> ''),
                ADD COLUMN rate_unit_capacity integer CHECK (rate_unit_capacity BETWEEN 1 AND 999),
                ADD COLUMN rate_units integer CHECK (rate_units BETWEEN 1 AND 2997),
                ADD COLUMN rate_lines jsonb CHECK (jsonb_typeof(rate_lines) = 'array' AND rate_lines <> '[]'::jsonb),
                ADD COLUMN total_amount numeric(16,2) CHECK (total_amount >= 0),
                ADD COLUMN total_status varchar(16) NOT NULL DEFAULT 'rate_pending'
                    CHECK (total_status IN ('calculated', 'rule_pending', 'rate_pending')),
                ADD CONSTRAINT apollo_reservation_excursions_rate CHECK (CASE WHEN rate_status = 'authorized' THEN
                    num_nulls(rate_id, rate_revision, rate_charge_unit, rate_currency, rate_amount, rate_lines) = 0
                    AND total_status IN ('calculated', 'rule_pending')
                    AND (rate_charge_unit = 'person' OR num_nonnulls(rate_child_amount, rate_infant_amount) = 0)
                    AND (rate_charge_unit = 'group') = (rate_max_passengers IS NOT NULL)
                    AND num_nonnulls(rate_unit_name, rate_unit_capacity, rate_units) = CASE rate_charge_unit WHEN 'unit' THEN 3 ELSE 0 END
                    ELSE num_nonnulls(rate_id, rate_revision, rate_charge_unit, rate_currency, rate_amount, rate_child_amount,
                        rate_infant_amount, rate_max_passengers, rate_unit_name, rate_unit_capacity, rate_units, rate_lines) = 0
                    AND total_status = 'rate_pending' END),
                ADD CONSTRAINT apollo_reservation_excursions_total CHECK ((total_status = 'calculated') = (total_amount IS NOT NULL));
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservation_routes, apollo_reservation_excursions, apollo_reservation_changes IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservation_excursions WHERE rate_status = 'authorized')
                    OR EXISTS (SELECT 1 FROM apollo_reservation_routes
                        WHERE rate_child_amount IS NOT NULL
                            OR rate_infant_amount IS NOT NULL
                            OR total_amount = 0
                            OR total_amount > 9999999999999.99)
                    OR EXISTS (SELECT 1 FROM apollo_reservation_changes
                        WHERE after->'excursion'->>'rate_status' = 'authorized'
                            OR jsonb_path_exists(after, '$.routes[*] ? (@.rate.child_amount != null || @.rate.infant_amount != null)')) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with excursion rates, age amounts, free totals or oversized transfer totals';
                END IF;
            END $$;
            ALTER TABLE apollo_reservation_excursions
                DROP CONSTRAINT apollo_reservation_excursions_rate,
                DROP CONSTRAINT apollo_reservation_excursions_total,
                DROP COLUMN rate_status, DROP COLUMN rate_id, DROP COLUMN rate_revision, DROP COLUMN rate_charge_unit,
                DROP COLUMN rate_currency, DROP COLUMN rate_amount, DROP COLUMN rate_child_amount, DROP COLUMN rate_infant_amount,
                DROP COLUMN rate_max_passengers, DROP COLUMN rate_unit_name, DROP COLUMN rate_unit_capacity, DROP COLUMN rate_units,
                DROP COLUMN rate_lines, DROP COLUMN total_amount, DROP COLUMN total_status;
            ALTER TABLE apollo_reservation_routes
                DROP CONSTRAINT apollo_reservation_routes_age_amounts,
                DROP CONSTRAINT apollo_reservation_routes_total_amount_check,
                DROP COLUMN rate_child_amount, DROP COLUMN rate_infant_amount,
                ALTER COLUMN total_amount TYPE numeric(15,2),
                ADD CONSTRAINT apollo_reservation_routes_total_amount_check CHECK (total_amount IS NULL OR total_amount >= 0.01);
            SQL);
    }
};
