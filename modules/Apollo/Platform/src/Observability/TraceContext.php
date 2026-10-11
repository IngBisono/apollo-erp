<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Illuminate\Support\Str;

final class TraceContext
{
    private string $id;

    private string $entryPoint;

    public function __construct()
    {
        $this->start('cli');
    }

    public function start(string $entryPoint): void
    {
        if (! in_array($entryPoint, ['api', 'cli'], true)) {
            throw new \InvalidArgumentException('Invalid trace context.');
        }
        $this->id = (string) Str::uuid();
        $this->entryPoint = $entryPoint;
    }

    /** @return array{trace_id:string,entry_point:string} */
    public function fields(): array
    {
        return ['trace_id' => $this->id, 'entry_point' => $this->entryPoint];
    }

    public function envelope(string $key): array
    {
        $fields = $this->fields();

        return ['schema_version' => 1] + $fields + ['signature' => hash_hmac('sha256', '1|'.$fields['trace_id'].'|'.$fields['entry_point'], $key)];
    }

    public function receive(mixed $envelope, string $key): bool
    {
        // A malformed/unsigned queue context never inherits the previous job.
        $this->start('cli');
        if (! is_array($envelope) || array_keys($envelope) !== ['schema_version', 'trace_id', 'entry_point', 'signature'] || $envelope['schema_version'] !== 1 ||
            ! is_string($envelope['trace_id'] ?? null) ||
            preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/', $envelope['trace_id']) !== 1 ||
            ! in_array($envelope['entry_point'] ?? null, ['api', 'cli'], true) ||
            ! is_string($envelope['signature'] ?? null) ||
            ! hash_equals(hash_hmac('sha256', '1|'.$envelope['trace_id'].'|'.$envelope['entry_point'], $key), $envelope['signature'])) {
            return false;
        }
        $this->id = $envelope['trace_id'];
        $this->entryPoint = $envelope['entry_point'];

        return true;
    }
}
