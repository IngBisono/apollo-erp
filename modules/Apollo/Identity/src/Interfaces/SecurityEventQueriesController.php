<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\SecurityEventQueries;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

final readonly class SecurityEventQueriesController
{
    public function __construct(private SecurityEventQueries $queries) {}

    public function index(Request $request): JsonResponse
    {
        $query = $request->query();
        $page = array_key_exists('page', $query) ? $query['page'] : '1';
        if (array_diff(array_keys($query), ['page']) !== [] || ! is_string($page) ||
            ! preg_match('/^[1-9][0-9]{0,3}$/D', $page) || (int) $page > SecurityEventQueries::MAX_PAGE) {
            throw ValidationException::withMessages(['query' => 'Parámetros no válidos.']);
        }
        try {
            $operatorId = config('apollo.operator_id');
            $membershipId = $request->header('X-Apollo-Membership');
            if (! is_string($operatorId) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
                ! is_string($membershipId) || ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $membershipId)) {
                throw new AccessDenied;
            }
            $result = $this->queries->read((int) $request->user('web')->getAuthIdentifier(), $operatorId, $membershipId, (int) $page);

            return response()->json($result)->header('Cache-Control', 'no-store');
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403)->header('Cache-Control', 'no-store');
        }
    }
}
