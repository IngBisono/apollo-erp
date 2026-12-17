<?php

declare(strict_types=1);

namespace Apollo\Catalog\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

final readonly class ZoneAssignment
{
    public function __construct(public string $zoneId, public string $startsOn, public ?string $endsOn)
    {
        foreach (array_filter([$startsOn, $endsOn], fn (?string $date): bool => $date !== null) as $date) {
            $parsed = preg_match('/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/D', $date)
                ? DateTimeImmutable::createFromFormat('!Y-m-d', $date) : false;
            if ($parsed === false || str_starts_with($date, '0000-') || $parsed->format('Y-m-d') !== $date) {
                throw new InvalidArgumentException('Invalid assignment date.');
            }
        }
        if ($endsOn !== null && $endsOn <= $startsOn) {
            throw new InvalidArgumentException('The end must follow the start.');
        }
    }

    public function closes(self $previous): bool
    {
        if ($this->startsOn < $previous->startsOn) {
            throw new CatalogConflict;
        }

        return $this->startsOn > $previous->startsOn && ($previous->endsOn === null || $previous->endsOn > $this->startsOn);
    }

    /** @return array{zone_id: string, starts_on: string, ends_on: ?string} */
    public function snapshot(): array
    {
        return ['zone_id' => $this->zoneId, 'starts_on' => $this->startsOn, 'ends_on' => $this->endsOn];
    }

    /** @param array{zone_id: string, starts_on: string, ends_on: ?string} $data */
    public static function fromArray(array $data): self
    {
        return new self($data['zone_id'], $data['starts_on'], $data['ends_on']);
    }
}
