<?php

declare(strict_types=1);

use Filament\PanelRegistry;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Webkul\Partner\Models\Partner;
use Webkul\Security\Models\User;

$stage = 'bootstrap';
try {
    if (PHP_SAPI !== 'cli' || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $root = dirname(__DIR__, 3);
    $app = require $root.'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    $stage = 'headless-auth';
    $panel = $app->make('filament')->getCurrentPanel();
    foreach (['headless-registry' => $app->make(PanelRegistry::class)->all() === [],
        'headless-id'             => $panel?->getId() === 'apollo-runtime',
        'headless-guard'          => $panel?->getAuthGuard() === 'web',
        'headless-plugins'        => $panel?->getPlugins() === [],
        'headless-resources'      => $panel?->getResources() === []] as $stage => $valid) {
        if (! $valid) {
            throw new RuntimeException;
        }
    }
    $stage = 'canonical-admin';
    DB::transaction(function () use (&$stage): void {
        $admin = User::create(['name' => 'Synthetic lifecycle administrator',
            'email'                   => 'lifecycle-admin@example.invalid', 'password' => 'synthetic-not-loginable']);
        if (! $admin->partner_id || ! Partner::withoutGlobalScopes()->whereKey($admin->partner_id)->exists()) {
            throw new RuntimeException;
        }
        Auth::login($admin);
        $stage = 'canonical-user';
        $user = User::create(['name' => 'Synthetic lifecycle invitee',
            'email'                  => 'lifecycle-invitee@example.invalid', 'password' => 'synthetic-not-loginable']);
        if ($user->creator_id !== $admin->id || ! $user->partner_id || $user->partner_id === $admin->partner_id ||
            ! $user->partner()->exists() || DB::table('chatter_followers')->count() < 1) {
            throw new RuntimeException;
        }
    });
    echo "Canonical lifecycle users and partners verified\n";
} catch (Throwable) {
    fwrite(STDERR, 'Canonical lifecycle verification failed at '.$stage.".\n");
    exit(1);
}
