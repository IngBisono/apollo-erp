<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

/**
 * Single source of the priority order. The lower tier goes first; within a tier, the earlier service and then its id.
 *
 * 1. Overdue.
 * 2. Starts within 60 minutes and has a problem.
 * 3. Starts between 60 and 120 minutes from now and has a problem.
 * 4. Starts within 60 minutes.
 * 5. Starts between 60 and 120 minutes from now.
 * 6. Starts later or is in progress, and has a problem.
 * 7. Any other pending or in progress service.
 * 8. Completed or no-show.
 *
 * A problem is what may prevent the service: nobody assigned, an unreviewed change of the reservation or a driver
 * or vehicle that no longer fits. A pending regularization is administrative and does not change the order.
 */
final class ServicePriority
{
    private const PROBLEMS = ['unassigned', 'route_changed', 'resource_conflict'];

    /** @param  list<string>  $attention  Flags of AttentionEvaluator. */
    public static function tier(string $executionStatus, array $attention): int
    {
        $problem = array_intersect(self::PROBLEMS, $attention) !== [];

        return match (true) {
            in_array($executionStatus, ['completed', 'no_show'], true) => 8,
            in_array('overdue', $attention, true)                      => 1,
            in_array('next_60', $attention, true)                      => $problem ? 2 : 4,
            in_array('next_120', $attention, true)                     => $problem ? 3 : 5,
            default                                                    => $problem ? 6 : 7,
        };
    }
}
