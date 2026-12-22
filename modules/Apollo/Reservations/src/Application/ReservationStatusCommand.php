<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use InvalidArgumentException;

/** Suspends or cancels a reservation. Reactivation carries new data and uses ReservationCommand. */
final readonly class ReservationStatusCommand
{
    public ?string $reason;

    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public ReservationStatus $target,
        ?string $reason,
    ) {
        $reason = $reason === null ? null : trim($reason);
        if (! ReservationText::isId($id) || ! ReservationText::isId($operationId)
            || $expectedRevision < 1 || $expectedRevision >= 2147483647
            || $target === ReservationStatus::Active
            || ($reason === null && $target === ReservationStatus::Cancelled)
            || ($reason !== null && (! ReservationText::isMultilineText($reason, 500)
                || preg_match('/[^\s\p{Z}\p{M}]/u', $reason) !== 1))) {
            throw new InvalidArgumentException('Invalid reservation status command.');
        }
        $this->reason = $reason;
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            'action'            => $this->target->value,
            'id'                => $this->id,
            'expected_revision' => $this->expectedRevision,
            'reason'            => $this->reason,
        ], JSON_THROW_ON_ERROR));
    }
}
