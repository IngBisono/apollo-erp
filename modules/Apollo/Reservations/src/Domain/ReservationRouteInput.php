<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

final readonly class ReservationRouteInput
{
    public const MODES = ['private', 'shared'];

    public string $businessDate;

    public function __construct(
        public string $originId,
        public string $destinationId,
        public DateTimeImmutable $scheduledAt,
        public string $mode,
        public ?string $flight,
        public RateChoice $rateChoice,
    ) {
        if (! ReservationText::isId($originId) || ! ReservationText::isId($destinationId)
            || ! in_array($mode, self::MODES, true)
            || ($flight !== null && ! ReservationText::isVisibleLine($flight, 20))) {
            throw new InvalidArgumentException('Invalid transfer route.');
        }
        $this->businessDate = ReservationText::businessDate($scheduledAt);
    }

    /** @return array<string, mixed> */
    public function fingerprintData(): array
    {
        return [
            'origin_id'      => $this->originId,
            'destination_id' => $this->destinationId,
            'scheduled_at'   => $this->scheduledAt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.uP'),
            'mode'           => $this->mode,
            'flight'         => $this->flight,
            'rate'           => $this->rateChoice->fingerprintData(),
        ];
    }
}
