<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/**
 * Payment term configuration of an operator: an optional general term (0..180 days) and per-agency overrides.
 * Direct sales to holders always fall due on the invoice date.
 */
final readonly class PaymentTermsDraft
{
    public const MIN_DAYS = 0;

    public const MAX_DAYS = 180;

    public const MAX_AGENCIES = 500;

    /** @var list<array{agency_id: string, days: int}> */
    public array $agencies;

    /** @var array<string, int> */
    private array $byAgency;

    /** @param list<array{agency_id: string, days: int}> $agencies */
    public function __construct(
        public ?int $defaultDays,
        array $agencies,
    ) {
        if ($defaultDays !== null && ($defaultDays < self::MIN_DAYS || $defaultDays > self::MAX_DAYS)) {
            throw new InvalidArgumentException('Invalid default payment term days.');
        }
        if (count($agencies) > self::MAX_AGENCIES) {
            throw new InvalidArgumentException('Too many agency payment terms.');
        }
        $normalized = [];
        $byAgency = [];
        foreach ($agencies as $entry) {
            $agencyId = $entry['agency_id'];
            $days = $entry['days'];
            if (! FinanceText::isId($agencyId)
                || $days < self::MIN_DAYS || $days > self::MAX_DAYS || isset($byAgency[$agencyId])) {
                throw new InvalidArgumentException('Invalid agency payment term.');
            }
            $byAgency[$agencyId] = $days;
            $normalized[] = ['agency_id' => $agencyId, 'days' => $days];
        }
        usort($normalized, static fn (array $one, array $other): int => strcmp($one['agency_id'], $other['agency_id']));
        $this->agencies = $normalized;
        $this->byAgency = $byAgency;
    }

    /** @return array{due_date: BusinessDate, days: int, missing: bool} */
    public function dueDate(BusinessDate $invoiceDate, ?string $agencyId): array
    {
        if ($agencyId === null) {
            return ['due_date' => $invoiceDate, 'days' => 0, 'missing' => false];
        }
        if (isset($this->byAgency[$agencyId])) {
            $days = $this->byAgency[$agencyId];

            return ['due_date' => $invoiceDate->addDays($days), 'days' => $days, 'missing' => false];
        }
        if ($this->defaultDays !== null) {
            return ['due_date' => $invoiceDate->addDays($this->defaultDays), 'days' => $this->defaultDays, 'missing' => false];
        }

        return ['due_date' => $invoiceDate, 'days' => 0, 'missing' => true];
    }
}
