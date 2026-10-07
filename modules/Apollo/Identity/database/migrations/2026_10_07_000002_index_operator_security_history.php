<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('apollo_identity_security_events', function (Blueprint $table): void {
            $table->index(['operator_id', 'occurred_at', 'id'], 'apollo_security_operator_history');
        });
    }

    public function down(): void
    {
        Schema::table('apollo_identity_security_events', function (Blueprint $table): void {
            $table->dropIndex('apollo_security_operator_history');
        });
    }
};
