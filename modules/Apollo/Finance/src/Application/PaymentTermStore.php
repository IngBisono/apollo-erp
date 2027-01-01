<?php

declare(strict_types=1);

namespace Apollo\Finance\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/**
 * Append-only revisions of the payment terms of each operator.
 *
 * @phpstan-type Terms array{revision: int, default_days: ?int, agencies: list<array{agency_id: string, days: int}>, saved_at: string}
 */
interface PaymentTermStore
{
    /**
     * @template T
     *
     * @param  callable(): T  $work
     * @return T
     */
    public function atomic(string $operator, callable $work): mixed;

    /** Shared lock for invoice issue so it never reads a stale term while another transaction commits a change. */
    public function hold(string $operator): void;

    /** @return Terms|null */
    public function current(string $operator): ?array;

    /** @return array{settings: Terms, fingerprint: string, actor_user_id: int, actor_membership_id: string}|null */
    public function saved(string $operator, string $operationId): ?array;

    /** @return Terms */
    public function add(AuthorizedActor $actor, PaymentTermsCommand $command): array;

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(string $operator, int $page): array;
}
