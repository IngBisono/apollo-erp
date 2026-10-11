<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability {
    // Test-only function resolution injects a real short write / failed flush,
    // without adding failure switches to the production storage API.
    function fwrite($stream, string $value): int|false
    {
        return \fwrite($stream, $GLOBALS['apollo_retention_fault'] === 'partial' ? substr($value, 0, 3) : $value);
    }

    function fflush($stream): bool
    {
        $flushed = \fflush($stream);

        return $GLOBALS['apollo_retention_fault'] !== 'flush' && $flushed;
    }
}

namespace {
    use Apollo\Platform\Observability\DiagnosticRetention;
    use Apollo\Platform\Observability\SafeDiagnostics;
    use Apollo\Platform\Observability\TraceContext;

    $loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
    $loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');
    function retentionFaultCheck(bool $condition): void
    {
        if (! $condition) {
            throw new RuntimeException('Retention write failure control failed.');
        }
    }
    $directory = sys_get_temp_dir().'/apollo-retention-fault-'.bin2hex(random_bytes(12));
    retentionFaultCheck(mkdir($directory, 0700));
    $GLOBALS['apollo_retention_fault'] = null;
    try {
        $store = new DiagnosticRetention($directory);
        $record = SafeDiagnostics::encode('api.completed', outcome: 'success', trace: new TraceContext)."\n";
        retentionFaultCheck($store->retain($record));
        $current = $directory.'/events.jsonl';
        $before = file_get_contents($current);
        foreach (['partial', 'flush'] as $fault) {
            $GLOBALS['apollo_retention_fault'] = $fault;
            retentionFaultCheck(! $store->retain($record));
            retentionFaultCheck(file_get_contents($current) === $before);
            retentionFaultCheck(glob($directory.'/*.tmp') === []);
            $GLOBALS['apollo_retention_fault'] = null;
            retentionFaultCheck($store->prune() && $store->retain($record));
            $before .= $record;
            retentionFaultCheck(file_get_contents($current) === $before);
        }
        // The same failure before a required rotation preserves both segments.
        while (filesize($current) + strlen($record) <= 65536) {
            retentionFaultCheck($store->retain($record));
            clearstatcache(true, $current);
        }
        $before = file_get_contents($current);
        $previous = $directory.'/events.previous.jsonl';
        file_put_contents($previous, $record);
        foreach (['partial', 'flush'] as $fault) {
            $GLOBALS['apollo_retention_fault'] = $fault;
            retentionFaultCheck(! $store->retain($record));
            retentionFaultCheck(file_get_contents($current) === $before && file_get_contents($previous) === $record);
            retentionFaultCheck(glob($directory.'/*.tmp') === []);
        }
        $GLOBALS['apollo_retention_fault'] = null;
        retentionFaultCheck($store->retain($record));
        retentionFaultCheck(file_get_contents($current) === $record && file_get_contents($previous) === $before);
        file_put_contents($current, $record.'{partial-tail');
        retentionFaultCheck(! $store->prune() && ! $store->retain($record));
        retentionFaultCheck(file_get_contents($current) === $record.'{partial-tail');
        file_put_contents($current, $record);
        foreach ([$current, $previous] as $segment) {
            $bytes = file_get_contents($segment);
            retentionFaultCheck(str_ends_with($bytes, "\n") && strlen($bytes) <= 65536);
            foreach (explode("\n", rtrim($bytes, "\n")) as $line) {
                retentionFaultCheck(json_decode($line, true, flags: JSON_THROW_ON_ERROR)['event'] === 'api.completed');
            }
        }
    } finally {
        $GLOBALS['apollo_retention_fault'] = null;
        foreach (['events.lock', 'events.jsonl', 'events.previous.jsonl'] as $name) {
            if (is_file($directory.'/'.$name)) {
                unlink($directory.'/'.$name);
            }
        }
        rmdir($directory);
    }
    echo "Apollo retention write failures preserved segments\n";
}
