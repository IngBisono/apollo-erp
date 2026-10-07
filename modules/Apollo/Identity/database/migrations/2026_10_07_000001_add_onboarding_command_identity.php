<?php

declare(strict_types=1);

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('apollo_identity_membership_changes', function (Blueprint $table): void {
            $table->string('command_type', 32)->nullable();
            $table->string('command_fingerprint', 64)->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('apollo_identity_membership_changes', fn (Blueprint $table) => $table->dropColumn(['command_type', 'command_fingerprint']));
    }
};
