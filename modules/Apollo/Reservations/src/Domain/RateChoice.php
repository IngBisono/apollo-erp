<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use Apollo\Rates\Contracts\ExcursionRateQuote;
use InvalidArgumentException;

final readonly class RateChoice
{
    public const CHOICES = ['authorized', 'pending', 'keep'];

    /** One unit per passenger of the largest reservation. */
    public const MAX_UNITS = ExcursionRateQuote::MAX_UNITS;

    private function __construct(
        public string $choice,
        public ?string $id = null,
        public ?int $revision = null,
        public ?int $units = null,
    ) {}

    /** @param ?int $units Units to charge in an excursion unit rate. Null takes the fewest that carry every passenger. */
    public static function authorized(string $id, int $revision, ?int $units = null): self
    {
        if (! ReservationText::isId($id) || $revision < 1 || $revision > 2147483647
            || ($units !== null && ($units < 1 || $units > self::MAX_UNITS))) {
            throw new InvalidArgumentException('Invalid authorized rate choice.');
        }

        return new self('authorized', $id, $revision, $units);
    }

    public static function pending(): self
    {
        return new self('pending');
    }

    public static function keep(): self
    {
        return new self('keep');
    }

    /** @return array{choice: string, id?: string, revision?: int, units?: int} */
    public function fingerprintData(): array
    {
        return $this->choice === 'authorized'
            ? ['choice' => 'authorized', 'id' => (string) $this->id, 'revision' => (int) $this->revision,
                ...($this->units === null ? [] : ['units' => $this->units])]
            : ['choice' => $this->choice];
    }
}
