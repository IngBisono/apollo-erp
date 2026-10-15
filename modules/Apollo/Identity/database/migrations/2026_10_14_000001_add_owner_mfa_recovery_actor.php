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
        DB::transaction(function (): void {
            Schema::table('apollo_identity_mfa_recovery_grants', function (Blueprint $table): void {
                $table->string('actor_kind', 32)->default('http_administrator');
                $table->string('owner_principal_id', 200)->nullable();
                $table->string('owner_reference', 200)->nullable();
                $table->uuid('owner_installation_id')->nullable();
            });
            DB::statement('ALTER TABLE apollo_identity_mfa_recovery_grants ALTER COLUMN actor_user_id DROP NOT NULL, ALTER COLUMN actor_membership_id DROP NOT NULL');
            // Explicit null tests prevent SQL UNKNOWN from admitting an incomplete actor.
            DB::statement(<<<'SQL'
                ALTER TABLE apollo_identity_mfa_recovery_grants ADD CONSTRAINT apollo_mfa_recovery_actor_valid CHECK (
                    (actor_kind = 'http_administrator' AND actor_user_id IS NOT NULL AND actor_membership_id IS NOT NULL
                        AND owner_principal_id IS NULL AND owner_reference IS NULL AND owner_installation_id IS NULL)
                    OR
                    (actor_kind = 'local_owner' AND actor_user_id IS NULL AND actor_membership_id IS NULL
                        AND owner_principal_id IS NOT NULL AND owner_reference IS NOT NULL AND owner_installation_id IS NOT NULL
                        AND owner_principal_id ~ '^(unix:(0|[1-9][0-9]{0,9})|windows:S-1-(0|[1-9][0-9]{0,14})(-(0|[1-9][0-9]{0,9})){1,15})$'
                        AND octet_length(owner_reference) BETWEEN 1 AND 200
                        AND owner_reference = btrim(owner_reference) AND owner_reference !~ '[[:cntrl:]]')
                )
                SQL);
        });
    }

    public function down(): void
    {
        DB::transaction(function (): void {
            // Serialize the refusal with inserts; checking before the lock could erase a late rescue.
            DB::statement('LOCK TABLE apollo_identity_mfa_recovery_grants IN ACCESS EXCLUSIVE MODE');
            if (DB::table('apollo_identity_mfa_recovery_grants')->where('actor_kind', 'local_owner')->exists()) {
                throw new RuntimeException('Owner recovery history prevents actor migration rollback.');
            }
            DB::statement('ALTER TABLE apollo_identity_mfa_recovery_grants DROP CONSTRAINT apollo_mfa_recovery_actor_valid, ALTER COLUMN actor_user_id SET NOT NULL, ALTER COLUMN actor_membership_id SET NOT NULL');
            Schema::table('apollo_identity_mfa_recovery_grants', fn (Blueprint $table) => $table->dropColumn(['actor_kind', 'owner_principal_id', 'owner_reference', 'owner_installation_id']));
        });
    }
};
