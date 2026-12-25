<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // scheduled_at of a departure is the pickup, so the flight cannot leave before it.
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_reservation_routes
                ADD COLUMN flight_departure_at timestamptz,
                ADD CONSTRAINT apollo_reservation_routes_flight_departure CHECK (
                    flight_departure_at IS NULL OR (kind = 'departure' AND flight_departure_at >= scheduled_at));
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservation_routes, apollo_reservation_changes IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservation_routes WHERE flight_departure_at IS NOT NULL)
                    OR EXISTS (SELECT 1 FROM apollo_reservation_changes
                        WHERE jsonb_path_exists(after, '$.routes[*] ? (@.flight_departure_at != null)')) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with flight departure times';
                END IF;
            END $$;
            ALTER TABLE apollo_reservation_routes
                DROP CONSTRAINT apollo_reservation_routes_flight_departure,
                DROP COLUMN flight_departure_at;
            SQL);
    }
};
