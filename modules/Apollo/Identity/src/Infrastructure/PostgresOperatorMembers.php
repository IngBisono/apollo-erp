<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Contracts\OperatorMembers;
use Apollo\Identity\Domain\WorkProfile;
use DateTimeImmutable;
use Illuminate\Database\ConnectionInterface;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class PostgresOperatorMembers implements OperatorMembers
{
    public function __construct(private ConnectionInterface $database) {}

    public function list(string $operator): array
    {
        if ((new User)->getConnection() !== $this->database) {
            throw new RuntimeException('Identity users and member queries must share the connection.');
        }

        $now = new DateTimeImmutable;
        $rows = User::query()
            ->applyScopes()
            ->toBase()
            ->join('apollo_identity_memberships as m', 'm.user_id', '=', 'users.id')
            ->where('users.is_active', true)
            ->where('m.operator_id', $operator)
            ->where('m.profile', '!=', WorkProfile::TechnicalSupport->value)
            ->where('m.active', true)
            ->select(['m.*', 'users.name as member_name'])
            ->orderByRaw('lower(users.name) ASC')
            ->orderBy('users.id')
            ->get();

        $members = [];
        $seen = [];
        foreach ($rows as $row) {
            $membership = MembershipRecord::hydrate($row);
            if ($membership === null || $membership->profile === WorkProfile::TechnicalSupport
                || ! $membership->isCurrent($now) || $membership->capabilities() === []) {
                continue;
            }
            if (isset($seen[$membership->userId])) {
                continue;
            }
            $seen[$membership->userId] = true;
            $members[] = ['id' => $membership->userId, 'name' => (string) $row->member_name];
        }

        return $members;
    }

    public function isActive(string $operator, int $userId): bool
    {
        if ($userId < 1) {
            return false;
        }
        if ((new User)->getConnection() !== $this->database) {
            throw new RuntimeException('Identity users and member queries must share the connection.');
        }

        $now = new DateTimeImmutable;
        $rows = User::query()
            ->applyScopes()
            ->toBase()
            ->join('apollo_identity_memberships as m', 'm.user_id', '=', 'users.id')
            ->where('users.id', $userId)
            ->where('users.is_active', true)
            ->where('m.operator_id', $operator)
            ->where('m.profile', '!=', WorkProfile::TechnicalSupport->value)
            ->where('m.active', true)
            ->select(['m.*'])
            ->get();

        foreach ($rows as $row) {
            $membership = MembershipRecord::hydrate($row);
            if ($membership !== null && $membership->profile !== WorkProfile::TechnicalSupport
                && $membership->isCurrent($now) && $membership->capabilities() !== []) {
                return true;
            }
        }

        return false;
    }
}
