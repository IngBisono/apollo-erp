<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_reservations
                DROP CONSTRAINT apollo_reservations_type_check,
                ADD CONSTRAINT apollo_reservations_type_check CHECK (type IN ('transfer', 'excursion')),
                ADD CONSTRAINT apollo_reservations_excursion_contact CHECK (type <> 'excursion' OR email IS NOT NULL OR phone IS NOT NULL),
                ADD UNIQUE (operator_id, id, type);

            ALTER TABLE apollo_reservation_routes
                ADD COLUMN reservation_type varchar(16) GENERATED ALWAYS AS ('transfer'::varchar) STORED,
                ADD CONSTRAINT apollo_reservation_route_transfer_fk
                    FOREIGN KEY (operator_id, reservation_id, reservation_type) REFERENCES apollo_reservations (operator_id, id, type);

            CREATE TABLE apollo_reservation_excursions (
                operator_id varchar(64) NOT NULL,
                reservation_id uuid NOT NULL,
                reservation_type varchar(16) GENERATED ALWAYS AS ('excursion'::varchar) STORED,
                excursion_id uuid NOT NULL,
                excursion_name varchar(160) NOT NULL CHECK (apollo_reservations_normalize(excursion_name) <> ''),
                service_date date NOT NULL CHECK (service_date BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'),
                shift_id uuid NOT NULL,
                shift_name varchar(160) NOT NULL CHECK (apollo_reservations_normalize(shift_name) <> ''),
                shift_time time(0) NOT NULL CHECK (shift_time < TIME '24:00' AND EXTRACT(SECOND FROM shift_time) = 0),
                lodging_id uuid,
                supplier_id uuid,
                details varchar(2000) CHECK (details !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'),
                pickup_time time(0) CHECK (pickup_time < TIME '24:00' AND EXTRACT(SECOND FROM pickup_time) = 0),
                pickup_location varchar(200) CHECK (apollo_reservations_normalize(pickup_location) <> ''),
                pickup_instructions varchar(2000),
                pickup_configuration_id uuid,
                pickup_configuration_revision integer CHECK (pickup_configuration_revision > 0),
                pickup_configured_time time(0) CHECK (pickup_configured_time < TIME '24:00' AND EXTRACT(SECOND FROM pickup_configured_time) = 0),
                pickup_configured_location varchar(200) CHECK (apollo_reservations_normalize(pickup_configured_location) <> ''),
                pickup_time_overridden boolean NOT NULL,
                pickup_location_overridden boolean NOT NULL,
                PRIMARY KEY (operator_id, reservation_id),
                FOREIGN KEY (operator_id, reservation_id, reservation_type) REFERENCES apollo_reservations (operator_id, id, type),
                CHECK (CASE WHEN pickup_configuration_id IS NULL THEN
                    pickup_configuration_revision IS NULL AND pickup_configured_time IS NULL
                    AND pickup_configured_location IS NULL AND pickup_instructions IS NULL
                    ELSE lodging_id IS NOT NULL AND pickup_configuration_revision IS NOT NULL
                    AND pickup_configured_time IS NOT NULL AND pickup_configured_location IS NOT NULL END),
                CHECK (CASE WHEN pickup_time_overridden THEN pickup_time IS NOT NULL
                    ELSE pickup_time IS NOT DISTINCT FROM pickup_configured_time END),
                CHECK (CASE WHEN pickup_location_overridden THEN pickup_location IS NOT NULL
                    ELSE pickup_location IS NOT DISTINCT FROM pickup_configured_location END)
            );
            CREATE INDEX apollo_reservation_excursions_by_date
                ON apollo_reservation_excursions (operator_id, service_date, shift_time, reservation_id);
            CREATE TRIGGER apollo_reservation_excursions_retain BEFORE DELETE OR TRUNCATE
                ON apollo_reservation_excursions FOR EACH STATEMENT EXECUTE FUNCTION apollo_reservations_retain_history();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservations IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservations WHERE type = 'excursion') THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with excursion reservations';
                END IF;
            END $$;
            ALTER TABLE apollo_reservations DROP CONSTRAINT apollo_reservations_type_check,
                ADD CONSTRAINT apollo_reservations_type_check CHECK (type = 'transfer');
            DROP TABLE apollo_reservation_excursions;
            ALTER TABLE apollo_reservation_routes DROP COLUMN reservation_type;
            ALTER TABLE apollo_reservations
                DROP CONSTRAINT apollo_reservations_excursion_contact,
                DROP CONSTRAINT apollo_reservations_operator_id_id_type_key;
            SQL);
    }
};
