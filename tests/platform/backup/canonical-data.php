<?php

declare(strict_types=1);

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Webkul\Security\Models\User;

try {
    if (PHP_SAPI !== 'cli' || ! in_array($argv[1] ?? '', ['seed', 'verify'], true)) {
        throw new RuntimeException;
    }
    $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, flags: JSON_THROW_ON_ERROR);
    if ($descriptor['operator_id'] !== 'operator-lifecycle' || $descriptor['environment'] !== 'preview' || $descriptor['database_name'] !== 'apollo_lifecycle') {
        throw new RuntimeException;
    }
    $app = require dirname(__DIR__, 3).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    $user = User::where('email', 'lifecycle-admin@example.invalid')->firstOrFail();
    $secret = 'JBSWY3DPEHPK3PXP';
    if ($argv[1] === 'seed') {
        DB::transaction(function () use ($user, $secret): void {
            $user->forceFill(['app_authentication_secret' => $secret])->save();
            DB::table('jobs')->insert(['queue' => 'synthetic-backup-quarantine',
                'payload'                      => Crypt::encryptString('synthetic-queued-payload'), 'attempts' => 0,
                'reserved_at'                  => null, 'available_at' => 2000000000, 'created_at' => 1800000000]);
            DB::table('sessions')->insert(['id' => 'synthetic-backup-session', 'user_id' => $user->id,
                'ip_address'                    => '127.0.0.1', 'user_agent' => 'Synthetic backup fixture',
                'payload'                       => base64_encode('synthetic-session-payload'), 'last_activity' => 1800000000]);
        });
    }
    $user->refresh();
    if ($user->app_authentication_secret !== $secret || ! $user->partner()->exists() ||
        Crypt::decryptString(DB::table('jobs')->where('queue', 'synthetic-backup-quarantine')->soleValue('payload')) !== 'synthetic-queued-payload' ||
        DB::table('sessions')->where('id', 'synthetic-backup-session')->count() !== 1 ||
        DB::table('users')->where('email', 'lifecycle-invitee@example.invalid')->count() !== 1) {
        throw new RuntimeException;
    }
    echo "Apollo canonical backup data verified\n";
} catch (Throwable) {
    fwrite(STDERR, "Apollo canonical backup data unavailable.\n");
    exit(1);
}
