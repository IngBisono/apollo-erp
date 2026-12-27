<?php

declare(strict_types=1);

namespace Apollo\Rates\Infrastructure;

use Apollo\Rates\Contracts\TransferRateSearch;
use Apollo\Rates\Domain\TransferTerms;
use Illuminate\Database\Query\Builder;
use stdClass;

/** Service terms of a transfer rate, the same whether it is sold to an agency or agreed with a supplier. */
final class TransferRateQuery
{
    public const FILTERS = ['origin_id', 'zone_id', 'mode'];

    /** @param list<string> $originOrder @param list<string> $zoneOrder */
    public static function ordered(Builder $query, array $originOrder, array $zoneOrder): Builder
    {
        return $query->orderByRaw('array_position(CAST(? AS uuid[]), origin_id) NULLS LAST', [PostgresRateJournal::uuidArray($originOrder)])
            ->orderBy('origin_id')
            ->orderByRaw('array_position(CAST(? AS uuid[]), zone_id) NULLS LAST', [PostgresRateJournal::uuidArray($zoneOrder)])
            ->orderBy('zone_id')->orderBy('mode')->orderBy('normalized_vehicle')->orderBy('starts_on')->orderBy('id');
    }

    /** Active rates that cover the service. */
    public static function covering(Builder $query, TransferRateSearch $search): Builder
    {
        $query->where('origin_id', $search->originId)->where('zone_id', $search->zoneId)
            ->where('mode', $search->mode)->where('active', true)->where('max_passengers', '>=', $search->passengers)
            ->when($search->direction === TransferRateSearch::DIRECTION_DEPARTURE,
                static fn (Builder $q): Builder => $q->where('applies_both_directions', true));

        return PostgresRateJournal::onDate($query, $search->date)
            ->orderBy('normalized_vehicle')->orderBy('currency')->orderBy('id');
    }

    /** Active rates of the same service and vehicle that share a date with the terms. */
    public static function overlapping(Builder $query, string $id, TransferTerms $terms): Builder
    {
        $query->where('id', '<>', $id)->where('origin_id', $terms->originId)
            ->where('zone_id', $terms->zoneId)->where('mode', $terms->mode)->where('active', true)
            ->whereRaw('normalized_vehicle = apollo_rates_normalize(?)', [$terms->vehicle]);

        return PostgresRateJournal::overlapping($query, $terms->startsOn, $terms->endsOn)->orderBy('starts_on')->orderBy('id');
    }

    /** @return array<string, string|int|bool|null> */
    public static function snapshot(stdClass $row): array
    {
        return [
            'id'                      => $row->id, 'origin_id' => $row->origin_id, 'zone_id' => $row->zone_id, 'mode' => $row->mode,
            'vehicle'                 => $row->vehicle, 'max_passengers' => (int) $row->max_passengers, 'charge_unit' => $row->charge_unit,
            'currency'                => $row->currency, 'amount' => (string) $row->amount, 'starts_on' => $row->starts_on, 'ends_on' => $row->ends_on,
            'active'                  => (bool) $row->active,
            'applies_both_directions' => (bool) $row->applies_both_directions,
            'child_amount'            => $row->child_amount, 'infant_amount' => $row->infant_amount, 'revision' => (int) $row->revision,
        ];
    }

    /**
     * What a rate offers for the service it covers.
     *
     * @return array{id: string, revision: int, amount: string, child_amount: ?string, infant_amount: ?string, charge_unit: string, currency: string, vehicle: string, max_passengers: int}
     */
    public static function option(array $rate): array
    {
        return [
            'id'            => $rate['id'], 'revision' => $rate['revision'], 'amount' => $rate['amount'], 'child_amount' => $rate['child_amount'],
            'infant_amount' => $rate['infant_amount'], 'charge_unit' => $rate['charge_unit'], 'currency' => $rate['currency'],
            'vehicle'       => $rate['vehicle'], 'max_passengers' => $rate['max_passengers'],
        ];
    }
}
