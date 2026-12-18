<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_rates_transfers
                ADD COLUMN applies_both_directions boolean NOT NULL DEFAULT false;
            SQL);
    }

    public function down(): void
    {
        DB::unprepared(<<<'SQL'
            ALTER TABLE apollo_rates_transfers
                DROP COLUMN applies_both_directions;
            SQL);
    }
};
