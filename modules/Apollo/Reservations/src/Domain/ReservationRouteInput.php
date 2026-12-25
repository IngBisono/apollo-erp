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
        public ?string $id = null,
        public ?string $leadName = null,
        public ?int $adults = null,
        public ?int $children = null,
        public ?int $infants = null,
        public ?DateTimeImmutable $flightDepartureAt = null,
        public bool $hasFlightDeparture = true,
    ) {
        if (! ReservationText::isId($originId) || ! ReservationText::isId($destinationId)
            || $originId === $destinationId
            || ($id !== null && ! ReservationText::isId($id))
            || ($leadName !== null && ! ReservationText::isVisibleLine($leadName, 160))
            || ! in_array($mode, self::MODES, true)
            || ($flight !== null && ! ReservationText::isVisibleLine($flight, 20))) {
            throw new InvalidArgumentException('Invalid transfer route.');
        }
        $counts = array_filter([$adults, $children, $infants], static fn (?int $count): bool => $count !== null);
        if ($counts !== [] && (count($counts) !== 3 || min($counts) < 0 || max($counts) > 999 || array_sum($counts) < 1)) {
            throw new InvalidArgumentException('Route passenger overrides require three valid counts and at least one traveler.');
        }
        $businessDate = ReservationText::businessDate($scheduledAt);
        if (! ReservationText::isDate($businessDate) || preg_match('/^20[0-9]{2}-[0-9]{2}-[0-9]{2}$/D', $businessDate) !== 1) {
            throw new InvalidArgumentException('Transfer route business date must be between 2000-01-01 and 2099-12-31.');
        }
        if ($flightDepartureAt !== null
            && ($flightDepartureAt < $scheduledAt || ReservationText::businessDate($flightDepartureAt) > '2099-12-31')) {
            throw new InvalidArgumentException('A flight cannot depart before its pickup.');
        }
        $this->businessDate = $businessDate;
    }

    /** @return array{lead_name: ?string, adults: ?int, children: ?int, infants: ?int} */
    public function overrides(): array
    {
        return ['lead_name' => $this->leadName, 'adults' => $this->adults, 'children' => $this->children, 'infants' => $this->infants];
    }

    /** @return array<string, mixed> */
    public function fingerprintData(): array
    {
        return [
            'origin_id'      => $this->originId,
            'destination_id' => $this->destinationId,
            'scheduled_at'   => self::utc($this->scheduledAt),
            'mode'           => $this->mode,
            'flight'         => $this->flight,
            'rate'           => $this->rateChoice->fingerprintData(),
            'id'             => $this->id,
            ...$this->overrides(),
            // Left out when empty so requests recorded before this field keep their fingerprint.
            ...($this->flightDepartureAt === null ? [] : ['flight_departure_at' => self::utc($this->flightDepartureAt)]),
        ];
    }

    public static function utc(DateTimeImmutable $instant): string
    {
        return $instant->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.uP');
    }
}
