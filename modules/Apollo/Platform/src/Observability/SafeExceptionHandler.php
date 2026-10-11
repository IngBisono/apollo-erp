<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Illuminate\Foundation\Exceptions\Handler;
use Throwable;

final class SafeExceptionHandler extends Handler
{
    public function register(): void
    {
        $this->dontReportDuplicates();
    }

    protected function reportThrowable(Throwable $error): void
    {
        $this->reportedExceptionMap[$error] = true;
        // Exception-owned report methods and framework callbacks may serialize
        // credentials before an API response boundary can redact them.
        $this->container->make(DiagnosticWriter::class)->write('exception.reported', $error);
    }

    public function renderForConsole($output, Throwable $error): void
    {
        $output->writeln(SafeDiagnostics::encode('console.failed', $error, trace: $this->container->make(TraceContext::class)));
    }
}
