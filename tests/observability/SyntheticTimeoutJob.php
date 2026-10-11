<?php

declare(strict_types=1);

namespace Apollo\Testing;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Support\Facades\DB;
use RuntimeException;

final class SyntheticTimeoutJob implements ShouldBeEncrypted, ShouldQueue
{
    use InteractsWithQueue, Queueable;

    public function __construct(public string $secret, public string $control, public int $tries, public bool $slowFirst = true) {}

    public function handle(): void
    {
        if ($this->slowFirst && $this->job->attempts() === 1) {
            sleep(5);
            // Reaching this line means the real one-second deadline failed.
            throw new RuntimeException($this->secret);
        }
        DB::table('apollo_timeout_controls')->insert(['control' => $this->control, 'attempt' => $this->job->attempts()]);
    }
}
