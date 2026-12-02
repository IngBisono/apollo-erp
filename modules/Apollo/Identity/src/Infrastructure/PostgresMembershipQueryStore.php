<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\MembershipQueries;
use Apollo\Identity\Application\MembershipQueryStore;
use DateTimeImmutable;
use DateTimeZone;
use Illuminate\Database\ConnectionInterface;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class PostgresMembershipQueryStore implements MembershipQueryStore
{
    public function __construct(private ConnectionInterface $database) {}

    public function directory(string $operatorId, ?string $branchId, int $page, bool $technical = false): array
    {
        if ((new User)->getConnection() !== $this->database) {
            throw new RuntimeException('Identity users and membership queries must share the connection.');
        }
        // Use the canonical user model's soft-delete scope, never serialize the model itself.
        $query = User::query()->toBase()->join('apollo_identity_memberships as m', 'm.user_id', '=', 'users.id')
            ->where('m.operator_id', $operatorId)->where('m.profile', $technical ? '=' : '!=', 'technical-support');
        if ($branchId !== null) {
            $query->where('m.branch_id', $branchId);
        }
        $rows = $query->select(['m.*', 'users.name as identity_name', 'users.email as identity_email', 'users.is_active as identity_active'])
            ->orderBy('m.id')->offset(($page - 1) * MembershipQueries::PAGE_SIZE)->limit(MembershipQueries::PAGE_SIZE + 1)
            ->get()->all();
        $more = count($rows) > MembershipQueries::PAGE_SIZE;
        $data = [];
        foreach (array_slice($rows, 0, MembershipQueries::PAGE_SIZE) as $row) {
            $membership = MembershipRecord::hydrate($row);
            if ($membership !== null) {
                $data[] = [...$membership->snapshot(), 'user' => ['name' => $row->identity_name,
                    'email'                                              => $row->identity_email, 'active' => (bool) $row->identity_active]];
            }
        }

        return ['data' => $data, 'page' => $page, 'has_more' => $more];
    }

    public function history(string $operatorId, ?string $branchId, string $membershipId, int $page, bool $technical = false): ?array
    {
        $target = $this->database->table('apollo_identity_memberships')->where('operator_id', $operatorId)->where('id', $membershipId);
        $target->where('profile', $technical ? '=' : '!=', 'technical-support');
        if ($branchId !== null) {
            $target->where('branch_id', $branchId);
        }
        if (! $target->exists()) {
            return null;
        }
        $query = $this->database->table('apollo_identity_membership_changes')
            ->where('operator_id', $operatorId)->where('membership_id', $membershipId);
        if ($branchId !== null) {
            // Moving a membership into a branch does not disclose its older, wider history.
            $query->whereRaw('("before" IS NULL OR "before"->>\'branch_id\' = ?)', [$branchId])
                ->whereRaw('"after"->>\'branch_id\' = ?', [$branchId]);
        }
        $rows = $query->select(['operation_id', 'actor_user_id', 'actor_membership_id', 'reason', 'before', 'after', 'occurred_at'])
            ->orderByRaw('CAST("after"->>\'revision\' AS INTEGER) DESC')->orderByDesc('occurred_at')->orderByDesc('operation_id')
            ->offset(($page - 1) * MembershipQueries::PAGE_SIZE)
            ->limit(MembershipQueries::PAGE_SIZE + 1)->get()->all();
        $data = array_map(fn (object $row): array => ['operation_id' => $row->operation_id,
            'actor_user_id'                                          => (int) $row->actor_user_id, 'actor_membership_id' => $row->actor_membership_id,
            'reason'                                                 => $row->reason, 'before' => $row->before === null ? null : $this->snapshot($row->before),
            'after'                                                  => $this->snapshot($row->after), 'occurred_at' => (new DateTimeImmutable($row->occurred_at))
                ->setTimezone(new DateTimeZone('UTC'))->format('c')], array_slice($rows, 0, MembershipQueries::PAGE_SIZE));

        return ['data' => $data, 'page' => $page, 'has_more' => count($rows) > MembershipQueries::PAGE_SIZE];
    }

    /** @return array<string, mixed> */
    private function snapshot(string $json): array
    {
        return array_intersect_key(json_decode($json, true, flags: JSON_THROW_ON_ERROR), array_flip([
            'id', 'user_id', 'operator_id', 'branch_id', 'profile', 'package_version', 'additional_package',
            'active', 'starts_at', 'ends_at', 'revision', 'support_ticket',
        ]));
    }
}
