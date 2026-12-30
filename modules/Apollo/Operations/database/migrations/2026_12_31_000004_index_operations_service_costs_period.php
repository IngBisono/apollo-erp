<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared(<<<'SQL'
            CREATE INDEX apollo_operations_service_costs_period
                ON apollo_operations_service_costs (operator_id, service_date, service_id, revision DESC)
                INCLUDE (status, supplier_id)
                WHERE service_date IS NOT NULL;
            SQL);
    }

    public function down(): void
    {
        DB::unprepared('DROP INDEX apollo_operations_service_costs_period;');
    }
};
