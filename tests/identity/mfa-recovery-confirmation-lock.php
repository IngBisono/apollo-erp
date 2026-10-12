<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Filament\Auth\MultiFactor\App\AppAuthentication;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

[$confirmRaceUser, $confirmRaceChallenge, $confirmRaceSession] = confirmationTarget();
$confirmRaceCode = AppAuthentication::make()->getCurrentCode($confirmRaceUser, Crypt::decryptString($confirmRaceChallenge->encryptedSecret));
$confirmRaceProcess = null;
$confirmRacePipes = [];
$confirmRaceLabel = 'apollo-mfa-confirm-'.Str::uuid();
try {
    app(MembershipAdministrationStore::class)->atomic('operator-a', [$confirmRaceUser->id], function () use ($confirmRaceUser, $confirmRaceChallenge,
        $confirmRaceSession, $confirmRaceCode, $confirmRaceLabel, $confirmRecovery, $root, &$confirmRaceProcess, &$confirmRacePipes): array {
        $confirmRaceProcess = proc_open([PHP_BINARY, __DIR__.'/mfa-recovery-confirmation-lock-child.php'],
            [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $confirmRacePipes, $root);
        check(is_resource($confirmRaceProcess), 'Owned confirmation concurrency process started');
        fwrite($confirmRacePipes[0], json_encode(['label' => $confirmRaceLabel, 'target' => $confirmRaceUser->id,
            'challenge'                                   => $confirmRaceChallenge->id, 'session_hash' => $confirmRaceSession, 'code' => $confirmRaceCode], JSON_THROW_ON_ERROR));
        fclose($confirmRacePipes[0]);
        $waiting = false;
        for ($attempt = 0; $attempt < 100; $attempt++) {
            DB::select('SELECT pg_stat_clear_snapshot()');
            if (DB::select('SELECT 1 FROM pg_stat_activity WHERE application_name = ? AND wait_event = ?', [$confirmRaceLabel, 'advisory']) !== []) {
                $waiting = true;
                break;
            }
            usleep(100000);
        }
        check($waiting, 'Second confirmation process really waits for the shared operator lock');
        $result = $confirmRecovery->confirm($confirmRaceUser->id, 'operator-a', $confirmRaceChallenge->id, $confirmRaceSession, $confirmRaceCode);
        check(count($result['recovery_codes']) === 8, 'Race includes an actual successful TOTP confirmation');

        return [];
    });
    stream_set_blocking($confirmRacePipes[1], false);
    stream_set_blocking($confirmRacePipes[2], false);
    $confirmRaceOutput = '';
    $confirmRaceErrors = '';
    $confirmRaceExit = null;
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $confirmRaceOutput .= stream_get_contents($confirmRacePipes[1]);
        $confirmRaceErrors .= stream_get_contents($confirmRacePipes[2]);
        $state = proc_get_status($confirmRaceProcess);
        if (! $state['running']) {
            $confirmRaceExit = $state['exitcode'];
            $confirmRaceOutput .= stream_get_contents($confirmRacePipes[1]);
            $confirmRaceErrors .= stream_get_contents($confirmRacePipes[2]);
            break;
        }
        usleep(100000);
    }
    check($confirmRaceExit === 0 && $confirmRaceErrors === '' && str_contains($confirmRaceOutput, 'MFA confirmation replay denied after real lock wait'), 'Concurrent confirmation cannot return a second code set');
    check(DB::table('apollo_identity_security_events')->where('user_id', $confirmRaceUser->id)->where('event', 'mfa_recovered')->count() === 1, 'Concurrency commits one recovery event');
    check(DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $confirmRaceUser->id)->value('revision') === 2, 'Concurrency advances the epoch once');
} finally {
    if (is_resource($confirmRaceProcess)) {
        if (proc_get_status($confirmRaceProcess)['running']) {
            proc_terminate($confirmRaceProcess);
        }
        foreach ([$confirmRacePipes[1], $confirmRacePipes[2]] as $pipe) {
            fclose($pipe);
        }
        proc_close($confirmRaceProcess);
    }
}
