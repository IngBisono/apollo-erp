<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

final readonly class AccountingMonth
{
    public const MONTH = '[2-9][0-9]{3}-(?:0[1-9]|1[0-2])';

    public function __construct(public string $value)
    {
        if (preg_match('/^'.self::MONTH.'$/D', $value) !== 1) {
            throw new InvalidArgumentException('Invalid accounting month.');
        }
    }

    public static function of(BusinessDate $date): self
    {
        return new self(substr($date->value, 0, 7));
    }
}
