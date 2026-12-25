<?php

declare(strict_types=1);

use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;

/** Run two real connections and prove the contender reached the transaction lock. */
function postgresContender(Process $process, string $connection, callable $write, string $waitEvent = 'advisory'): string
{
    try {
        DB::transaction(function () use ($write, $process, $connection, $waitEvent): void {
            $write();
            $process->start();
            $deadline = microtime(true) + 25;
            do {
                DB::select('SELECT pg_stat_clear_snapshot()');
                $session = DB::selectOne('SELECT wait_event FROM pg_stat_activity WHERE application_name = ?', [$connection]);
                if ($session?->wait_event === $waitEvent) {
                    return;
                }
                usleep(50000);
            } while ($process->isRunning() && microtime(true) < $deadline);
            check(false, 'The independent PostgreSQL writer must reach the '.$waitEvent.' transaction lock: '.$connection.' '
                .($process->isRunning() ? 'waits for '.($session?->wait_event ?? 'nothing') : 'ended with '.$process->getOutput().$process->getErrorOutput()));
        });
        $process->wait();
        check($process->isSuccessful() && $process->getErrorOutput() === '', 'Concurrent writer failed');

        return $process->getOutput();
    } finally {
        if ($process->isRunning()) {
            $process->stop();
        }
    }
}
