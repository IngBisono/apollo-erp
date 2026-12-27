<?php

declare(strict_types=1);

namespace Apollo\Rates\Domain;

/** Single place for the precedence between compatible rates. The buyer rule is still open with the owner. */
final class RatePriority
{
    /**
     * Any compatible rate of the agency hides every general rate, whatever its currency.
     *
     * @template T of array<string, mixed>
     *
     * @param  list<T>  $rates
     * @return list<T>
     */
    public static function forBuyer(array $rates): array
    {
        $special = array_values(array_filter($rates, static fn (array $rate): bool => $rate['agency_id'] !== null));

        return $special === [] ? $rates : $special;
    }

    /**
     * A shift rate hides the all-shift rates of the same buyer, currency, charge unit and unit name.
     * The unit name arrives already normalized by the database. Supplier rates have no buyer: they belong to one supplier.
     *
     * @template T of array<string, mixed>
     *
     * @param  list<T>  $rates
     * @return list<T>
     */
    public static function forShift(array $rates): array
    {
        $scope = static fn (array $rate): string => ($rate['agency_id'] ?? '').'|'.$rate['currency'].'|'.$rate['charge_unit'].'|'.$rate['normalized_unit_name'];
        $specific = [];
        foreach ($rates as $rate) {
            if ($rate['shift_id'] !== null) {
                $specific[$scope($rate)] = true;
            }
        }

        return array_values(array_filter($rates,
            static fn (array $rate): bool => $rate['shift_id'] !== null || ! isset($specific[$scope($rate)])));
    }
}
