<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Null means the rate does not declare the amount. Zero means free.
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_rates_transfers
                ADD COLUMN child_amount numeric(12,2) CHECK (child_amount BETWEEN 0 AND 9999999999.99),
                ADD COLUMN infant_amount numeric(12,2) CHECK (infant_amount BETWEEN 0 AND 9999999999.99),
                ADD CONSTRAINT apollo_rates_transfers_age_amounts CHECK (
                    charge_unit = 'person' OR (child_amount IS NULL AND infant_amount IS NULL));
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            LOCK TABLE apollo_rates_transfers IN ACCESS EXCLUSIVE MODE;
            DO $$ BEGIN
                IF EXISTS (SELECT 1 FROM apollo_rates_transfer_changes
                    WHERE after->>'child_amount' IS NOT NULL OR after->>'infant_amount' IS NOT NULL) THEN
                    RAISE EXCEPTION 'Cannot roll back age amounts: transfer rates have declared child or infant amounts';
                END IF;
            END $$;
            ALTER TABLE apollo_rates_transfers
                DROP CONSTRAINT apollo_rates_transfers_age_amounts,
                DROP COLUMN child_amount,
                DROP COLUMN infant_amount;
            SQL);
    }
};
