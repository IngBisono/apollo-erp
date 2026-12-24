<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\ReservationText;
use InvalidArgumentException;

/** Restores an earlier reservation revision as a new revision with its own operation fingerprint. */
final readonly class ReservationRestoreCommand
{
    public const REASON_REQUIRED = false;

    public ?string $reason;

    public static function requiresReason(): bool
    {
        return self::REASON_REQUIRED;
    }

    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public int $sourceRevision,
        ?string $reason,
    ) {
        $reason = $reason === null ? null : trim($reason);
        if (! ReservationText::isId($id) || ! ReservationText::isId($operationId)
            || $expectedRevision < 1 || $expectedRevision >= 2147483647
            || $sourceRevision < 1 || $sourceRevision >= 2147483647
            || ($reason === null && self::requiresReason())
            || ($reason !== null && (! ReservationText::isMultilineText($reason, 500)
                || preg_match('/[^\s\p{Z}\p{M}]/u', $reason) !== 1))) {
            throw new InvalidArgumentException('Invalid reservation restore command.');
        }
        $this->reason = $reason;
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            'action'            => 'restore',
            'id'                => $this->id,
            'expected_revision' => $this->expectedRevision,
            'source_revision'   => $this->sourceRevision,
            'reason'            => $this->reason,
        ], JSON_THROW_ON_ERROR));
    }
}
