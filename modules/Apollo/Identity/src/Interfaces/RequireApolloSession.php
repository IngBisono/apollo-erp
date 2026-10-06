<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Infrastructure\SessionAuthentication;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

final readonly class RequireApolloSession
{
    public function __construct(private SessionAuthentication $authentication) {}

    public function handle(Request $request, Closure $next): Response
    {
        if (! $this->authentication->valid($request)) {
            $this->authentication->logout($request);

            return response()->json(['error' => ['code' => 'unauthenticated']], 401);
        }

        return $next($request);
    }
}
