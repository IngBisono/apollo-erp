<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('apollo_identity_memberships', function (Blueprint $table): void {
            $table->string('additional_package', 64)->nullable();
            $table->unsignedInteger('revision')->default(1);
        });
        Schema::create('apollo_identity_membership_changes', function (Blueprint $table): void {
            $table->uuid('operation_id')->primary();
            $table->string('operator_id', 64);
            $table->foreignId('actor_user_id')->constrained('users')->restrictOnDelete();
            $table->uuid('actor_membership_id');
            $table->uuid('membership_id');
            $table->string('fingerprint', 64);
            $table->text('reason');
            $table->jsonb('before')->nullable();
            $table->jsonb('after');
            $table->timestampTz('occurred_at');
            $table->foreign('membership_id')->references('id')->on('apollo_identity_memberships')->restrictOnDelete();
            $table->index(['operator_id', 'membership_id', 'occurred_at']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('apollo_identity_membership_changes');
        Schema::table('apollo_identity_memberships', fn (Blueprint $table) => $table->dropColumn(['additional_package', 'revision']));
    }
};
