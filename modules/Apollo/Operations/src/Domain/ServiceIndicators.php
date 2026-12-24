<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

/**
 * Indicators of the control tower. The attention flags of a service are indicators as they come from
 * AttentionEvaluator; the other two are facts of the service that never raise attention by themselves.
 * A service may carry several of them.
 */
final class ServiceIndicators
{
    public const ALL = [...AttentionEvaluator::STATUSES, 'no_show', 'unplanned'];

    /**
     * @param  list<string>  $attention
     * @return list<string>
     */
    public static function of(string $origin, string $executionStatus, array $attention): array
    {
        $indicators = $attention;
        if ($executionStatus === 'no_show') {
            $indicators[] = 'no_show';
        }
        if ($origin !== 'reservation') {
            $indicators[] = 'unplanned';
        }

        return $indicators;
    }

    /**
     * @param  list<list<string>>  $services  Indicators of each service.
     * @return array<string, int>
     */
    public static function count(array $services): array
    {
        return [...array_fill_keys(self::ALL, 0), ...array_count_values(array_merge(...$services))];
    }
}
