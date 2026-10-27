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
        Schema::table('apollo_identity_memberships', function (Blueprint $table): void {
            $table->string('support_ticket', 120)->nullable();
        });
        DB::statement(<<<'SQL'
            ALTER TABLE apollo_identity_memberships ADD CONSTRAINT apollo_support_ticket_bound
            CHECK (CASE WHEN profile = 'technical-support'
                THEN ends_at IS NOT NULL AND support_ticket IS NOT NULL
                    AND support_ticket ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$'
                    AND additional_package IS NULL
                ELSE support_ticket IS NULL END)
            SQL);
    }

    public function down(): void
    {
        DB::statement('ALTER TABLE apollo_identity_memberships DROP CONSTRAINT apollo_support_ticket_bound');
        Schema::table('apollo_identity_memberships', function (Blueprint $table): void {
            $table->dropColumn('support_ticket');
        });
    }
};
