<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Illuminate\Contracts\Queue\Job;
use Illuminate\Queue\Console\WorkCommand;
use Illuminate\Queue\Events\WorkerStopping;
use Throwable;

final class SafeWorkCommand extends WorkCommand
{
    protected function outputUsingJson(): bool
    {
        // The upstream CLI startup banner interpolates queue names. Use the
        // structured path even when --json was not requested.
        return true;
    }

    protected function writeOutput(Job $job, $status, ?Throwable $exception = null): void
    {
        // Both JSON and CLI modes must avoid raw names, queues and messages.
        $outcome = in_array($status, ['starting', 'success', 'released_after_exception', 'failed'], true) ? $status : 'failed';
        $line = $this->laravel->make(DiagnosticWriter::class)->record('queue.attempt', $exception, $outcome);
        if (! $this->output->isQuiet() && ! $this->output->isSilent()) {
            $this->output->writeln($line);
        }
    }

    protected function writeQueueStatus($connection, $queue, $status): void
    {
        if (! $this->output->isQuiet() && ! $this->output->isSilent()) {
            $this->output->writeln($status === 'paused' ? 'Apollo queue paused.' : 'Apollo queue resumed.');
        }
    }

    protected function writeStopReason(WorkerStopping $event): void
    {
        if (! $this->output->isQuiet() && ! $this->output->isSilent()) {
            $this->output->writeln('Apollo worker stopped.');
        }
    }
}
