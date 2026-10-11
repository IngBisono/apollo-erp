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
            if ($line !== null) {
                if (strlen($line) > 1024 || ! str_ends_with($line, "\n") || substr_count($line, "\n") !== 1) {
                    return false;
                }
                $record = json_decode($line, true, flags: JSON_THROW_ON_ERROR);
                $keys = ['schema_version', 'timestamp', 'event', 'level', 'failure_category', 'outcome', 'trace_id', 'entry_point'];
                if (! is_array($record) || array_diff(array_keys($record), $keys) !== [] ||
                    ($record['schema_version'] ?? null) !== 2 ||
                    $this->timestamp($record['timestamp'] ?? null) === null ||
                    ! in_array($record['event'] ?? null, ['exception.reported', 'console.failed', 'queue.attempt', 'api.completed', 'observation.degraded'], true) ||
                    ! in_array($record['level'] ?? null, ['info', 'warning', 'error'], true) ||
                    (isset($record['failure_category']) && ! in_array($record['failure_category'], ['database', 'transport', 'runtime', 'application'], true)) ||
                    (isset($record['outcome']) && ! in_array($record['outcome'], ['starting', 'success', 'released_after_exception', 'failed'], true)) ||
                    ! is_string($record['trace_id'] ?? null) || preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/', $record['trace_id']) !== 1 ||
                    ! in_array($record['entry_point'] ?? null, ['api', 'cli'], true)) {
                    return false;
                }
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
            foreach ([$current, $previous] as $path) {
                if (file_exists($path)) {
                    $first = @fopen($path, 'rb');
                    if (! is_resource($first)) {
                        return false;
                    }
                    try {
                        $oldest = json_decode((string) fgets($first, 1025), true, flags: JSON_THROW_ON_ERROR);
                        $instant = $this->timestamp($oldest['timestamp'] ?? null);
                        if ($instant === null) {
                            return false;
                        }
                        // File mtime changes with each append and is not a TTL.
                        // Expire the whole bounded segment from its first event.
                        $expired = $instant < time() - 86400;
                    } finally {
                        @fclose($first);
                    }
                    if ($expired && ! @unlink($path)) {
                        return false;
                    }
                }
            }
            if ($line === null) {
                return true;
            }
            clearstatcache(true, $current);
            if (file_exists($current) && filesize($current) + strlen($line) > 65536) {
                if (file_exists($previous) && ! @unlink($previous)) {
                    return false;
                }
                if (! @rename($current, $previous)) {
                    return false;
                }
            }
            $stream = @fopen($current, 'ab');
            if (! is_resource($stream)) {
                return false;
            }
            try {
                @chmod($current, 0600);

                return @fwrite($stream, $line) === strlen($line) && @fflush($stream);
            } finally {
                @fclose($stream);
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
