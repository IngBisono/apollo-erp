<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

/** The accounting day in America/Santo_Domingo, whatever the zone of the original instant. */
final readonly class BusinessDate
{
    public const TIMEZONE = 'America/Santo_Domingo';

    private function __construct(public string $value) {}

    public static function on(string $date): self
    {
        $parsed = preg_match('/^[2-9][0-9]{3}-[0-9]{2}-[0-9]{2}$/D', $date) === 1
            ? DateTimeImmutable::createFromFormat('!Y-m-d', $date, new DateTimeZone('UTC')) : false;
        if ($parsed === false || $parsed->format('Y-m-d') !== $date) {
            throw new InvalidArgumentException('Invalid business date.');
        }

        return new self($date);
    }

    public static function at(DateTimeImmutable $instant): self
    {
        return self::on($instant->setTimezone(new DateTimeZone(self::TIMEZONE))->format('Y-m-d'));
    }

    /** This day, or the given one when it is later. */
    public function orLater(string $date): self
    {
        return $this->value < $date ? self::on($date) : $this;
    }

    public function year(): string
    {
        return substr($this->value, 0, 4);
    }

    public function addDays(int $days): self
    {
        if ($days < 0) {
            throw new InvalidArgumentException('Days must be non-negative.');
        }

        return self::on((new DateTimeImmutable($this->value, new DateTimeZone('UTC')))->modify("+{$days} days")->format('Y-m-d'));
    }
}
