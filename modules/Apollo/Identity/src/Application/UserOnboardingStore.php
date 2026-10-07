<?php

declare(strict_types=1);

namespace Apollo\Identity\Application;

interface UserOnboardingStore
{
    public function bootstrapAllowed(string $operatorId): bool;

    public function lockAndCheckInitialisation(): bool;

    /** @return array{kind: string, fingerprint: string, actor_user_id: int, result: array<string, mixed>}|null */
    public function previous(string $operationId, string $operatorId): ?array;

    public function createUser(string $name, string $email): int;

    public function sendInitialLink(int $userId): void;

    public function recordCommand(string $operationId, string $operatorId, string $kind, string $fingerprint): void;
}
