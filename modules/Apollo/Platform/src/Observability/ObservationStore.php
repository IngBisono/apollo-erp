<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;
use Throwable;

final class ObservationStore
{
    private const MAX_BYTES = 262144;

    public function __construct(private string $directory) {}

    public function record(string $route, int $status, float $milliseconds): bool
    {
        $sample = RedMetrics::sample($route, $status, $milliseconds);
        try {
            $this->update(function (array $state) use ($sample): array {
                $minute = (string) intdiv(time(), 60);
                $route = $sample['route'];
                $current = $state['minutes'][$minute][$route] ?? ['requests' => 0, 'errors' => 0,
                    'histogram'                                              => array_fill_keys(array_map('strval', RedMetrics::BUCKETS), 0), 'over_5000' => 0];
                if ($current['requests'] >= 1000000000) {
                    // Freeze a saturated series together so its cumulative
                    // histogram and counter invariants cannot disagree.
                    return $state;
                }
                foreach (['requests', 'errors', 'over_5000'] as $field) {
                    $current[$field] = min(1000000000, $current[$field] + $sample[$field]);
                }
                foreach ($sample['histogram'] as $bucket => $count) {
                    $current['histogram'][$bucket] = min(1000000000, $current['histogram'][$bucket] + $count);
                }
                $state['minutes'][$minute][$route] = $current;

                return $state;
            });

            return true;
        } catch (Throwable) {
            // Telemetry cannot break a successful business request or expose paths.
            return false;
        }
    }

    public function snapshot(): array
    {
        return $this->update(fn (array $state): array => $state);
    }

    public function evaluate(): array
    {
        return $this->observe(true)['transition'];
    }

    /** Read the transition and its resulting state under one lock. */
    public function observe(bool $evaluate): array
    {
        if (! $evaluate) {
            return ['metrics' => $this->snapshot(), 'transition' => []];
        }
        $transition = [];
        $state = $this->update(function (array $state) use (&$transition): array {
            $requests = 0;
            $errors = 0;
            $slow = 0;
            $now = intdiv(time(), 60);
            foreach ($state['minutes'] as $minute => $routes) {
                if ((int) $minute < $now - 4 || (int) $minute > $now) {
                    continue;
                }
                foreach ($routes as $sample) {
                    $requests += $sample['requests'];
                    $errors += $sample['errors'];
                    $slow += $sample['requests'] - $sample['histogram']['1000'];
                }
            }
            // Initial operational guardrails, not a claimed production SLO.
            $previous = $state['alert_active'];
            // Lack of traffic is not proof of recovery. Keep the incident until
            // an adequately populated, healthy observation window exists.
            $active = $requests >= 20 ? ($errors / $requests >= 0.05 || $slow / $requests >= 0.05) : $previous;
            $state['alert_active'] = $active;
            if ($active !== $previous) {
                $transition = ['event' => 'observation.alert', 'state' => $active ? 'incident' : 'recovered',
                    'severity'         => 'page', 'runbook' => 'apollo-red'];
                $state['alerts'][] = $transition + ['timestamp' => gmdate('Y-m-d\TH:i:s\Z')];
                $state['alerts'] = array_slice($state['alerts'], -32);
            }

            return $state;
        });

        return ['metrics' => $state, 'transition' => $transition];
    }

    private function update(callable $change): array
    {
        if (! is_dir($this->directory) && ! @mkdir($this->directory, 0700, true) && ! is_dir($this->directory)) {
            throw new RuntimeException('Observation storage unavailable.');
        }
        $canonical = realpath($this->directory);
        if ($canonical === false || is_link($this->directory)) {
            throw new RuntimeException('Observation storage unavailable.');
        }
        $path = $this->directory.'/red.json';
        if (is_link($path) || (file_exists($path) && (! is_file($path) || filesize($path) > self::MAX_BYTES))) {
            throw new RuntimeException('Observation storage unavailable.');
        }
        $lockPath = $this->directory.'/red.lock';
        if (is_link($lockPath) || (file_exists($lockPath) && ! is_file($lockPath))) {
            throw new RuntimeException('Observation storage unavailable.');
        }
        $stream = @fopen($lockPath, 'c+b');
        if (! is_resource($stream)) {
            throw new RuntimeException('Observation storage unavailable.');
        }
        try {
            $locked = false;
            for ($attempt = 0; $attempt < 20; $attempt++) {
                if (@flock($stream, LOCK_EX | LOCK_NB)) {
                    $locked = true;
                    break;
                }
                usleep(1000);
            }
            if (! $locked) {
                throw new RuntimeException('Observation storage unavailable.');
            }
            $stat = @fstat($stream);
            if ($stat === false || $stat['nlink'] !== 1 || $stat['size'] > self::MAX_BYTES) {
                throw new RuntimeException('Observation storage unavailable.');
            }
            @chmod($lockPath, 0600);
            $exists = file_exists($path);
            $raw = $exists ? @file_get_contents($path, false, null, 0, self::MAX_BYTES + 1) : '';
            $dataStat = $exists ? lstat($path) : null;
            if ($dataStat !== null && ($dataStat === false || $dataStat['nlink'] !== 1)) {
                throw new RuntimeException('Observation storage unavailable.');
            }
            // Absence permits first-use bootstrap; an existing empty file is
            // corruption, not evidence that a prior incident has recovered.
            if ($raw === false || ($exists && $raw === '')) {
                throw new RuntimeException('Observation storage unavailable.');
            }
            $state = ! $exists ? ['schema_version' => 1, 'minutes' => [], 'alert_active' => false, 'alerts' => []]
                : json_decode($raw, true, flags: JSON_THROW_ON_ERROR);
            $this->validate($state);
            // Every read/evaluation also enforces retention during idle periods;
            // removing old samples must not imply an incident was resolved.
            $minute = intdiv(time(), 60);
            foreach ($state['minutes'] as $key => $unused) {
                if ((int) $key < $minute - 59) {
                    unset($state['minutes'][$key]);
                }
            }
            $state = $change($state);
            $this->validate($state);
            $encoded = json_encode($state, JSON_THROW_ON_ERROR);
            if (strlen($encoded) > self::MAX_BYTES) {
                throw new RuntimeException('Observation storage unavailable.');
            }
            $temporary = $path.'.'.bin2hex(random_bytes(12)).'.tmp';
            try {
                $output = @fopen($temporary, 'xb');
                if (! is_resource($output)) {
                    throw new RuntimeException('Observation storage unavailable.');
                }
                try {
                    @chmod($temporary, 0600);
                    if (@fwrite($output, $encoded) !== strlen($encoded) || ! @fflush($output)) {
                        throw new RuntimeException('Observation storage unavailable.');
                    }
                } finally {
                    @fclose($output);
                }
                if (! @rename($temporary, $path)) {
                    throw new RuntimeException('Observation storage unavailable.');
                }
            } finally {
                if (is_file($temporary)) {
                    @unlink($temporary);
                }
            }

            return $state;
        } finally {
            @flock($stream, LOCK_UN);
            @fclose($stream);
        }
    }

    private function validate(mixed $state): void
    {
        if (! is_array($state) || array_keys($state) !== ['schema_version', 'minutes', 'alert_active', 'alerts'] ||
            $state['schema_version'] !== 1 || ! is_array($state['minutes']) || count($state['minutes']) > 60 ||
            ! is_bool($state['alert_active']) || ! is_array($state['alerts']) || ! array_is_list($state['alerts']) || count($state['alerts']) > 32) {
            throw new RuntimeException('Observation storage unavailable.');
        }
        foreach ($state['minutes'] as $minute => $routes) {
            if (! ctype_digit((string) $minute) || (string) (int) $minute !== (string) $minute ||
                (int) $minute > intdiv(time(), 60) || ! is_array($routes) || count($routes) === 0 || count($routes) > count(RedMetrics::ROUTES)) {
                throw new RuntimeException('Observation storage unavailable.');
            }
            foreach ($routes as $route => $sample) {
                if (! in_array($route, RedMetrics::ROUTES, true) || ! is_array($sample) ||
                    array_keys($sample) !== ['requests', 'errors', 'histogram', 'over_5000'] ||
                    ! is_array($sample['histogram']) || array_keys($sample['histogram']) !== RedMetrics::BUCKETS) {
                    throw new RuntimeException('Observation storage unavailable.');
                }
                foreach ([$sample['requests'], $sample['errors'], $sample['over_5000'], ...array_values($sample['histogram'])] as $count) {
                    if (! is_int($count) || $count < 0 || $count > 1000000000) {
                        throw new RuntimeException('Observation storage unavailable.');
                    }
                }
                $previous = 0;
                foreach ($sample['histogram'] as $count) {
                    if ($count < $previous || $count > $sample['requests']) {
                        throw new RuntimeException('Observation storage unavailable.');
                    }
                    $previous = $count;
                }
                if ($sample['errors'] > $sample['requests'] || $sample['histogram'][5000] + $sample['over_5000'] !== $sample['requests']) {
                    throw new RuntimeException('Observation storage unavailable.');
                }
            }
        }
        foreach ($state['alerts'] as $alert) {
            if (! is_array($alert) || array_keys($alert) !== ['event', 'state', 'severity', 'runbook', 'timestamp'] ||
                $alert['event'] !== 'observation.alert' || ! in_array($alert['state'], ['incident', 'recovered'], true) ||
                $alert['severity'] !== 'page' || $alert['runbook'] !== 'apollo-red' ||
                ! is_string($alert['timestamp']) || ! $this->validTimestamp($alert['timestamp'])) {
                throw new RuntimeException('Observation storage unavailable.');
            }
        }
        if ($state['alerts'] !== [] && $state['alert_active'] !== (end($state['alerts'])['state'] === 'incident')) {
            throw new RuntimeException('Observation storage unavailable.');
        }
    }

    private function validTimestamp(string $timestamp): bool
    {
        $instant = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s\Z', $timestamp, new DateTimeZone('UTC'));

        // Parsers normalize invalid dates; round-trip rejects that normalization.
        return $instant !== false && $instant->format('Y-m-d\TH:i:s\Z') === $timestamp;
    }
}
