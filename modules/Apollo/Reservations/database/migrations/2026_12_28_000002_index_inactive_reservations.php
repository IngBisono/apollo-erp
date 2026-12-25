<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

// Every month and day of the calendar looks for the suspended and cancelled reservations, a small share of a
// history that only grows. Without this index each of those lookups reads the whole table.
return new class extends Migration
{
    public function up(): void
    {
        DB::unprepared("CREATE INDEX apollo_reservations_inactive ON apollo_reservations (operator_id, type) WHERE status <> 'active'");
    }

    public function down(): void
    {
        // Dropping the status column in an earlier rollback already takes the index with it.
        DB::unprepared('DROP INDEX IF EXISTS apollo_reservations_inactive');
    }
};
