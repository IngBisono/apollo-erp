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
        Schema::table('apollo_identity_mfa_recovery_challenges', function (Blueprint $table): void {
            $table->unsignedTinyInteger('attempts')->default(0);
        });
        DB::statement('ALTER TABLE apollo_identity_mfa_recovery_challenges ADD CONSTRAINT apollo_mfa_attempt_budget CHECK (attempts >= 0 AND attempts <= 5)');
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE apollo_identity_mfa_recovery_challenges DROP CONSTRAINT apollo_mfa_attempt_budget');
        Schema::table('apollo_identity_mfa_recovery_challenges', function (Blueprint $table): void {
            $table->dropColumn('attempts');
        });
    }
};
