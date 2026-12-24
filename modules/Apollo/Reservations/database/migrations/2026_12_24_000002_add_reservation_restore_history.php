<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_reservation_changes
                ADD COLUMN restored_from_revision integer,
                ADD COLUMN reason varchar(500),
                ADD CONSTRAINT apollo_reservation_changes_restore_check CHECK (
                    (restored_from_revision IS NULL AND reason IS NULL)
                    OR (
                        restored_from_revision IS NOT NULL
                        AND restored_from_revision >= 1
                        AND restored_from_revision < revision
                        AND before IS NOT NULL
                        AND (reason IS NULL OR (apollo_reservations_normalize(reason) <> ''
                            AND reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'))
                    )
                );
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_reservation_changes IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_reservation_changes WHERE restored_from_revision IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cannot downgrade reservations with version restoration history';
                END IF;
            END $$;
            ALTER TABLE apollo_reservation_changes
                DROP CONSTRAINT apollo_reservation_changes_restore_check,
                DROP COLUMN reason,
                DROP COLUMN restored_from_revision;
            SQL);
    }
};
