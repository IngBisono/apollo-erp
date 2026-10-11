<?php

declare(strict_types=1);

use Apollo\Platform\Interfaces\ObservabilityMiddleware;
use Apollo\Platform\Observability\DiagnosticRetention;
use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\ObservationStore;
use Apollo\Platform\Observability\SafeDiagnostics;
use Apollo\Platform\Observability\TraceContext;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

$loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');

function edgeCheck(bool $condition, string $message): void
{
    if (! $condition) {
        throw new RuntimeException($message);
    }
}

$directory = sys_get_temp_dir().'/apollo-observation-edges-'.bin2hex(random_bytes(12));
edgeCheck(mkdir($directory, 0700), 'Owned test directory must be created exclusively.');
$stream = fopen('php://memory', 'w+b');
try {
    $trace = new TraceContext;
    $writer = new DiagnosticWriter($stream, $trace);
    $handler = new class($writer) implements ExceptionHandler
    {
        public function __construct(private DiagnosticWriter $writer) {}

        public function report(Throwable $e): void
        {
            $this->writer->write('exception.reported', $e);
        }

        public function shouldReport(Throwable $e): bool
        {
            return true;
        }

        public function render($request, Throwable $e): Response
        {
            throw new LogicException('The middleware must not render exceptions.');
        }

        public function renderForConsole($output, Throwable $e): void
        {
            throw new LogicException('The middleware must not render console exceptions.');
        }
    };
    $store = new ObservationStore($directory);
    $middleware = new ObservabilityMiddleware($trace, $store, $writer, $handler);
    $error = new RuntimeException('synthetic-private@example.invalid');
    $caught = false;
    try {
        $middleware->handle(Request::create('/api/apollo/v1/session'), static function () use ($error): Response {
            throw $error;
        });
    } catch (RuntimeException $observed) {
        $caught = $observed === $error;
    }
    edgeCheck($caught, 'The original exception must be preserved for the canonical renderer.');
    rewind($stream);
    $raw = stream_get_contents($stream);
    edgeCheck(! str_contains($raw, $error->getMessage()), 'Exception text must not be serialized.');
    $records = array_map(static fn ($line) => json_decode($line, true, flags: JSON_THROW_ON_ERROR), explode("\n", trim($raw)));
    edgeCheck(count($records) === 2, 'Exactly one report and one completion must be emitted.');
    [$report, $completion] = $records;
    edgeCheck($report['event'] === 'exception.reported' && $report['failure_category'] === 'runtime', 'Category belongs to the exception report.');
    $keys = ['schema_version', 'timestamp', 'event', 'level', 'outcome', 'trace_id', 'entry_point'];
    edgeCheck(array_keys($completion) === $keys && $completion['schema_version'] === 2 &&
        $completion['event'] === 'api.completed' && $completion['level'] === 'error' && $completion['outcome'] === 'failed',
        'Completion must match the strict seven-field consumer contract.');
    edgeCheck($completion['entry_point'] === 'api' && $completion['trace_id'] === $report['trace_id'] &&
        $trace->fields()['entry_point'] === 'cli', 'Failure must preserve correlation and retire request context.');
    $metrics = $store->snapshot();
    $sample = $metrics['minutes'][(string) intdiv(time(), 60)]['session_show'];
    edgeCheck($sample['requests'] === 1 && $sample['errors'] === 1, 'Thrown failures must count as real RED errors.');

    $retention = new DiagnosticRetention($directory);
    $valid = SafeDiagnostics::encode('api.completed', outcome: 'success', trace: $trace)."\n";
    edgeCheck($retention->retain($valid), 'A canonical current record must be retained.');
    $current = $directory.'/events.jsonl';
    $previous = $directory.'/events.previous.jsonl';
    $before = file_get_contents($current);
    $invalidTimes = ['2026-02-30T12:00:00Z', '2026-01-01T24:00:00Z', '2026-01-01T12:60:00Z',
        '2026-01-01T12:00:60Z', '2026-01-01T12:00:00+00:00', 'next Thursday', gmdate('Y-m-d\TH:i:s\Z', time() + 3600)];
    foreach ($invalidTimes as $timestamp) {
        $record = json_decode($valid, true, flags: JSON_THROW_ON_ERROR);
        $record['timestamp'] = $timestamp;
        $corrupt = json_encode($record, JSON_THROW_ON_ERROR)."\n";
        edgeCheck(! $retention->retain($corrupt) && file_get_contents($current) === $before,
            'Invalid input must fail without appending to valid records.');
        foreach ([$current, $previous] as $segment) {
            file_put_contents($segment, $corrupt);
            edgeCheck(! $retention->prune() && file_get_contents($segment) === $corrupt,
                'Corrupt stored timestamps must fail closed, without normalization or deletion.');
            file_put_contents($segment, $before);
        }
    }
    $expired = json_decode($valid, true, flags: JSON_THROW_ON_ERROR);
    $expired['timestamp'] = gmdate('Y-m-d\TH:i:s\Z', time() - 86500);
    file_put_contents($previous, json_encode($expired, JSON_THROW_ON_ERROR)."\n");
    edgeCheck($retention->prune() && ! file_exists($previous) && file_get_contents($current) === $before,
        'Valid expired records must be pruned while current records survive.');
} finally {
    fclose($stream);
    // Only exact filenames generated inside this exclusively created directory.
    foreach (['red.json', 'red.lock', 'events.lock', 'events.jsonl', 'events.previous.jsonl'] as $name) {
        if (is_file($directory.'/'.$name)) {
            unlink($directory.'/'.$name);
        }
    }
    rmdir($directory);
}

echo "Apollo observation edge cases verified\n";
