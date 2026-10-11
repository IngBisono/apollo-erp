<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use DateTimeImmutable;
use DateTimeZone;
use Throwable;

final class DiagnosticRetention
{
    public function __construct(private string $directory) {}

    public function prune(): bool
    {
        return $this->access(null);
    }

    /** Only the safe encoder is an input producer; never retain caller objects. */
    public function retain(string $line): bool
    {
        return $this->access($line);
    }

    private function access(?string $line): bool
    {
        $lock = null;
        try {
            if ($line !== null && $this->recordTimestamp($line) === null) {
                return false;
            }
            if (! is_dir($this->directory) && ! @mkdir($this->directory, 0700, true) && ! is_dir($this->directory)) {
                return false;
            }
            if (is_link($this->directory)) {
                return false;
            }
            $paths = array_map(fn ($name) => $this->directory.'/'.$name, ['events.lock', 'events.jsonl', 'events.previous.jsonl']);
            foreach ($paths as $path) {
                if (is_link($path) || (file_exists($path) && (! is_file($path) || lstat($path)['nlink'] !== 1))) {
                    return false;
                }
            }
            [$lockPath, $current, $previous] = $paths;
            $lock = @fopen($lockPath, 'c+b');
            if (! is_resource($lock)) {
                return false;
            }
            $locked = false;
            for ($attempt = 0; $attempt < 20; $attempt++) {
                if (@flock($lock, LOCK_EX | LOCK_NB)) {
                    $locked = true;
                    break;
                }
                usleep(1000);
            }
            if (! $locked) {
                return false;
            }
            @chmod($lockPath, 0600);
            $contents = '';
            foreach ([$current, $previous] as $path) {
                if (file_exists($path)) {
                    $bytes = @file_get_contents($path, false, null, 0, 65537);
                    if ($bytes === false || $bytes === '' || strlen($bytes) > 65536 || ! str_ends_with($bytes, "\n")) {
                        return false;
                    }
                    $firstInstant = null;
                    // Validate every bounded record, including a pre-existing
                    // malformed tail; a good first line cannot certify health.
                    foreach (explode("\n", substr($bytes, 0, -1)) as $stored) {
                        $instant = $this->recordTimestamp($stored."\n");
                        if ($instant === null) {
                            return false;
                        }
                        $firstInstant ??= $instant;
                    }
                    // File mtime changes with each append and is not a TTL.
                    $expired = $firstInstant < time() - 86400;
                    if ($expired && ! @unlink($path)) {
                        return false;
                    }
                    if ($path === $current && ! $expired) {
                        $contents = $bytes;
                    }
                }
            }
            if ($line === null) {
                return true;
            }
            $rotate = strlen($contents) + strlen($line) > 65536;
            $candidate = $rotate ? $line : $contents.$line;
            $temporary = $current.'.'.bin2hex(random_bytes(12)).'.tmp';
            $stream = @fopen($temporary, 'xb');
            if (! is_resource($stream)) {
                return false;
            }
            try {
                @chmod($temporary, 0600);
                // Prepare the whole bounded segment before rotating/replacing.
                // Short writes and flush failures never alter retained records.
                if (@fwrite($stream, $candidate) !== strlen($candidate) || ! @fflush($stream)) {
                    return false;
                }
                @fclose($stream);
                $stream = null;
                if ($rotate && ! @rename($current, $previous)) {
                    return false;
                }

                return @rename($temporary, $current);
            } finally {
                if (is_resource($stream)) {
                    @fclose($stream);
                }
                if (is_file($temporary)) {
                    @unlink($temporary);
                }
            }
        } catch (Throwable) {
            return false;
        } finally {
            if (is_resource($lock)) {
                @flock($lock, LOCK_UN);
                @fclose($lock);
            }
        }
    }

    private function recordTimestamp(string $line): ?int
    {
        if (strlen($line) > 1024 || ! str_ends_with($line, "\n") || substr_count($line, "\n") !== 1) {
            return null;
        }
        $record = json_decode($line, true, flags: JSON_THROW_ON_ERROR);
        $keys = ['schema_version', 'timestamp', 'event', 'level', 'failure_category', 'outcome', 'trace_id', 'entry_point'];
        if (! is_array($record) || array_diff(array_keys($record), $keys) !== [] ||
            ($record['schema_version'] ?? null) !== 2 ||
            ! in_array($record['event'] ?? null, ['exception.reported', 'console.failed', 'queue.attempt', 'api.completed', 'observation.degraded'], true) ||
            ! in_array($record['level'] ?? null, ['info', 'warning', 'error'], true) ||
            (isset($record['failure_category']) && ! in_array($record['failure_category'], ['database', 'transport', 'runtime', 'application'], true)) ||
            (isset($record['outcome']) && ! in_array($record['outcome'], ['starting', 'success', 'released_after_exception', 'failed'], true)) ||
            ! is_string($record['trace_id'] ?? null) || preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/', $record['trace_id']) !== 1 ||
            ! in_array($record['entry_point'] ?? null, ['api', 'cli'], true)) {
            return null;
        }

        return $this->timestamp($record['timestamp'] ?? null);
    }

    private function timestamp(mixed $value): ?int
    {
        if (! is_string($value) || preg_match('/\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/', $value) !== 1) {
            return null;
        }
        $instant = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s\Z', $value, new DateTimeZone('UTC'));
        // A parser may normalize impossible dates or times. Accept only exact
        // UTC round-trips, never future dates that postpone the retention TTL.
        if ($instant === false || $instant->format('Y-m-d\TH:i:s\Z') !== $value || $instant->getTimestamp() > time()) {
            return null;
        }

        return $instant->getTimestamp();
    }
}
