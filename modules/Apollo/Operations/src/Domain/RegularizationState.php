<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use InvalidArgumentException;

/** Administrative follow-up of an unplanned service. It never says whether the service was performed. */
final class RegularizationState
{
    public const STATUSES = ['pending', 'investigating', 'regularized', 'rejected'];

    public const TARGETS = ['investigating', 'regularized', 'rejected'];

    public const UNRESOLVED = ['pending', 'investigating'];

    private const TRANSITIONS = [
        'pending'       => ['investigating', 'regularized', 'rejected'],
        'investigating' => ['regularized', 'rejected'],
        'regularized'   => ['investigating'],
        'rejected'      => ['investigating'],
    ];

    /** A route belongs only to a regularization and a resolution only to a rejection. */
    public static function ensureCommand(string $target, ?string $resolution, ?string $routeId): void
    {
        if (! in_array($target, self::TARGETS, true)
            || ($target === 'rejected') !== ($resolution !== null)
            || ($target === 'regularized') !== ($routeId !== null)) {
            throw new InvalidArgumentException('Invalid regularization change.');
        }
    }

    public static function ensureTransition(string $current, string $target): void
    {
        if (! in_array($target, self::TRANSITIONS[$current], true)) {
            throw new OperationStateConflict('invalid_transition');
        }
    }
}
