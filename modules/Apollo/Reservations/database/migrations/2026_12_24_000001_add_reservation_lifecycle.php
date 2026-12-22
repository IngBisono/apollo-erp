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
                ADD COLUMN status varchar(16) NOT NULL DEFAULT 'active'
                    CONSTRAINT apollo_reservations_status_check CHECK (status IN ('active', 'suspended', 'cancelled')),
                ADD COLUMN status_reason varchar(500),
                ADD CONSTRAINT apollo_reservations_status_reason_check CHECK (
                    (status_reason IS NULL OR (apollo_reservations_normalize(status_reason) <> ''
                        AND status_reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'))
                    AND CASE status
                        WHEN 'active' THEN status_reason IS NULL
                        WHEN 'cancelled' THEN status_reason IS NOT NULL
                        ELSE true
                    END
                );

            CREATE FUNCTION apollo_reservations_keep_cancelled() RETURNS trigger
                LANGUAGE plpgsql SET search_path = pg_catalog AS $$
            BEGIN
                RAISE EXCEPTION 'Cancelled reservations cannot change' USING ERRCODE = '23514';
            END;
            $$;
            CREATE TRIGGER apollo_reservations_cancelled_final BEFORE UPDATE
                ON apollo_reservations FOR EACH ROW WHEN (OLD.status = 'cancelled')
                EXECUTE FUNCTION apollo_reservations_keep_cancelled();
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservations IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservations WHERE status <> 'active')
                    OR EXISTS (SELECT 1 FROM apollo_reservation_changes WHERE after->>'status' IN ('suspended', 'cancelled')) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with suspension or cancellation history';
                END IF;
            END $$;
            DROP TRIGGER apollo_reservations_cancelled_final ON apollo_reservations;
            DROP FUNCTION apollo_reservations_keep_cancelled();
            ALTER TABLE apollo_reservations DROP COLUMN status_reason, DROP COLUMN status;
            SQL);
    }
};
