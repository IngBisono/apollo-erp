<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Rates\Contracts\ExcursionRateOptions;
use Apollo\Rates\Contracts\ExcursionRateQuote;
use Apollo\Rates\Contracts\ExcursionRateSearch;
use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\RateChoice;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use InvalidArgumentException;

/** Freezes the explicitly chosen excursion rate with the same rules as transfer routes. */
final readonly class ResolveExcursionRate
{
    private const RATE_FIELDS = ['id', 'revision', 'charge_unit', 'currency', 'amount', 'child_amount', 'infant_amount',
        'max_passengers', 'unit_name', 'unit_capacity'];

    public function __construct(private ExcursionRateOptions $rates) {}

    /**
     * @param  array<string, mixed>|null  $before
     * @return array{rate_status: string, rate: array<string, mixed>|null, lines: list<array<string, mixed>>, total: ?string, total_status: string}
     */
    public function resolve(string $operator, ExcursionReservationInput $input, ReservationHeaderInput $header, ?array $before, bool $reactivate): array
    {
        $choice = $input->rateChoice;
        if ($choice->choice === 'keep') {
            $stored = $before['excursion'] ?? throw new InvalidArgumentException('Keep rate choice requires an existing excursion.');
            if ($stored['excursion_id'] !== $input->excursionId || $stored['shift_id'] !== $input->shiftId
                || $stored['service_date'] !== $input->serviceDate || $before['agency_id'] !== $header->agencyId
                || $before['adults'] !== $header->adults || $before['children'] !== $header->children
                || $before['infants'] !== $header->infants) {
                throw new ReservationConflict('rate_selection_required');
            }
            if (! $reactivate) {
                return array_intersect_key($stored, array_flip(['rate_status', 'rate', 'lines', 'total', 'total_status']));
            }
            // Reactivation only keeps a rate that could still be selected today.
            $choice = self::choiceFrom($stored);
        }

        $options = $this->rates->options($operator, new ExcursionRateSearch(
            $input->excursionId,
            $input->shiftId,
            $input->serviceDate,
            $header->adults,
            $header->children,
            $header->infants,
            $header->agencyId,
        ));

        if ($choice->choice === 'pending') {
            if ($options !== []) {
                throw new ReservationConflict('rate_available');
            }

            return ['rate_status' => 'pending', 'rate' => null, 'lines' => [], 'total' => null, 'total_status' => 'rate_pending'];
        }

        foreach ($options as $option) {
            if ($option['id'] === $choice->id && $option['revision'] === $choice->revision) {
                return $this->freeze($option, $header, $choice->units);
            }
        }

        throw new ReservationConflict('rate_changed');
    }

    /** @param array<string, mixed> $stored */
    public static function choiceFrom(array $stored): RateChoice
    {
        $rate = $stored['rate'] ?? null;

        return $rate === null
            ? RateChoice::pending()
            : RateChoice::authorized($rate['id'], $rate['revision'], $rate['units']);
    }

    /**
     * @param  array{id: string, revision: int, charge_unit: string, amount: string, child_amount: ?string, infant_amount: ?string, max_passengers: ?int, unit_capacity: ?int, ...}  $option
     * @return array{rate_status: string, rate: array<string, mixed>, lines: list<array<string, mixed>>, total: ?string, total_status: string}
     */
    private function freeze(array $option, ReservationHeaderInput $header, ?int $units): array
    {
        try {
            $quote = ExcursionRateQuote::calculate($option, $header->adults, $header->children, $header->infants, $units);
        } catch (InvalidArgumentException) {
            // The option already covers the passengers, so only the requested units can be wrong.
            throw new ReservationFieldInvalid('excursion.rate.units');
        }

        return [
            'rate_status' => 'authorized',
            'rate'        => [
                ...array_intersect_key($option, array_flip(self::RATE_FIELDS)),
                'units' => $option['charge_unit'] === 'unit' ? $quote['lines'][0]['quantity'] : null,
            ],
            ...$quote,
        ];
    }
}
