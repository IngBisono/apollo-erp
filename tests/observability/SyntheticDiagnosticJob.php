<?php

declare(strict_types=1);

namespace Apollo\Testing;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Support\Facades\DB;

final class SyntheticDiagnosticJob implements ShouldBeEncrypted, ShouldQueue
{
    use Queueable;

    public function __construct(public string $secret, public bool $fail = true) {}

    public function handle(): void
    {
        if ($this->fail) {
            DB::select('SELECT CAST(? AS integer)', [$this->secret]);
        } else {
            DB::table('apollo_observation_controls')->insert(['completed' => true]);
        }
    }
}
