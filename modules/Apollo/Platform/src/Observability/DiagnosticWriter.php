<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Throwable;

final class DiagnosticWriter
{
    private const FALLBACK = "Apollo diagnostic sink unavailable\n";

    /** @param resource|null $stream Caller-owned streams are never closed here. */
    public function __construct(private mixed $stream = null) {}

    public function write(string $event, ?Throwable $error = null, ?string $outcome = null): void
    {
        // Validate before touching the sink; invalid caller metadata must fail.
        $line = SafeDiagnostics::encode($event, $error, $outcome)."\n";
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
