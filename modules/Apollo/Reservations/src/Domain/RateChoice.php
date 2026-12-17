<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

use InvalidArgumentException;

final readonly class RateChoice
{
    public const CHOICES = ['authorized', 'pending', 'keep'];

    private function __construct(
        public string $choice,
        public ?string $id = null,
        public ?int $revision = null,
    ) {}

    public static function authorized(string $id, int $revision): self
    {
        if (! ReservationText::isId($id) || $revision < 1 || $revision > 2147483647) {
            throw new InvalidArgumentException('Invalid authorized rate choice.');
        }

        return new self('authorized', $id, $revision);
    }

    public static function pending(): self
    {
        return new self('pending');
    }

    public static function keep(): self
    {
        return new self('keep');
    }

    /** @return array{choice: string, id?: string, revision?: int} */
    public function fingerprintData(): array
    {
        return $this->choice === 'authorized'
            ? ['choice' => 'authorized', 'id' => (string) $this->id, 'revision' => (int) $this->revision]
            : ['choice' => $this->choice];
    }
}
