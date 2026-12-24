<?php

declare(strict_types=1);

namespace Apollo\Identity\Interfaces;

use Apollo\Identity\Application\IdentityAccess;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Identity\Domain\Capability;
use DateTimeImmutable;
use Illuminate\Http\Request;

final readonly class SessionOperatorAccess implements OperatorAccess
{
    public function __construct(private Request $request, private IdentityAccess $access) {}

    public function authorizeAny(array $capabilities): AuthorizedActor
    {
        $userId = (int) $this->request->user('web')?->getAuthIdentifier();
        $operatorId = config('apollo.operator_id');
        $memberships = $this->request->headers->all('X-Apollo-Membership');
        $membershipId = $memberships[0] ?? '';
        if ($userId < 1 || ! is_string($operatorId) || ! preg_match('/^[a-z0-9][a-z0-9-]{2,63}$/D', $operatorId) ||
            count($memberships) !== 1 || ! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $membershipId)) {
            throw new AccessDenied;
        }

        $membership = $this->access->authorizeOperator($userId, $operatorId, $membershipId,
            array_map(Capability::from(...), $capabilities), new DateTimeImmutable);

        return new AuthorizedActor(
            $membership->userId,
            $membership->id,
            $membership->operatorId,
            $membership->branchId,
            array_map(static fn (Capability $capability): string => $capability->value, $membership->capabilities()),
        );
    }
}
