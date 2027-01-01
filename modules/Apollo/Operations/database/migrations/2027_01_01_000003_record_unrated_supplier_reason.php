<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_operations_service_costs
                ADD COLUMN unrated_reason varchar(500)
                    CONSTRAINT apollo_operations_unrated_reason_check CHECK (unrated_reason IS NULL OR (
                        status = 'none' AND supplier_id IS NOT NULL AND apollo_operations_normalize(unrated_reason) <> ''
                        AND unrated_reason !~ '[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]'));
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_operations_service_costs IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_operations_service_costs WHERE unrated_reason IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cannot remove recorded reasons for unrated supplier assignments';
                END IF;
            END $$;
            ALTER TABLE apollo_operations_service_costs DROP COLUMN unrated_reason;
            SQL);
    }
};
