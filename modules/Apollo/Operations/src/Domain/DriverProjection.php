<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

final class DriverProjection
{
    /**
     * Omits dispatch-only fields (`phone` and unavailability `reason`) unless the caller has `operations.dispatch`.
     *
     * @param  array<string, mixed>  $driver
     * @return array<string, mixed>
     */
    public static function forReader(array $driver, bool $canDispatch): array
    {
        if ($canDispatch) {
            return $driver;
        }

        unset($driver['phone']);
        $driver['unavailability'] = array_map(
            static fn (array $period): array => [
                'starts_at' => $period['starts_at'],
                'ends_at'   => $period['ends_at'],
            ],
            $driver['unavailability'] ?? [],
        );

        return $driver;
    }

    /**
     * Projects one driver change entry for the reader while flagging hidden-field changes without revealing values.
     *
     * @param  array<string, mixed>  $change
     * @return array<string, mixed>
     */
    public static function historyForReader(array $change, bool $canDispatch): array
    {
        if ($canDispatch) {
            return $change;
        }

        $before = $change['before'];
        $after = $change['after'];
        $restrictedChanges = [];
        if (is_array($before)) {
            if (($before['phone'] ?? null) !== ($after['phone'] ?? null)) {
                $restrictedChanges[] = 'phone';
            }
            if (self::unavailabilityReasonChanged($before['unavailability'] ?? [], $after['unavailability'] ?? [])) {
                $restrictedChanges[] = 'unavailability_reason';
            }
        }

        return [
            ...$change,
            'before' => $before === null ? null : self::forReader($before, false),
            'after'  => self::forReader($after, false),
            ...($restrictedChanges === [] ? [] : ['restricted_changes' => $restrictedChanges]),
        ];
    }

    /**
     * @param  list<array<string, mixed>>  $before
     * @param  list<array<string, mixed>>  $after
     */
    private static function unavailabilityReasonChanged(array $before, array $after): bool
    {
        $group = static function (array $periods): array {
            $byRange = [];
            foreach ($periods as $period) {
                $key = $period['starts_at'].'|'.$period['ends_at'];
                $byRange[$key][] = (string) ($period['reason'] ?? '');
            }
            foreach ($byRange as &$reasons) {
                sort($reasons);
            }

            return $byRange;
        };

        $beforeByRange = $group($before);
        $afterByRange = $group($after);
        foreach ($beforeByRange as $key => $reasons) {
            if (isset($afterByRange[$key]) && count($reasons) === count($afterByRange[$key]) && $reasons !== $afterByRange[$key]) {
                return true;
            }
        }

        return false;
    }
}
