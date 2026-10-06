<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministration;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\MembershipChange;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Administration lock fixture failed: '.$error::class.PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-identity-') &&
    DB::getDatabaseName() === 'apollo_identity_test', 'Disposable runner required');
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
DB::select("SELECT set_config('application_name', ?, false)", [$input['label']]);
$desired = new Membership($input['operation_id'], $input['target'], 'operator-a', WorkProfile::Operations,
    1, true, new DateTimeImmutable('-1 minute'));
try {
    app(MembershipAdministration::class)->apply($input['actor'], 'operator-a', $input['membership'],
        new MembershipChange($input['operation_id'], $desired, 0, 'Authority revoked during lock wait'));
} catch (AccessDenied) {
    echo 'Revoked administrator rejected after real lock wait';
    exit(0);
}
throw new RuntimeException('Stale authority was accepted');
