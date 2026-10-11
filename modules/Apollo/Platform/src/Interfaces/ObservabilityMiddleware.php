<?php

declare(strict_types=1);

namespace Apollo\Platform\Interfaces;

use Apollo\Platform\Observability\DiagnosticWriter;
use Apollo\Platform\Observability\ObservationStore;
use Apollo\Platform\Observability\RedMetrics;
use Apollo\Platform\Observability\TraceContext;
use Closure;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

final class ObservabilityMiddleware
{
    public function __construct(private TraceContext $trace, private ObservationStore $store,
        private DiagnosticWriter $writer, private ExceptionHandler $handler) {}

    public function handle(Request $request, Closure $next): Response
    {
        if (! $request->is('api/apollo/v1/*')) {
            return $next($request);
        }
        $this->trace->start('api');
        $start = hrtime(true);
        $status = 500;
        try {
            $response = $next($request);
            $status = $response->getStatusCode();
            $response->headers->set('X-Apollo-Trace', $this->trace->fields()['trace_id']);
            $this->writer->write('api.completed', outcome: $status >= 500 ? 'failed' : 'success');

            return $response;
        } catch (Throwable $error) {
            $this->handler->report($error);
            // The inner API boundary/framework renderer remains responsible for
            // finite public bodies. Do not serialize the thrown object here.
            // The exception report owns the category; completion keeps its
            // seven-field schema on both returned and thrown failures.
            $this->writer->write('api.completed', outcome: 'failed');
            throw $error;
        } finally {
            if (! $this->store->record(RedMetrics::route($request->path(), $request->method()), $status, (hrtime(true) - $start) / 1000000)) {
                $this->writer->write('observation.degraded', outcome: 'failed');
            }
            $this->trace->start('cli');
        }
    }
}
