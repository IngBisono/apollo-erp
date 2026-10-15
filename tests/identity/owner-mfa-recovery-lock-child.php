<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\MfaRecoveryStore;
use Apollo\Identity\Application\OwnerMfaRecovery;
use Apollo\Identity\Application\OwnerMfaRecoveryAuthority;
use Apollo\Identity\Domain\MembershipConflict;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use Apollo\Identity\Infrastructure\CanonicalMfaRecoveryRevocation;
use Apollo\Identity\Infrastructure\PostgresOwnerMfaRecoveryStore;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Owner MFA concurrency fixture failed: '.$error::class.PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-identity-') &&
    DB::getDatabaseName() === 'apollo_identity_test', 'Disposable identity runner required');
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
check($input['operator'] === 'operator-owner-test' && in_array($input['mode'], ['replay', 'conflict'], true), 'Owned concurrency operator and mode');
DB::select("SELECT set_config('application_name', ?, false)", [$input['label']]);
$actor = new OwnerMfaRecoveryActor($input['operator'], $input['installation'], $input['principal'], $input['reference']);
// A deliberate test double. This process proves database locks, not host authority.
$authority = new class($actor) implements OwnerMfaRecoveryAuthority
{
    public function __construct(private OwnerMfaRecoveryActor $actor) {}

    public function current(): OwnerMfaRecoveryActor
    {
        return $this->actor;
    }
};
$store = new PostgresOwnerMfaRecoveryStore(DB::connection(), app(MembershipAdministrationStore::class), app(MfaRecoveryStore::class));
$case = new OwnerMfaRecovery($authority, $store, new CanonicalMfaRecoveryRevocation(DB::connection()));
$command = new MfaRecoveryAuthorization($input['operation'], $input['target'], $input['revision'],
    'Synthetic owner concurrency verification', 'SYNTHETIC-OWNER-LOCK');
try {
    $receipt = $case->authorize($command);
    check($input['mode'] === 'replay' && $receipt['replayed'] === true &&
        $receipt['authorization_token'] === null && $receipt['revision'] === $input['revision'] + 1,
        'Concurrent reconciliation returns committed metadata only');
    echo 'Owner MFA metadata replay after real lock wait';
} catch (MembershipConflict) {
    check($input['mode'] === 'conflict', 'Same intent must reconcile, not conflict');
    echo 'Owner MFA stale intent denied after real lock wait';
}
