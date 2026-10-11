<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('apollo_identity_mfa_recovery_states', function (Blueprint $table): void {
            // Factors and the fencing epoch belong to the canonical account.
            $table->foreignId('user_id')->primary()->constrained('users')->restrictOnDelete();
            $table->unsignedInteger('revision');
            $table->boolean('pending');
        });
        Schema::create('apollo_identity_mfa_recovery_grants', function (Blueprint $table): void {
            $table->foreignId('user_id')->constrained('users')->restrictOnDelete();
            $table->unsignedInteger('revision');
            $table->string('operator_id', 64);
            $table->uuid('operation_id')->unique();
            $table->foreignId('actor_user_id')->constrained('users')->restrictOnDelete();
            $table->uuid('actor_membership_id');
            $table->foreign('actor_membership_id')->references('id')->on('apollo_identity_memberships')->restrictOnDelete();
            $table->string('fingerprint', 64);
            $table->text('reason');
            $table->string('evidence_reference', 200);
            $table->string('token_hash', 64)->unique();
            $table->timestampTz('issued_at', 6);
            $table->timestampTz('expires_at', 6);
            $table->timestampTz('consumed_at', 6)->nullable();
            $table->primary(['user_id', 'revision']);
            $table->index(['operator_id', 'user_id']);
        });
        // Epoch zero is the absence of a row, never a persisted pre-recovery state.
        DB::statement('ALTER TABLE apollo_identity_mfa_recovery_states ADD CONSTRAINT apollo_mfa_state_valid CHECK (revision > 0)');
        DB::statement("ALTER TABLE apollo_identity_mfa_recovery_grants ADD CONSTRAINT apollo_mfa_grant_valid CHECK (revision > 0 AND expires_at = issued_at + interval '600 seconds' AND (consumed_at IS NULL OR (consumed_at >= issued_at AND consumed_at < expires_at)))");
    }

    public function down(): void
    {
        Schema::dropIfExists('apollo_identity_mfa_recovery_grants');
        Schema::dropIfExists('apollo_identity_mfa_recovery_states');
    }
};
