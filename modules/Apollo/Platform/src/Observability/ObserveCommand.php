<?php

declare(strict_types=1);

namespace Apollo\Platform\Observability;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Throwable;

final class ObserveCommand extends Command
{
    protected $signature = 'apollo:observe {--evaluate : Record a local alert transition}';

    protected $description = 'Read private deployment health and bounded telemetry.';

    public function handle(ObservationStore $store, TraceContext $trace, DiagnosticRetention $retention): int
    {
        $healthy = true;
        try {
            DB::select('SELECT 1');
            if (! $retention->prune()) {
                throw new \RuntimeException('Observation retention unavailable.');
            }
            $observation = $store->observe((bool) $this->option('evaluate'));
            $metrics = $observation['metrics'];
            $transition = $observation['transition'];
        } catch (Throwable) {
            $healthy = false;
            $metrics = null;
            $transition = [];
        }
        $this->line(json_encode(['schema_version' => 1, 'event' => 'observation.health',
            ...$trace->fields(), 'status'         => $healthy ? 'healthy' : 'degraded',
            'metrics'                             => $metrics, 'transition' => $transition], JSON_THROW_ON_ERROR));

        return $healthy ? self::SUCCESS : self::FAILURE;
    }
}
