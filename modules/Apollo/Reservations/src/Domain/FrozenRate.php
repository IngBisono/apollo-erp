<?php

declare(strict_types=1);

namespace Apollo\Reservations\Domain;

final readonly class FrozenRate
{
    /** @param array{id: string, revision: int, amount: string, charge_unit: string, currency: string, vehicle: string, max_passengers: int}|null $rate */
    private function __construct(
        public ?string $zoneId,
        public string $rateStatus,
        public ?array $rate,
        public ?string $total,
        public string $totalStatus,
    ) {}

    /** @param array{id: string, revision: int, amount: string, charge_unit: string, currency: string, vehicle: string, max_passengers: int} $option */
    public static function authorized(string $zoneId, array $option, int $adults, int $children, int $infants): self
    {
        $totals = TransferTotalCalculator::calculate($option['charge_unit'], $option['amount'], $adults, $children, $infants);

        return new self($zoneId, 'authorized', [
            'id'             => $option['id'],
            'revision'       => (int) $option['revision'],
            'amount'         => (string) $option['amount'],
            'charge_unit'    => $option['charge_unit'],
            'currency'       => $option['currency'],
            'vehicle'        => $option['vehicle'],
            'max_passengers' => (int) $option['max_passengers'],
        ], $totals['total'], $totals['total_status']);
    }

    public static function pending(?string $zoneId): self
    {
        return new self($zoneId, 'pending', null, null, 'rate_pending');
    }

    /** @param array<string, mixed> $route */
    public static function fromStoredRoute(array $route): self
    {
        return new self(
            $route['zone_id'],
            $route['rate_status'],
            $route['rate'],
            $route['total'],
            $route['total_status'],
        );
    }
}
