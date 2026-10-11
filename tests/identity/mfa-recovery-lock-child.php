<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'MFA concurrency fixture failed: '.$error::class.PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-identity-') &&
    DB::getDatabaseName() === 'apollo_identity_test', 'Disposable runner required');
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
DB::select("SELECT set_config('application_name', ?, false)", [$input['label']]);
$store = app(MfaRecoveryStore::class);
try {
    $store->atomic('operator-a', [$input['target']], function () use ($store, $input): array {
        $grant = $store->grant($input['target'], 'operator-a', 1);
        $store->consumeGrant($grant->consume($input['token'], $input['target'], 'operator-a', 1, new DateTimeImmutable($input['now'])));

        return [];
    });
} catch (AccessDenied) {
    echo 'MFA replay denied after real lock wait';
    exit(0);
}
throw new RuntimeException('Concurrent grant was consumed twice');
