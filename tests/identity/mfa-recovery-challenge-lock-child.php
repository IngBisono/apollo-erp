<?php

declare(strict_types=1);

use Apollo\Identity\Application\MfaRecoveryChallengeStart;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require __DIR__.'/support.php';
$app = require $root.'/apps/apollo/bootstrap.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(function (Throwable $error): void {
    fwrite(STDERR, 'MFA challenge concurrency fixture failed: '.$error::class.PHP_EOL);
    exit(1);
});
check(str_starts_with((string) getenv('APOLLO_TEST_CONTAINER'), 'apollo-identity-') &&
    DB::getDatabaseName() === 'apollo_identity_test', 'Disposable runner required');
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
DB::select("SELECT set_config('application_name', ?, false)", [$input['label']]);
try {
    app(MfaRecoveryChallengeStart::class)->start($input['target'], 'operator-a', $input['password'], $input['token'], $input['session_hash']);
} catch (AccessDenied) {
    echo 'MFA challenge replay denied after real lock wait';
    exit(0);
}
throw new RuntimeException('Concurrent challenge was created twice');
