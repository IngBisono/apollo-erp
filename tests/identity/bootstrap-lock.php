<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$label = 'apollo-bootstrap-lock-'.Str::uuid();
$process = null;
DB::beginTransaction();
try {
    DB::select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.identity.first-administrator']);
    $process = proc_open([PHP_BINARY, __DIR__.'/bootstrap-lock-child.php'], [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $root);
    check(is_resource($process), 'Owned bootstrap contender started');
    fwrite($pipes[0], json_encode(['label' => $label], JSON_THROW_ON_ERROR));
    fclose($pipes[0]);
    $waiting = false;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        DB::select('SELECT pg_stat_clear_snapshot()');
        if (DB::select('SELECT 1 FROM pg_stat_activity WHERE application_name = ? AND wait_event = ?', [$label, 'advisory']) !== []) {
            $waiting = true;
            break;
        }
        usleep(100000);
    }
    check($waiting, 'Different-operator bootstrap really waits for database-wide lock');
    DB::commit();
    $output = '';
    $errors = '';
    $exit = null;
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $output .= stream_get_contents($pipes[1]);
        $errors .= stream_get_contents($pipes[2]);
        $state = proc_get_status($process);
        if (! $state['running']) {
            $exit = $state['exitcode'];
            break;
        }
        usleep(100000);
    }
    check($exit === 0 && $errors === '' && str_contains($output, 'Concurrent bootstrap refused'), 'Contender rechecks committed initialisation');
} finally {
    if (DB::transactionLevel() > 0) {
        DB::rollBack();
    }
    if (is_resource($process)) {
        if (proc_get_status($process)['running']) {
            proc_terminate($process);
        }
        fclose($pipes[1]);
        fclose($pipes[2]);
        proc_close($process);
    }
}
