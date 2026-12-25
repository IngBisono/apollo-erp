<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use DateTimeImmutable;
use DateTimeZone;
use InvalidArgumentException;

/** Billing period of the agencies: from the 1st to the 15th and from the 16th to the end of the month. */
final readonly class Fortnight
{
    public const START = '[2-9][0-9]{3}-(?:0[1-9]|1[0-2])-(?:01|16)';

    public string $to;

    public function __construct(public string $from)
    {
        if (preg_match('/^'.self::START.'$/D', $from) !== 1) {
            throw new InvalidArgumentException('Invalid fortnight.');
        }
        $this->to = str_ends_with($from, '-01') ? substr($from, 0, 8).'15'
            : (new DateTimeImmutable($from, new DateTimeZone('UTC')))->format('Y-m-t');
    }

    public static function of(BusinessDate $date): self
    {
        return new self(substr($date->value, 0, 8).(substr($date->value, 8) <= '15' ? '01' : '16'));
    }
}
