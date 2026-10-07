<?php

declare(strict_types=1);

namespace Apollo\Identity\Infrastructure;

use Apollo\Identity\Application\UserOnboardingStore;
use Apollo\Identity\Domain\AccessDenied;
use Apollo\Identity\Domain\MembershipConflict;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use RuntimeException;
use Webkul\Security\Models\User;

final readonly class PostgresUserOnboardingStore implements UserOnboardingStore
{
    public function __construct(private ConnectionInterface $database, private PasswordRecovery $recovery) {}

    public function bootstrapAllowed(string $operatorId): bool
    {
        return app()->runningInConsole() && app()->environment(['local', 'testing']) &&
            config('apollo.bootstrap_enabled') === true && config('apollo.operator_id') === $operatorId;
    }

    public function lockAndCheckInitialisation(): bool
    {
        $this->database->select('SELECT pg_advisory_xact_lock(hashtextextended(?, 0))', ['apollo.identity.first-administrator']);

        // A dedicated installation must not bootstrap a second operator into this database.
        return $this->database->table('apollo_identity_memberships')->exists();
    }

    public function previous(string $operationId, string $operatorId): ?array
    {
        $row = $this->database->table('apollo_identity_membership_changes')->where('operation_id', $operationId)->first();
        if ($row === null) {
            return null;
        }
        if ($row->operator_id !== $operatorId) {
            throw new AccessDenied;
        }
        if ($row->command_type === null || $row->command_fingerprint === null) {
            throw new MembershipConflict;
        }

        return ['kind'      => $row->command_type, 'fingerprint' => $row->command_fingerprint,
            'actor_user_id' => (int) $row->actor_user_id,
            'result'        => json_decode($row->after, true, flags: JSON_THROW_ON_ERROR)];
    }

    public function createUser(string $name, string $email): int
    {
        $this->recovery->configuration();
        if ((new User)->getConnection() !== $this->database || DB::connection() !== $this->database ||
            $this->database->transactionLevel() < 1) {
            throw new RuntimeException('Onboarding requires one canonical transaction connection.');
        }
        // Never import, reactivate or reset an existing/foreign identity by email.
        if (User::withTrashed()->whereRaw('LOWER(email) = ?', [$email])->exists()) {
            throw new MembershipConflict;
        }
        try {
            // Keep canonical observers (including the linked Partner) in the same transaction.
            // No caller-selected password or inherited global role is accepted.
            $user = User::query()->forceCreate(['name' => $name, 'email' => $email,
                'password'                             => Hash::make(Str::random(64)), 'is_active' => true, 'language' => 'es']);
        } catch (QueryException $error) {
            if (($error->errorInfo[0] ?? '') === '23505') {
                throw new MembershipConflict;
            }
            throw $error;
        }

        return (int) $user->getKey();
    }

    public function sendInitialLink(int $userId): void
    {
        $user = User::query()->findOrFail($userId);
        $this->recovery->initialLink($user);
    }

    public function recordCommand(string $operationId, string $operatorId, string $kind, string $fingerprint): void
    {
        if ($this->database->table('apollo_identity_membership_changes')->where('operation_id', $operationId)
            ->where('operator_id', $operatorId)->whereNull('command_type')
            ->update(['command_type' => $kind, 'command_fingerprint' => $fingerprint]) !== 1) {
            throw new MembershipConflict;
        }
    }
}
