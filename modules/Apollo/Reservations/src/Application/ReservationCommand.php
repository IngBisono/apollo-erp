<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationText;
use InvalidArgumentException;

final readonly class ReservationCommand
{
    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public ReservationHeaderInput $header,
        public ReservationRouteInput $route,
    ) {
        if (! ReservationText::isId($id) || ! ReservationText::isId($operationId)
            || $expectedRevision < 0 || $expectedRevision >= 2147483647
            || ($expectedRevision === 0 && $id !== $operationId)) {
            throw new InvalidArgumentException('Invalid reservation command.');
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            $this->id,
            $this->expectedRevision,
            $this->header->fingerprintData(),
            $this->route->fingerprintData(),
        ], JSON_THROW_ON_ERROR));
    }
}
