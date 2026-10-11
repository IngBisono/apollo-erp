<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Illuminate\Queue\Failed\DatabaseUuidFailedJobProvider;
use Illuminate\Support\Facades\Date;
use InvalidArgumentException;

final class SafeFailedJobProvider extends DatabaseUuidFailedJobProvider
{
    public function log($connection, $queue, $payload, $exception): string
    {
        $data = json_decode($payload, true, flags: JSON_THROW_ON_ERROR);
        $uuid = $data['uuid'] ?? null;
        if (! is_string($uuid) || preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/i', $uuid) !== 1) {
            throw new InvalidArgumentException('A failed job requires a valid UUID.');
        }
        // Keep the canonical encrypted payload and inherited find/retry/prune
        // behavior. Only the diagnostic exception column changes.
        $this->getTable()->insert([
            'uuid'      => $uuid, 'connection' => $connection, 'queue' => $queue,
            'payload'   => $payload, 'exception' => SafeDiagnostics::encode('exception.reported', $exception, trace: app(TraceContext::class)),
            'failed_at' => Date::now(),
        ]);

        return $uuid;
    }
}
