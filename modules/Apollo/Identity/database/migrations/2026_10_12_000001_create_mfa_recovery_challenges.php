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
        Schema::create('apollo_identity_mfa_recovery_challenges', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->foreignId('user_id');
            $table->unsignedInteger('revision');
            $table->string('operator_id', 64);
            $table->foreign(['user_id', 'revision'], 'apollo_mfa_challenge_grant_fk')
                ->references(['user_id', 'revision'])->on('apollo_identity_mfa_recovery_grants')->restrictOnDelete();
            $table->unique(['user_id', 'revision'], 'apollo_mfa_challenge_revision_unique');
            $table->string('session_hash', 64);
            $table->string('fingerprint', 64);
            $table->text('encrypted_secret')->nullable();
            $table->timestampTz('issued_at', 6);
            $table->timestampTz('expires_at', 6);
            $table->timestampTz('completed_at', 6)->nullable();
            $table->index(['operator_id', 'expires_at'], 'apollo_mfa_challenge_cleanup_index');
        });
        DB::statement("ALTER TABLE apollo_identity_mfa_recovery_challenges ADD CONSTRAINT apollo_mfa_challenge_valid CHECK (revision > 0 AND expires_at = issued_at + interval '300 seconds' AND (completed_at IS NULL OR (completed_at >= issued_at AND completed_at < expires_at)))");
    }

    public function down(): void
    {
        Schema::dropIfExists('apollo_identity_mfa_recovery_challenges');
    }
};
