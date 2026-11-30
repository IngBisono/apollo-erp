<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // Retained, cleared history must not grow the minute-by-minute scan.
        DB::statement('CREATE INDEX apollo_mfa_cleanup_active_expiry ON apollo_identity_mfa_recovery_challenges (operator_id, expires_at) WHERE encrypted_secret IS NOT NULL');
        DB::statement('CREATE INDEX apollo_mfa_cleanup_completed ON apollo_identity_mfa_recovery_challenges (operator_id) WHERE encrypted_secret IS NOT NULL AND completed_at IS NOT NULL');
    }

    public function down(): void
    {
        DB::statement('DROP INDEX apollo_mfa_cleanup_completed');
        DB::statement('DROP INDEX apollo_mfa_cleanup_active_expiry');
    }
};
