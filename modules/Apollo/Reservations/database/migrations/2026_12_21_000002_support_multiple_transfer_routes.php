<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_reservation_routes DROP CONSTRAINT apollo_reservation_routes_classification_check;
            ALTER TABLE apollo_reservation_routes RENAME COLUMN classification TO kind;
            UPDATE apollo_reservation_routes SET kind = 'local' WHERE kind = 'interhotel';
            ALTER TABLE apollo_reservation_routes
                ALTER COLUMN position DROP NOT NULL,
                ADD CHECK (kind IN ('arrival', 'departure', 'interport', 'local')),
                ADD COLUMN lead_name varchar(160),
                ADD COLUMN adults integer,
                ADD COLUMN children integer,
                ADD COLUMN infants integer,
                ADD CONSTRAINT apollo_route_passengers_check CHECK (
                    (adults IS NULL AND children IS NULL AND infants IS NULL)
                    OR (adults IS NOT NULL AND children IS NOT NULL AND infants IS NOT NULL
                        AND adults BETWEEN 0 AND 999 AND children BETWEEN 0 AND 999 AND infants BETWEEN 0 AND 999
                        AND adults + children + infants > 0)
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            DO $$ BEGIN
                IF EXISTS (
                    SELECT 1 FROM apollo_reservation_routes
                    WHERE position IS NULL OR position > 1 OR lead_name IS NOT NULL OR adults IS NOT NULL
                ) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with retired routes, multiple routes or overrides';
                END IF;
            END $$;
            ALTER TABLE apollo_reservation_routes
                DROP CONSTRAINT apollo_route_passengers_check,
                DROP CONSTRAINT apollo_reservation_routes_kind_check,
                ALTER COLUMN position SET NOT NULL,
                DROP COLUMN lead_name,
                DROP COLUMN adults,
                DROP COLUMN children,
                DROP COLUMN infants;
            UPDATE apollo_reservation_routes SET kind = 'interhotel' WHERE kind = 'local';
            ALTER TABLE apollo_reservation_routes RENAME COLUMN kind TO classification;
            ALTER TABLE apollo_reservation_routes
                ADD CHECK (classification IN ('arrival', 'departure', 'interhotel', 'interport'));
            SQL);
    }
};
