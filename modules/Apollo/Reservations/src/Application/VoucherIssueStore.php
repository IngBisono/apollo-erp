<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Identity\Contracts\AuthorizedActor;

/**
 * Append-only record of issued vouchers.
 *
 * @phpstan-type Issue array{id: string, reservation_id: string, revision: int, actor_user_id: int, actor_membership_id: string, issued_at: string}
 */
interface VoucherIssueStore
{
    /** Serializes issuing with edits of the same reservation until the transaction ends. */
    public function lockReservation(string $operator, string $reservationId): void;

    /** @return Issue|null */
    public function find(string $operator, string $id): ?array;

    /** @return Issue|null */
    public function sameContent(string $operator, string $reservationId, string $fingerprint): ?array;

    /** @param array<string, mixed> $content @return Issue */
    public function add(AuthorizedActor $actor, VoucherIssueCommand $command, string $fingerprint, array $content, string $pdf): array;

    public function pdf(string $operator, string $id): string;
}
