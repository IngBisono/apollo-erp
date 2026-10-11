<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

$recoveryProcess = null;
$recoveryLabel = 'apollo-mfa-lock-'.Str::uuid();
try {
    $recoveryStore->atomic('operator-a', [$recoveryTarget->id], function () use ($recoveryStore, $recoveryTarget, $recoveryNow, $recoveryToken, $recoveryLabel, $root, &$recoveryProcess, &$recoveryPipes): array {
        $recoveryProcess = proc_open([PHP_BINARY, __DIR__.'/mfa-recovery-lock-child.php'],
            [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $recoveryPipes, $root);
        check(is_resource($recoveryProcess), 'Owned MFA concurrency process started');
        fwrite($recoveryPipes[0], json_encode(['label' => $recoveryLabel, 'target' => $recoveryTarget->id,
            'token'                                    => $recoveryToken, 'now' => $recoveryNow->modify('+1 second')->format('Y-m-d H:i:s.uP')], JSON_THROW_ON_ERROR));
        fclose($recoveryPipes[0]);
        $waiting = false;
        for ($attempt = 0; $attempt < 100; $attempt++) {
            DB::select('SELECT pg_stat_clear_snapshot()');
            if (DB::select('SELECT 1 FROM pg_stat_activity WHERE application_name = ? AND wait_event = ?', [$recoveryLabel, 'advisory']) !== []) {
                $waiting = true;
                break;
            }
            usleep(100000);
        }
        check($waiting, 'Second recovery process really waits for the shared operator lock');
        $grant = $recoveryStore->grant($recoveryTarget->id, 'operator-a', 1);
        $recoveryStore->consumeGrant($grant->consume($recoveryToken, $recoveryTarget->id, 'operator-a', 1, $recoveryNow->modify('+1 second')));

        return [];
    });
    stream_set_blocking($recoveryPipes[1], false);
    stream_set_blocking($recoveryPipes[2], false);
    $recoveryOutput = '';
    $recoveryErrors = '';
    $recoveryExit = null;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $recoveryOutput .= stream_get_contents($recoveryPipes[1]);
        $recoveryErrors .= stream_get_contents($recoveryPipes[2]);
        $state = proc_get_status($recoveryProcess);
        if (! $state['running']) {
            $recoveryExit = $state['exitcode'];
            // Exit may occur after the reads above; collect the child's final bytes.
            $recoveryOutput .= stream_get_contents($recoveryPipes[1]);
            $recoveryErrors .= stream_get_contents($recoveryPipes[2]);
            break;
        }
        usleep(100000);
    }
    check($recoveryExit === 0 && $recoveryErrors === '' && str_contains($recoveryOutput, 'MFA replay denied after real lock wait'), 'Concurrent grant cannot be consumed twice');
} finally {
    if (is_resource($recoveryProcess)) {
        if (proc_get_status($recoveryProcess)['running']) {
            proc_terminate($recoveryProcess);
        }
        foreach ([$recoveryPipes[1], $recoveryPipes[2]] as $pipe) {
            fclose($pipe);
        }
        proc_close($recoveryProcess);
    }
}
