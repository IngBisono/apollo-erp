<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('apollo_identity_memberships', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->string('operator_id', 64);
            $table->string('branch_id', 64)->nullable();
            $table->string('profile', 32);
            $table->unsignedSmallInteger('package_version');
            $table->boolean('active')->default(false);
            $table->timestampTz('starts_at');
            $table->timestampTz('ends_at')->nullable();
            $table->timestampsTz();
            $table->index(['user_id', 'operator_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('apollo_identity_memberships');
    }
};
