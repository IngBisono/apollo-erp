<?php

declare(strict_types=1);

namespace Apollo\Rates\Application;

use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\SupplierCosts;
use Apollo\Rates\Contracts\SupplierExcursionSearch;
use Apollo\Rates\Contracts\SupplierTransferSearch;
use Apollo\Rates\Contracts\TransferRateQuote;

final readonly class ResolveSupplierCosts implements SupplierCosts
{
    public function __construct(private SupplierTransferRateStore $transfers, private SupplierExcursionRateStore $excursions) {}

    public function transfer(string $operator, SupplierTransferSearch $search): array
    {
        $rates = $this->transfers->agreed($operator, $search->supplierId, $search->service);

        return ['status' => self::status($rates), 'rates' => array_map(static fn (array $rate): array => [
            ...$rate,
            'quote' => TransferRateQuote::calculate($rate, $search->adults, $search->children, $search->infants),
        ], $rates)];
    }

    public function excursion(string $operator, SupplierExcursionSearch $search): array
    {
        $rates = $this->excursions->agreed($operator, $search->supplierId, $search->service);

        return ['status' => self::status($rates), 'rates' => array_map(static function (array $rate) use ($search): array {
            $service = $search->service;
            $quote = $search->sells($rate['unit_name'])
                ? ExcursionRateQuote::forSearch($rate, $service)
                : ExcursionRateQuote::calculate($rate, $service->adults, $service->children, $service->infants);
            $sold = $search->sells($rate['unit_name']) && $quote['lines'][0]['quantity'] === $service->units;

            return [...$rate, 'quote' => $quote, 'quantity_source' => $rate['charge_unit'] === 'unit' ? ($sold ? 'sold' : 'minimum') : null];
        }, $rates)];
    }

    /**
     * @param  list<array<string, mixed>>  $rates
     * @return 'agreed'|'none'|'ambiguous'
     */
    private static function status(array $rates): string
    {
        return match (count($rates)) {
            0       => self::NONE,
            1       => self::AGREED,
            default => self::AMBIGUOUS,
        };
    }
}
