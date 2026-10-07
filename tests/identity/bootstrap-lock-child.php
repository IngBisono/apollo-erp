<?php

declare(strict_types=1);

use Apollo\Identity\Application\UserOnboarding;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\UserInvitation;
use Apollo\Identity\Domain\WorkProfile;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'Bootstrap contender failed: '.$error::class.PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-identity-') && DB::getDatabaseName() === 'apollo_identity_test', 'Disposable contender required');
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
DB::select("SELECT set_config('application_name', ?, false)", [$input['label']]);
config(['apollo.operator_id' => 'operator-b', 'apollo.bootstrap_enabled' => true]);
try {
    app(UserOnboarding::class)->bootstrap('operator-b', new UserInvitation((string) Str::uuid(), 'Concurrent synthetic bootstrap',
        Str::uuid().'@example.invalid', WorkProfile::Administrator, 'Must not replace first administrator'));
} catch (AccessDenied) {
    echo 'Concurrent bootstrap refused';
    exit(0);
}
throw new RuntimeException('Concurrent bootstrap accepted');
