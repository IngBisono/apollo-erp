<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Rates\Domain\ExcursionTerms;
use Illuminate\Database\Query\Builder;
use stdClass;

/** Service terms of an excursion rate, the same whether it is sold to an agency or agreed with a supplier. */
final class ExcursionRateQuery
{
    public const FILTERS = ['excursion_id', 'shift_id', 'charge_unit', 'currency'];

    /** @param list<string> $excursionOrder */
    public static function ordered(Builder $query, array $excursionOrder): Builder
    {
        return $query->orderByRaw('array_position(CAST(? AS uuid[]), excursion_id) NULLS LAST', [PostgresRateJournal::uuidArray($excursionOrder)])
            ->orderBy('excursion_id')->orderByRaw('shift_id NULLS FIRST')->orderBy('charge_unit')
            ->orderByRaw('normalized_unit_name NULLS FIRST')->orderBy('currency')->orderBy('starts_on')->orderBy('id');
    }

    /** Active rates that cover the service. RatePriority still has to decide between shift and all-shift rates. */
    public static function covering(Builder $query, ExcursionRateSearch $search): Builder
    {
        $query->where('excursion_id', $search->excursionId)->where('active', true)
            ->where(static fn (Builder $shift): Builder => $shift->whereNull('shift_id')->orWhere('shift_id', $search->shiftId))
            // Only group rates have a limit. Unit rates cover any passenger count with more units.
            ->where(static fn (Builder $limit): Builder => $limit->whereNull('max_passengers')->orWhere('max_passengers', '>=', $search->passengers()));

        return PostgresRateJournal::onDate($query, $search->date)
            ->orderBy('charge_unit')->orderByRaw('normalized_unit_name NULLS FIRST')->orderBy('currency')->orderBy('id');
    }

    /** Active rates of the same service, charge unit and unit name that share a date with the terms. */
    public static function overlapping(Builder $query, string $id, ExcursionTerms $terms): Builder
    {
        $query->where('id', '<>', $id)->where('excursion_id', $terms->excursionId)
            ->where('shift_id', $terms->shiftId)->where('charge_unit', $terms->chargeUnit)->where('active', true)
            ->whereRaw('normalized_unit_name IS NOT DISTINCT FROM apollo_rates_normalize(?)', [$terms->unitName]);

        return PostgresRateJournal::overlapping($query, $terms->startsOn, $terms->endsOn)->orderBy('starts_on')->orderBy('id');
    }

    /** @return array<string, string|int|bool|null> */
    public static function snapshot(stdClass $row): array
    {
        return [
            'id'             => $row->id, 'excursion_id' => $row->excursion_id, 'shift_id' => $row->shift_id,
            'charge_unit'    => $row->charge_unit, 'currency' => $row->currency, 'amount' => (string) $row->amount,
            'child_amount'   => $row->child_amount, 'infant_amount' => $row->infant_amount,
            'max_passengers' => $row->max_passengers === null ? null : (int) $row->max_passengers,
            'unit_name'      => $row->unit_name, 'unit_capacity' => $row->unit_capacity === null ? null : (int) $row->unit_capacity,
            'starts_on'      => $row->starts_on, 'ends_on' => $row->ends_on, 'active' => (bool) $row->active, 'revision' => (int) $row->revision,
        ];
    }

    /**
     * What a rate offers for the service it covers.
     *
     * @return array{id: string, revision: int, shift_id: ?string, charge_unit: string, currency: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_name: ?string, unit_capacity: ?int}
     */
    public static function option(array $rate): array
    {
        return [
            'id'            => $rate['id'], 'revision' => $rate['revision'], 'shift_id' => $rate['shift_id'], 'charge_unit' => $rate['charge_unit'],
            'currency'      => $rate['currency'], 'amount' => $rate['amount'], 'child_amount' => $rate['child_amount'],
            'infant_amount' => $rate['infant_amount'], 'max_passengers' => $rate['max_passengers'], 'unit_name' => $rate['unit_name'],
            'unit_capacity' => $rate['unit_capacity'],
        ];
    }
}
