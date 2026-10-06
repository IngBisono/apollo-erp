<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('apollo_identity_security_events', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->string('operator_id', 64);
            $table->string('event', 32);
            $table->timestampTz('occurred_at');
            $table->index(['operator_id', 'user_id', 'occurred_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('apollo_identity_security_events');
    }
};
