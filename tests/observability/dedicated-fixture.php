<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Domain\Membership;
use Apollo\Identity\Domain\WorkProfile;
use Apollo\Platform\Observability\TraceContext;
use Apollo\Platform\Runtime\RuntimeBootstrap;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

function dedicatedEnsure(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException;
    }
}
$stage = 'bootstrap';
try {
    dedicatedEnsure(PHP_SAPI === 'cli' && count($argv) === 2 && getenv('APOLLO_RUNTIME_CONTEXT') !== false);
    $app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
    $app->make(Kernel::class)->bootstrap();
    dedicatedEnsure($app->bound(RuntimeBootstrap::class) && app()->environment(['preview', 'staging']) &&
        config('apollo.operator_id') === 'operator-lifecycle' && DB::getDatabaseName() === 'apollo_lifecycle' &&
        DB::connection()->getConfig('username') === 'lifecycle_runtime' &&
        str_contains(storage_path(), 'apollo-observation-dedicated-') && config('apollo.local_delivery') !== null);
    $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
    $stage = $argv[1];
    if ($stage === 'seed') {
        dedicatedEnsure(DB::table('jobs')->count() === 0 && DB::table('failed_jobs')->count() === 0);
        $admin = User::where('email', 'lifecycle-admin@example.invalid')->firstOrFail();
        Auth::login($admin);
        dedicatedEnsure(is_string($input['password'] ?? null) && strlen($input['password']) === 64);
        $user = User::create(['name' => 'Owned synthetic observation user',
            'email'                  => 'observation-private@example.invalid', 'password' => Hash::make($input['password'])]);
        $membership = new Membership((string) Str::uuid(), (int) $user->id, config('apollo.operator_id'),
            WorkProfile::Reservations, 1, true, new DateTimeImmutable('-1 minute'));
        app(MembershipAdministrationStore::class)->atomic(config('apollo.operator_id'), [$user->id],
            fn (): array => [app(MembershipAdministrationStore::class)->save($membership)]);
        echo "Dedicated observation fixture ready\n";
    } elseif ($stage === 'failed' || $stage === 'retry') {
        dedicatedEnsure(is_string($input['trace_id'] ?? null));
        $rows = DB::table('failed_jobs')->get();
        dedicatedEnsure(count($rows) === 1);
        $row = $rows[0];
        $payload = json_decode($row->payload, true, flags: JSON_THROW_ON_ERROR);
        $trace = app(TraceContext::class);
        dedicatedEnsure($trace->receive($payload['apollo_trace'] ?? null, (string) config('app.key')) &&
            $trace->fields() === ['trace_id' => $input['trace_id'], 'entry_point' => 'api']);
        $diagnostic = json_decode($row->exception, true, flags: JSON_THROW_ON_ERROR);
        dedicatedEnsure($diagnostic['trace_id'] === $input['trace_id'] && $diagnostic['failure_category'] === 'transport' &&
            ! str_contains($row->payload.$row->exception, 'observation-private@example.invalid') &&
            ! str_contains($row->payload, 'recuperar-acceso#'));
        // Decrypt only this owned fixture's canonical notification. Never print its serialized data/token.
        $command = Crypt::decrypt($payload['data']['command']);
        dedicatedEnsure(is_string($command) && str_contains($command, 'Apollo\\Identity\\Infrastructure\\PasswordRecoveryMail'));
        if ($stage === 'retry') {
            dedicatedEnsure(Artisan::call('queue:retry', ['id' => [$row->uuid], '--no-interaction' => true]) === 0);
            echo "Owned canonical delivery requeued\n";
        } else {
            dedicatedEnsure(DB::table('jobs')->count() === 0);
            echo "Dedicated encrypted failure traced safely\n";
        }
    } else {
        throw new RuntimeException;
    }
} catch (Throwable) {
    fwrite(STDERR, 'Dedicated observation fixture failed at '.$stage.".\n");
    exit(1);
}
