<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$label = 'apollo-admin-lock-'.Str::uuid();
$operationId = (string) Str::uuid();
$hash = hash('sha256', 'apollo.identity.administration.operator-a');
$keys = array_map(fn (string $part): int => ($value = (int) hexdec($part)) >= 2147483648 ? $value - 4294967296 : $value,
    [substr($hash, 0, 8), substr($hash, 8, 8)]);
$process = null;
DB::beginTransaction();
try {
    DB::select('SELECT pg_advisory_xact_lock(?, ?)', $keys);
    $process = proc_open([PHP_BINARY, __DIR__.'/administration-lock-child.php'],
        [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, $root);
    check(is_resource($process), 'Owned lock test process started');
    fwrite($pipes[0], json_encode(['label' => $label, 'actor' => $admin->id, 'membership' => $adminId,
        'target'                           => $target->id, 'operation_id' => $operationId], JSON_THROW_ON_ERROR));
    fclose($pipes[0]);
    $waiting = false;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        DB::select('SELECT pg_stat_clear_snapshot()');
        // PostgreSQL reports the specific child waiting for our real advisory lock.
        if (DB::select('SELECT 1 FROM pg_stat_activity WHERE application_name = ? AND wait_event = ?', [$label, 'advisory']) !== []) {
            $waiting = true;
            break;
        }
        usleep(100000);
    }
    check($waiting, 'Child really waited for operator lock');
    DB::table('apollo_identity_memberships')->where('id', $adminId)->update(['active' => false]);
    DB::commit();
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    $output = '';
    $errors = '';
    $exit = null;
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
    check($exit === 0 && $errors === '' && str_contains($output, 'Revoked administrator rejected after real lock wait'), 'Waiting command rechecks revoked authority');
    check(! DB::table('apollo_identity_memberships')->where('id', $operationId)->exists(), 'Rejected command never grants authority');
} finally {
    if (DB::transactionLevel() > 0) {
        DB::rollBack();
    }
    DB::table('apollo_identity_memberships')->where('id', $adminId)->update(['active' => true]);
    if (is_resource($process)) {
        if (proc_get_status($process)['running']) {
            proc_terminate($process);
        }
        foreach ([$pipes[1], $pipes[2]] as $pipe) {
            fclose($pipe);
        }
        proc_close($process);
    }
}
