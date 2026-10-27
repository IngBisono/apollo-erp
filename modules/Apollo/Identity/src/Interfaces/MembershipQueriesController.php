<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\MembershipQueries;
use Apollo\Identity\Domain\AccessDenied;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\ValidationException;

final readonly class MembershipQueriesController
{
    public function __construct(private MembershipQueries $queries) {}

    public function directory(Request $request): JsonResponse
    {
        return $this->read($request, null);
    }

    public function history(Request $request, string $membership): JsonResponse
    {
        return $this->read($request, $membership);
    }

    public function supportDirectory(Request $request): JsonResponse
    {
        return $this->read($request, null, true);
    }

    public function supportHistory(Request $request, string $membership): JsonResponse
    {
        return $this->read($request, $membership, true);
    }

    private function read(Request $request, ?string $targetId, bool $technical = false): JsonResponse
    {
        $query = $request->query();
        if (array_diff(array_keys($query), ['page']) !== []) {
            throw ValidationException::withMessages(['query' => 'Parámetros no admitidos.']);
        }
        // Laravel converts empty strings to null; null must not mean an absent page.
        $page = array_key_exists('page', $query) ? $query['page'] : '1';
        if (! is_string($page) || ! preg_match('/^[1-9][0-9]{0,3}$/D', $page) || (int) $page > MembershipQueries::MAX_PAGE) {
            throw ValidationException::withMessages(['page' => 'Página no válida.']);
        }
        try {
            $operatorId = config('apollo.operator_id');
            $actorId = $request->header('X-Apollo-Membership');
            $uuid = '/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D';
            if (! is_string($operatorId) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
                ! is_string($actorId) || ! preg_match($uuid, $actorId) || ($targetId !== null && ! preg_match($uuid, $targetId))) {
                throw new AccessDenied;
            }
            $userId = (int) $request->user('web')->getAuthIdentifier();
            $result = $targetId === null
                ? $this->queries->directory($userId, $operatorId, $actorId, (int) $page, $technical)
                : $this->queries->history($userId, $operatorId, $actorId, $targetId, (int) $page, $technical);

            return response()->json($result)->header('Cache-Control', 'no-store');
        } catch (AccessDenied) {
            return response()->json(['error' => ['code' => 'access_denied']], 403)->header('Cache-Control', 'no-store');
        }
    }
}
