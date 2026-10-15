<?php

declare(strict_types=1);

use Apollo\Identity\Application\MembershipAdministrationStore;
use Apollo\Identity\Application\OwnerMfaRecovery;
use Apollo\Identity\Domain\MfaRecoveryAuthorization;
use Apollo\Identity\Domain\OwnerMfaRecoveryActor;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Webkul\Security\Models\User;

function ownerMfaRecoveryLock(User $target, OwnerMfaRecovery $case, OwnerMfaRecoveryActor $actor): void
{
    check($actor->operatorId === 'operator-owner-test', 'Concurrency stays inside its synthetic operator');
    foreach (['replay', 'conflict'] as $mode) {
        $process = null;
        $pipes = [];
        $label = 'apollo-owner-mfa-lock-'.Str::uuid();
        $revision = (int) (DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->value('revision') ?? 0);
        $command = new MfaRecoveryAuthorization((string) Str::uuid(), $target->id, $revision,
            'Synthetic owner concurrency verification', 'SYNTHETIC-OWNER-LOCK');
        $before = DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $target->id)->count();
        try {
            // Hold only the operator lock here. The actual case subsequently locks
            // all relevant users in order; no target-first competing lock order.
            app(MembershipAdministrationStore::class)->atomic($actor->operatorId, [], function () use ($target, $case, $actor,
                $label, $mode, $revision, $command, &$process, &$pipes): array {
                $process = proc_open([PHP_BINARY, __DIR__.'/owner-mfa-recovery-lock-child.php'],
                    [['pipe', 'r'], ['pipe', 'w'], ['pipe', 'w']], $pipes, dirname(__DIR__, 2));
                check(is_resource($process), 'Owned owner MFA concurrency process started');
                fwrite($pipes[0], json_encode(['label' => $label, 'mode' => $mode, 'target' => (int) $target->id,
                    'revision'                         => $revision, 'operation' => $mode === 'replay' ? $command->operationId : (string) Str::uuid(),
                    'operator'                         => $actor->operatorId, 'installation' => $actor->installationId,
                    'principal'                        => $actor->principalId, 'reference' => $actor->ownerReference], JSON_THROW_ON_ERROR));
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
                check($waiting, 'Competing owner MFA case really waits for the canonical operator lock');
                $receipt = $case->authorize($command);
                check(! $receipt['replayed'] && $receipt['revision'] === $revision + 1 &&
                    is_string($receipt['authorization_token']), 'First owner recovery actually commits');

                return [];
            });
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
                    $output .= stream_get_contents($pipes[1]);
                    $errors .= stream_get_contents($pipes[2]);
                    break;
                }
                usleep(100000);
            }
            $expected = $mode === 'replay' ? 'Owner MFA metadata replay after real lock wait' : 'Owner MFA stale intent denied after real lock wait';
            check($exit === 0 && $errors === '' && $output === $expected, 'Concurrent owner MFA replay/conflict is finite and contains no secret');
            check(DB::table('apollo_identity_mfa_recovery_grants')->where('user_id', $target->id)->count() === $before + 1 &&
                (int) DB::table('apollo_identity_mfa_recovery_states')->where('user_id', $target->id)->value('revision') === $revision + 1,
                'Concurrency commits one epoch and one audited grant only');
        } finally {
            if (is_resource($process)) {
                if (proc_get_status($process)['running']) {
                    proc_terminate($process);
                }
                foreach ($pipes as $pipe) {
                    if (is_resource($pipe)) {
                        fclose($pipe);
                    }
                }
                proc_close($process);
            }
        }
    }
    echo "Apollo owner MFA real lock concurrency verified\n";
}
