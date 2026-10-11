<?php

declare(strict_types=1);

use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\SafeDiagnostics;
use Illuminate\Database\QueryException;
use Symfony\Component\Mailer\Exception\TransportException;

$root = dirname(__DIR__, 2);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');

function check(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

// Positive controls remain synthetic and never appear in assertion diagnostics.
$sentinels = ['secret@example.invalid', 'private-password-control', 'mfa-secret-control',
    'reset-token-control', 'https://private.invalid/reset?token=secret-control', 'C:\\private\\secret-path-control'];
$private = implode("\r\n", $sentinels);

final class HostileDiagnosticException extends Exception
{
    public function __toString(): string
    {
        throw new RuntimeException('Exception serialization must never run.');
    }

    public function report(): void
    {
        throw new RuntimeException('Exception-owned reporting must never run.');
    }

    public function context(): array
    {
        throw new RuntimeException('Exception-owned context must never run.');
    }
}

final class DiagnosticTestStream
{
    public mixed $context;

    public static string $captured = '';

    public static bool $throwOnWrite = false;

    public static bool $zeroOnWrite = false;

    public function stream_open(string $path, string $mode, int $options, ?string &$openedPath): bool
    {
        return true;
    }

    public function stream_write(string $data): int
    {
        if (self::$throwOnWrite) {
            throw new RuntimeException('private-password-control');
        }
        if (self::$zeroOnWrite) {
            return 0;
        }
        $part = substr($data, 0, 7);
        self::$captured .= $part;

        return strlen($part);
    }

    public function stream_stat(): array
    {
        return [];
    }
}
check(stream_wrapper_register('apollo-diagnostic-test', DiagnosticTestStream::class), 'Test wrapper registration failed');

if (($argv[1] ?? null) === 'sink-probe') {
    $stream = match ($argv[2]) {
        'unwritable'       => fopen(__FILE__, 'rb'),
        'closed'           => fopen('php://memory', 'w+b'),
        'throwing', 'zero' => fopen('apollo-diagnostic-test://sink', 'wb'),
        'invalid'          => new stdClass,
        default            => null,
    };
    if ($argv[2] === 'closed') {
        fclose($stream);
    }
    if ($argv[2] === 'throwing') {
        DiagnosticTestStream::$throwOnWrite = true;
    }
    if ($argv[2] === 'zero') {
        DiagnosticTestStream::$zeroOnWrite = true;
    }
    (new DiagnosticWriter($stream))->write('exception.reported', new RuntimeException($private));
    exit(0);
}

$previous = new HostileDiagnosticException($private);
$exceptions = [
    [new HostileDiagnosticException($private, 0, $previous), 'application'],
    [new InvalidArgumentException($private), 'application'],
    [new RuntimeException($private, 0, $previous), 'runtime'],
    [new TypeError($private), 'runtime'],
    [new PDOException($private), 'database'],
    [new QueryException('private-database-control', 'SELECT '.$private, [$private], new PDOException($private)), 'database'],
    [new TransportException($private, 0, $previous), 'transport'],
    [new HostileDiagnosticException($private."\xff\xfe"), 'application'],
];
check(str_contains($exceptions[5][0]->getMessage(), $sentinels[0]), 'QueryException positive control must contain private input');
foreach ($exceptions as [$error, $category]) {
    foreach (['exception.reported', 'console.failed', 'queue.attempt'] as $event) {
        foreach ([null, 'starting', 'success', 'released_after_exception', 'failed'] as $outcome) {
            $line = SafeDiagnostics::encode($event, $error, $outcome);
            check(strlen($line) < 256 && ! str_contains($line, "\n") && ! str_contains($line, "\r"), 'Encoded line must be bounded and newline-free');
            $record = json_decode($line, true, flags: JSON_THROW_ON_ERROR);
            $expectedKeys = ['schema_version', 'timestamp', 'event', 'level', 'failure_category'];
            if ($outcome !== null) {
                $expectedKeys[] = 'outcome';
            }
            check(array_keys($record) === $expectedKeys && $record['schema_version'] === 1, 'Only the versioned schema fields are allowed');
            check($record['event'] === $event && $record['failure_category'] === $category, 'Event and finite category must match');
            check(($record['outcome'] ?? null) === $outcome, 'Outcome must match its finite input or be omitted');
            check(in_array($record['level'], ['info', 'warning', 'error'], true), 'Level must be finite');
            check(preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/D', $record['timestamp']) === 1, 'Timestamp must be an explicit UTC instant');
            check(abs((new DateTimeImmutable($record['timestamp']))->getTimestamp() - time()) <= 5, 'Timestamp must be current');
            foreach ($sentinels as $sentinel) {
                check(! str_contains($line, $sentinel), 'Private positive-control data leaked');
            }
            check(! str_contains($line, $error::class) && ! str_contains($line, 'SELECT'), 'Class names and SQL must not be serialized');
            $stream = fopen('php://memory', 'w+b');
            (new DiagnosticWriter($stream))->write($event, $error, $outcome);
            check(is_resource($stream), 'Writer must preserve caller stream ownership');
            rewind($stream);
            $emitted = stream_get_contents($stream);
            check(substr_count($emitted, "\n") === 1, 'Writer must emit exactly one JSON line');
            $written = json_decode(trim($emitted), true, flags: JSON_THROW_ON_ERROR);
            unset($record['timestamp'], $written['timestamp']);
            check($written === $record, 'Writer must use the same safe encoder schema');
            fclose($stream);
        }
    }
}

$plain = json_decode(SafeDiagnostics::encode('queue.attempt', outcome: 'starting'), true, flags: JSON_THROW_ON_ERROR);
check(! isset($plain['failure_category']) && $plain['level'] === 'info' && $plain['outcome'] === 'starting', 'No exception means no failure category');
check(json_decode(SafeDiagnostics::encode('queue.attempt', outcome: 'failed'), true)['level'] === 'error', 'Terminal failure must have error severity');
check(json_decode(SafeDiagnostics::encode('queue.attempt', outcome: 'released_after_exception'), true)['level'] === 'warning', 'Retry must have warning severity');
check(json_decode(SafeDiagnostics::encode('api.completed', outcome: 'success'), true)['level'] === 'info', 'Successful API telemetry must not be classified as an error');
check(json_decode(SafeDiagnostics::encode('api.completed', outcome: 'failed'), true)['level'] === 'error', 'Failed API telemetry must have error severity');
foreach (['exception.reported', 'console.failed', 'observation.degraded'] as $event) {
    check(json_decode(SafeDiagnostics::encode($event), true)['level'] === 'error', 'Failure-only event must keep error severity');
}

foreach ([[$private, null], ['queue.attempt', $private], ['', null], ['queue.attempt', '']] as [$event, $outcome]) {
    $stream = fopen('php://memory', 'w+b');
    foreach ([fn () => SafeDiagnostics::encode($event, $previous, $outcome),
        fn () => (new DiagnosticWriter($stream))->write($event, $previous, $outcome)] as $invoke) {
        $rejected = false;
        try {
            $invoke();
        } catch (InvalidArgumentException $error) {
            $rejected = true;
            check($error->getMessage() === 'Invalid diagnostic metadata.', 'Rejected metadata must have a constant safe error');
        }
        check($rejected, 'Invalid metadata must not succeed');
    }
    rewind($stream);
    check(stream_get_contents($stream) === '', 'Invalid metadata must not touch the sink');
    fclose($stream);
}

$partial = fopen('apollo-diagnostic-test://sink', 'wb');
(new DiagnosticWriter($partial))->write('queue.attempt', outcome: 'success');
check(substr_count(DiagnosticTestStream::$captured, "\n") === 1, 'Short writes must complete exactly one line');
check(json_decode(trim(DiagnosticTestStream::$captured), true)['outcome'] === 'success', 'Short writes must retain valid JSON');
fclose($partial);

foreach (['closed', 'unwritable', 'throwing', 'zero', 'invalid', 'default'] as $mode) {
    $process = proc_open([PHP_BINARY, __FILE__, 'sink-probe', $mode],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
    check(is_resource($process), 'Sink positive-control child must start');
    fclose($pipes[0]);
    $stdout = stream_get_contents($pipes[1]);
    $stderr = stream_get_contents($pipes[2]);
    fclose($pipes[1]);
    fclose($pipes[2]);
    check(proc_close($process) === 0 && $stdout === '', 'Sink child must exit without extra diagnostics');
    if ($mode === 'default') {
        $record = json_decode(trim($stderr), true, flags: JSON_THROW_ON_ERROR);
        check(substr_count($stderr, "\n") === 1 && $record['event'] === 'exception.reported' && $record['failure_category'] === 'runtime', 'Default stderr must emit the safe encoded record');
    } else {
        check($stderr === "Apollo diagnostic sink unavailable\n", 'Sink failure must emit one constant fallback without native warnings');
    }
    foreach ($sentinels as $sentinel) {
        check(! str_contains($stderr, $sentinel), 'Sink diagnostics leaked private positive-control data');
    }
}

echo "Apollo safe diagnostic schema verified\n";
