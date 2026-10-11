<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Throwable;

final class DiagnosticWriter
{
    private const FALLBACK = "Apollo diagnostic sink unavailable\n";

    /** @param resource|null $stream Caller-owned streams are never closed here. */
    public function __construct(private mixed $stream = null, private ?TraceContext $trace = null, private ?DiagnosticRetention $retention = null) {}

    public function write(string $event, ?Throwable $error = null, ?string $outcome = null): void
    {
        $line = $this->record($event, $error, $outcome)."\n";
        if ($this->stream !== null) {
            $written = $this->writeTo($this->stream, $line);
        } else {
            $written = $this->writeStderr($line);
        }
        if (! $written) {
            // One bounded attempt, independent of Laravel and its logger fallback.
            $this->writeStderr(self::FALLBACK);
        }
    }

    /** Retain exactly once; console owners may render this same safe line. */
    public function record(string $event, ?Throwable $error = null, ?string $outcome = null): string
    {
        // Validate before touching any sink; arbitrary metadata must fail.
        $line = SafeDiagnostics::encode($event, $error, $outcome, $this->trace);
        if ($this->retention !== null && ! $this->retention->retain($line."\n")) {
            $this->writeStderr(self::FALLBACK);
        }

        return $line;
    }

    private function writeTo(mixed $stream, string $line): bool
    {
        if (! is_resource($stream) || get_resource_type($stream) !== 'stream') {
            return false;
        }
        try {
            $offset = 0;
            $length = strlen($line);
            while ($offset < $length) {
                $written = @fwrite($stream, substr($line, $offset));
                if ($written === false || $written === 0) {
                    return false;
                }
                $offset += $written;
            }

            return true;
        } catch (Throwable) {
            // Native stream warnings and wrapper failures must not expose paths.
            return false;
        }
    }

    private function writeStderr(string $line): bool
    {
        $stream = null;
        try {
            $stream = @fopen('php://stderr', 'wb');

            return $this->writeTo($stream, $line);
        } catch (Throwable) {
            return false;
        } finally {
            if (is_resource($stream)) {
                try {
                    @fclose($stream);
                } catch (Throwable) {
                    // A failed fallback must not recursively produce diagnostics.
                }
            }
        }
    }
}
