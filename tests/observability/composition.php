<?php

declare(strict_types=1);

use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\SafeExceptionHandler;
use Apollo\Platform\Observability\SafeFailedJobProvider;
use Apollo\Platform\Observability\SafeWorkCommand;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Console\OutputStyle;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Database\QueryException;
use Illuminate\Foundation\Exceptions\Handler;
use Illuminate\Queue\Console\WorkCommand;
use Illuminate\Queue\Events\WorkerQueuePaused;
use Illuminate\Queue\Events\WorkerQueueResumed;
use Illuminate\Support\Facades\DB;
use Monolog\Handler\StreamHandler;
use Monolog\Logger;
use Psr\Log\LoggerInterface;
use Symfony\Component\Console\Input\ArrayInput;
use Symfony\Component\Console\Output\BufferedOutput;

function verify(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

$app = require dirname(__DIR__, 2).'/apps/apollo/bootstrap.php';
$kernel = $app->make(Kernel::class);
$kernel->bootstrap();
$handler = $app->make(ExceptionHandler::class);
verify($handler instanceof SafeExceptionHandler, 'Actual exception binding is safe');
verify($app->make('queue.failer') instanceof SafeFailedJobProvider, 'Actual failed-job binding is safe');
$worker = $kernel->all()['queue:work'];
verify($worker instanceof SafeWorkCommand, 'Actual Artisan worker command is safe');
verify($app->make(WorkCommand::class) instanceof SafeWorkCommand, 'Deferred work command binding is safe');

$sentinel = 'synthetic-private@example.invalid /reset#token=synthetic-private-value';
$queueOutput = new BufferedOutput;
$worker->setOutput(new OutputStyle(new ArrayInput([]), $queueOutput));
// Register Laravel's listeners without starting a queue daemon in this fixture.
(new ReflectionMethod($worker, 'listenForEvents'))->invoke($worker);
$app['events']->dispatch(new WorkerQueuePaused($sentinel, $sentinel));
$app['events']->dispatch(new WorkerQueueResumed($sentinel, 'paused'));
verify(preg_split('/\R/', trim($queueOutput->fetch())) === ['Apollo queue paused.', 'Apollo queue resumed.'],
    'Queue status uses the event status and omits connection and queue data');

$error = new QueryException('pgsql', 'SELECT '.$sentinel, [], new PDOException($sentinel));
$unsafe = fopen('php://memory', 'w+');
$logger = new Logger('positive-control', [new StreamHandler($unsafe)]);
$app->instance(LoggerInterface::class, $logger);
(new Handler($app))->report($error);
rewind($unsafe);
verify(str_contains(stream_get_contents($unsafe), $sentinel), 'Default framework positive control exposes exception text');

$safe = fopen('php://memory', 'w+');
$app->instance(DiagnosticWriter::class, new DiagnosticWriter($safe));
$handler->report($error);
$handler->report($error);
$handler->report(new AuthenticationException($sentinel));
$callbackInvoked = false;
$handler->reportable(function (Throwable $error) use (&$callbackInvoked): void {
    $callbackInvoked = true;
});
$handler->report(new RuntimeException($sentinel));
$handler->report(new class($sentinel) extends RuntimeException
{
    public function report(): void
    {
        throw new RuntimeException('Unsafe exception-owned reporter executed');
    }
});
rewind($safe);
$output = stream_get_contents($safe);
verify(! str_contains($output, $sentinel) && ! $callbackInvoked, 'Safe reporting bypasses raw callbacks');
$records = array_map(fn ($line) => json_decode($line, true, flags: JSON_THROW_ON_ERROR), explode("\n", trim($output)));
verify(count($records) === 3 && $records[0]['failure_category'] === 'database', 'Ignores and duplicate behavior are preserved');
$console = new BufferedOutput;
$handler->renderForConsole($console, $error);
verify(! str_contains($console->fetch(), $sentinel), 'Console renderer is safe');

DB::statement('CREATE TABLE failed_jobs (id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT UNIQUE, connection TEXT, queue TEXT, payload TEXT, exception TEXT, failed_at TEXT)');
$provider = $app->make('queue.failer');
$uuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
$payload = json_encode(['uuid' => $uuid, 'data' => ['command' => 'opaque-encrypted-payload']], JSON_THROW_ON_ERROR);
verify($provider->log('database', 'default', $payload, $error) === $uuid, 'Failure is retained');
$row = $provider->find($uuid);
verify($row !== null && $row->payload === $payload && ! str_contains($row->exception, $sentinel), 'Retry payload retained and exception sanitized');
verify($provider->ids() === [$uuid] && count($provider->all()) === 1, 'Inherited failure queries work');
verify($provider->forget($uuid) && $provider->find($uuid) === null, 'Inherited controlled deletion works');
$provider->log('database', 'default', $payload, $error);
DB::table('failed_jobs')->update(['failed_at' => '2000-01-01 00:00:00']);
verify($provider->prune(new DateTimeImmutable('2020-01-01')) === 1, 'Inherited pruning works');
fclose($safe);
fclose($unsafe);
echo 'Apollo safe producer composition verified'.PHP_EOL;
