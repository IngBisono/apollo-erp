<?php

declare(strict_types=1);

namespace Apollo\Finance\Domain;

use InvalidArgumentException;

/** What a person asks to invoice: the fortnight of an agency or services chosen by hand. */
final readonly class InvoiceRequest
{
    public const MAX_SERVICES = 2000;

    /**
     * @param  ?list<string>  $serviceIds  Null for a fortnight.
     * @param  list<string>  $noShowIds  No-shows that the person decides to charge with the fortnight.
     */
    private function __construct(
        public BusinessDate $date,
        public ?array $serviceIds,
        public ?string $agencyId = null,
        public ?string $currency = null,
        public ?Fortnight $fortnight = null,
        public ?string $branchId = null,
        public array $noShowIds = [],
    ) {}

    /** @param list<string> $noShowIds */
    public static function ofFortnight(BusinessDate $date, string $agencyId, string $currency, Fortnight $fortnight, ?string $branchId, array $noShowIds): self
    {
        if (! FinanceText::isId($agencyId) || ! in_array($currency, EntryDraft::CURRENCIES, true) || ($branchId !== null && ! FinanceText::isBranch($branchId))) {
            throw new InvalidArgumentException('Invalid fortnight invoice.');
        }

        return new self($date, null, $agencyId, $currency, $fortnight, $branchId, self::ids($noShowIds));
    }

    /** @param list<string> $serviceIds */
    public static function ofServices(BusinessDate $date, array $serviceIds): self
    {
        if ($serviceIds === []) {
            throw new InvalidArgumentException('Nothing to invoice.');
        }

        return new self($date, self::ids($serviceIds));
    }

    /** @return array<string, mixed> */
    public function fields(): array
    {
        return ['date'  => $this->date->value, 'service_ids' => $this->serviceIds, 'agency_id' => $this->agencyId, 'currency' => $this->currency,
            'fortnight' => $this->fortnight?->from, 'branch_id' => $this->branchId, 'no_show_ids' => $this->noShowIds];
    }

    /** @return list<string> In one order, so the same selection is the same request. */
    private static function ids(array $ids): array
    {
        if (count($ids) > self::MAX_SERVICES || array_filter($ids, static fn (mixed $id): bool => ! is_string($id) || ! FinanceText::isId($id)) !== []
            || count(array_unique($ids)) !== count($ids)) {
            throw new InvalidArgumentException('Invalid services.');
        }
        sort($ids);

        return $ids;
    }
}
