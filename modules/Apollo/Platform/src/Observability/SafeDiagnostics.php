<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;
use PDOException;
use RuntimeException;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;
use Throwable;

final class SafeDiagnostics
{
    private const EVENTS = ['exception.reported', 'console.failed', 'queue.attempt', 'api.completed', 'observation.degraded'];

    private const OUTCOMES = ['starting', 'success', 'released_after_exception', 'failed'];

    public static function encode(string $event, ?Throwable $error = null, ?string $outcome = null, ?TraceContext $trace = null): string
    {
        if (! in_array($event, self::EVENTS, true) || ($outcome !== null && ! in_array($outcome, self::OUTCOMES, true))) {
            throw new InvalidArgumentException('Invalid diagnostic metadata.');
        }

        $record = [
            'schema_version' => 1,
            'timestamp'      => (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('Y-m-d\TH:i:s\Z'),
            'event'          => $event,
            'level'          => match (true) {
                $outcome === 'released_after_exception'                                                                                          => 'warning',
                $error !== null, in_array($event, ['exception.reported', 'console.failed', 'observation.degraded'], true), $outcome === 'failed' => 'error',
                default                                                                                                                          => 'info',
            },
        ];
        if ($error !== null) {
            // Exception-owned methods, traces and previous errors are untrusted.
            $record['failure_category'] = match (true) {
                $error instanceof PDOException                               => 'database',
                $error instanceof TransportExceptionInterface                => 'transport',
                $error instanceof \Error, $error instanceof RuntimeException => 'runtime',
                default                                                      => 'application',
            };
        }
        if ($outcome !== null) {
            $record['outcome'] = $outcome;
        }
        if ($trace !== null) {
            $record['schema_version'] = 2;
            $record += $trace->fields();
        }

        return json_encode($record, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES);
    }
}
