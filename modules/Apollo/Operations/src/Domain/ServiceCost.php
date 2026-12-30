<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

/**
 * What Alcega owes the supplier of a service. An entry is never rewritten: a change of supplier, date, passengers or
 * route adds another one, and the last entry is the committed cost.
 */
final class ServiceCost
{
    public const AGREED = 'agreed';

    /** The agreed rate does not say what one of the ages pays. */
    public const RULE_PENDING = 'rule_pending';

    public const AMBIGUOUS = 'ambiguous';

    public const NONE = 'none';

    /** The service stopped having a supplier. */
    public const RELEASED = 'released';

    public const STATUSES = [self::AGREED, self::RULE_PENDING, self::AMBIGUOUS, self::NONE, self::RELEASED];

    /** Statuses of a service that still has a supplier. */
    public const OWED = [self::AGREED, self::RULE_PENDING, self::AMBIGUOUS, self::NONE];

    /** Statuses without an amount, which somebody has to settle. */
    public const UNRESOLVED = [self::RULE_PENDING, self::AMBIGUOUS, self::NONE];

    private const TRANSFER = ['kind', 'origin_id', 'destination_id', 'mode'];

    private const EXCURSION = ['excursion_id', 'shift_id'];

    private const PASSENGERS = ['adults', 'children', 'infants'];

    /**
     * What the supplier has to do, which is all that decides its price.
     *
     * @param  array<string, mixed>  $detail
     * @return array<string, mixed>
     */
    public static function basis(string $serviceType, array $detail): array
    {
        $basis = ['date' => $detail['business_date']];
        foreach ([...($serviceType === 'excursion' ? self::EXCURSION : self::TRANSFER), ...self::PASSENGERS] as $key) {
            $basis[$key] = $detail[$key];
        }
        if (($detail['units'] ?? null) !== null) {
            $basis['units'] = $detail['units'];
        }

        return $basis;
    }

    /**
     * Whether the last entry still applies. An agreed cost survives later changes of its rate; assigning the supplier
     * again looks for a rate once more only when none could be committed.
     *
     * @param  array<string, mixed>|null  $last
     * @param  array<string, mixed>|null  $basis
     */
    public static function stands(?array $last, ?string $supplierId, ?array $basis, bool $assigned): bool
    {
        if ($supplierId === null) {
            return $last === null || $last['status'] === self::RELEASED;
        }

        return $last !== null && $last['supplier_id'] === $supplierId && $last['basis'] == $basis
            && ($last['status'] === self::AGREED || ! $assigned);
    }

    /**
     * @param  array<string, mixed>  $basis
     * @param  array{status: string, rates: list<array<string, mixed>>}  $answer  Answer of the agreed rates.
     * @param  array<string, mixed>|null  $last  When recalculating, keep the choice, never its old quote.
     * @return array<string, mixed>
     */
    public static function entry(string $supplierId, array $basis, array $answer, ?array $last = null): array
    {
        $status = $answer['status'];
        $rate = $status === self::AGREED ? $answer['rates'][0] : null;
        $choice = [];
        if (isset($last['choice_revision']) && $last['supplier_id'] === $supplierId) {
            $rate = array_column($answer['rates'], null, 'id')[$last['rate_id']] ?? null;
            if ($rate !== null) {
                $status = self::AGREED;
                $choice['choice_revision'] = $last['choice_revision'];
            } elseif ($status === self::AGREED) {
                // A single alternative is still a different rate. Leave it for somebody to choose.
                $status = self::NONE;
            }
        }
        $total = $rate['quote']['total'] ?? null;

        return [
            ...$choice,
            'status'        => $rate !== null && $total === null ? self::RULE_PENDING : $status,
            'supplier_id'   => $supplierId,
            'service_date'  => $basis['date'],
            'basis'         => $basis,
            'rate_id'       => $rate['id'] ?? null,
            'rate_revision' => $rate['revision'] ?? null,
            'currency'      => $rate['currency'] ?? null,
            'amount'        => $total,
            'lines'         => $rate['quote']['lines'] ?? [],
            'candidates'    => $status === self::AMBIGUOUS ? self::options($answer['rates']) : [],

            'quantity_source' => $rate['quantity_source'] ?? null,
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $rates
     * @return list<array<string, mixed>>
     */
    public static function options(array $rates): array
    {
        return array_map(static fn (array $rate): array => [
            'rate_id'       => $rate['id'],
            'rate_revision' => $rate['revision'],
            'charge_unit'   => $rate['charge_unit'],
            'name'          => $rate['vehicle'] ?? $rate['unit_name'] ?? null,
            'currency'      => $rate['currency'],
            'amount'        => $rate['quote']['total'],
        ], $rates);
    }

    /** @return array<string, mixed> */
    public static function released(): array
    {
        return [
            'status'          => self::RELEASED, 'supplier_id' => null, 'service_date' => null, 'basis' => null, 'rate_id' => null,
            'rate_revision'   => null, 'currency' => null, 'amount' => null, 'lines' => [], 'candidates' => [],
            'quantity_source' => null,
        ];
    }

    /**
     * Whether both entries say the same, so that looking again without finding anything new adds nothing.
     *
     * @param  array<string, mixed>|null  $last
     * @param  array<string, mixed>  $entry
     */
    public static function repeats(?array $last, array $entry): bool
    {
        return $last !== null && array_intersect_key($last, $entry) == $entry;
    }
}
