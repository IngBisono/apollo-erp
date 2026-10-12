<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

[$raceUser, $racePassword, $raceToken] = challengeTarget();
$raceProcess = null;
$racePipes = [];
$raceLabel = 'apollo-mfa-challenge-'.Str::uuid();
try {
    // The outer transaction observes the competitor waiting before the first
    // use case consumes the token. The nested case uses the same canonical lock order.
    app(MembershipAdministrationStore::class)->atomic('operator-a', [$raceUser->id], function () use ($raceUser, $racePassword, $raceToken, $raceLabel,
        $challengeStart, $challengeSessionHash, $root, &$raceProcess, &$racePipes): array {
        $raceProcess = proc_open([PHP_BINARY, __DIR__.'/mfa-recovery-challenge-lock-child.php'],
            [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $racePipes, $root);
        check(is_resource($raceProcess), 'Owned challenge concurrency process started');
        fwrite($racePipes[0], json_encode(['label' => $raceLabel, 'target' => $raceUser->id,
            'password'                             => $racePassword, 'token' => $raceToken, 'session_hash' => hash('sha256', 'another-trusted-session')], JSON_THROW_ON_ERROR));
        fclose($racePipes[0]);
        $waiting = false;
        for ($attempt = 0; $attempt < 100; $attempt++) {
            DB::select('SELECT pg_stat_clear_snapshot()');
            if (DB::select('SELECT 1 FROM pg_stat_activity WHERE application_name = ? AND wait_event = ?', [$raceLabel, 'advisory']) !== []) {
                $waiting = true;
                break;
            }
            usleep(100000);
        }
        check($waiting, 'Second challenge process really waits for the operator lock');
        $challengeStart->start($raceUser->id, 'operator-a', $racePassword, $raceToken, $challengeSessionHash);

        return [];
    });
    stream_set_blocking($racePipes[1], false);
    stream_set_blocking($racePipes[2], false);
    $raceOutput = '';
    $raceErrors = '';
    $raceExit = null;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $raceOutput .= stream_get_contents($racePipes[1]);
        $raceErrors .= stream_get_contents($racePipes[2]);
        $state = proc_get_status($raceProcess);
        if (! $state['running']) {
            $raceExit = $state['exitcode'];
            $raceOutput .= stream_get_contents($racePipes[1]);
            $raceErrors .= stream_get_contents($racePipes[2]);
            break;
        }
        usleep(100000);
    }
    check($raceExit === 0 && $raceErrors === '' && str_contains($raceOutput, 'MFA challenge replay denied after real lock wait'), 'Competing session cannot consume the same grant or create another challenge');
    check(DB::table('apollo_identity_mfa_recovery_challenges')->where('user_id', $raceUser->id)->count() === 1, 'Concurrency commits one challenge, never two');
    check(DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $raceUser->id)->value('consumed_at') !== null, 'Concurrency has an actual successful consumption');
} finally {
    if (is_resource($raceProcess)) {
        if (proc_get_status($raceProcess)['running']) {
            proc_terminate($raceProcess);
        }
        foreach ([$racePipes[1], $racePipes[2]] as $pipe) {
            fclose($pipe);
        }
        proc_close($raceProcess);
    }
}
