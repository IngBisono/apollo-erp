<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;

final class AttentionEvaluator
{
    public const STATUSES = ['unassigned', 'route_changed', 'resource_conflict', 'unregularized', 'next_60', 'next_120', 'overdue'];

    /**
     * Derives operational attention indicators at `$asOf`.
     * Within `pending`: `< 0s` -> `overdue`, `0..3600s` -> `next_60`, `3601..7200s` -> `next_120`.
     *
     * `$resourceConflict` tells whether the assigned driver or vehicle no longer passes the own-fleet rules.
     * `$unregularized` tells whether an unplanned service still lacks its resolution, whatever its execution.
     *
     * @param  array{planning_status: string, execution_status: string, route_changed: bool}  $mission
     * @return list<string>
     */
    public static function derive(array $mission, DateTimeImmutable $scheduledAt, DateTimeImmutable $asOf, bool $resourceConflict = false, bool $unregularized = false): array
    {
        $flags = [];
        if ($mission['planning_status'] === 'unassigned') {
            $flags[] = 'unassigned';
        }
        if ($mission['route_changed']) {
            $flags[] = 'route_changed';
        }
        if ($resourceConflict) {
            $flags[] = 'resource_conflict';
        }
        if ($unregularized) {
            $flags[] = 'unregularized';
        }
        if ($mission['execution_status'] === 'pending') {
            $delta = $scheduledAt->getTimestamp() - $asOf->getTimestamp();
            if ($delta < 0) {
                $flags[] = 'overdue';
            } elseif ($delta <= 3600) {
                $flags[] = 'next_60';
            } elseif ($delta <= 7200) {
                $flags[] = 'next_120';
            }
        }

        return $flags;
    }
}
