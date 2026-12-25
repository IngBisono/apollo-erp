<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Reservations\Domain\VoucherBrand;

/**
 * Append-only revisions of the voucher settings of each operator.
 *
 * @phpstan-type Settings array{revision: int, brand: VoucherBrand, logo: ?string, saved_at: string}
 */
interface VoucherSettingsStore
{
    /** @return Settings|null */
    public function current(string $operator): ?array;

    /** @return array{settings: Settings, fingerprint: string, actor_user_id: int, actor_membership_id: string}|null */
    public function saved(string $operator, string $operationId): ?array;

    /** @param ?string $logo PNG bytes @return Settings */
    public function add(AuthorizedActor $actor, VoucherSettingsCommand $command, ?string $logo): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, int $page): array;
}
