<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Closure;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;
use Throwable;

final class SessionBoundary
{
    public function handle(Request $request, Closure $next): Response
    {
        $origin = $request->header('Origin');
        if (config('session.driver') !== 'database' || ! in_array(config('cache.default'), ['database', 'redis'], true)) {
            $response = response()->json(['error' => ['code' => 'session_unavailable']], 503);
        } elseif ($origin !== null && $origin !== config('apollo.frontend_origin')) {
            $response = response()->json(['error' => ['code' => 'origin_denied']], 403);
        } else {
            try {
                $response = $next($request);
            } catch (Throwable $error) {
                $response = app(ExceptionHandler::class)->render($request, $error);
                if ($response->getStatusCode() >= 500) {
                    logger()->error('apollo.session.failure', ['type' => $error::class,
                        'location'                                    => basename($error->getFile()).':'.$error->getLine()]);
                    $response = response()->json(['error' => ['code' => 'server_error']], 500);
                }
            }
        }
        // Laravel's routing pipeline may render an exception before this boundary
        // sees it. Never return an upstream debug payload, even outside production.
        if ($response->getStatusCode() >= 500) {
            $response = response()->json(['error' => ['code' => 'server_error']], $response->getStatusCode());
        }
        $response->headers->set('Cache-Control', 'no-store, private');
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('Referrer-Policy', 'no-referrer');
        $response->headers->set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");

        return $response;
    }
}
