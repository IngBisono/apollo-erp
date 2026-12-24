<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;
use InvalidArgumentException;

/**
 * PROVISIONAL: the only place that decides who authorizes an unplanned service, which evidence it needs, which
 * dates it admits and which reservation route may regularize it. The final policy is a pending business decision.
 */
final class UnplannedServicePolicy
{
    /** Who may record the authorization, the service and its regularization. */
    public const AUTHORIZING_CAPABILITIES = ['operations.dispatch'];

    public const EVIDENCE_KINDS = ['voucher', 'email', 'message', 'document', 'verbal'];

    public const PAST_HOURS = 168;

    public const FUTURE_HOURS = ['go_show' => 24, 'agency_urgent' => 168];

    /**
     * No kind is mandatory yet: an empty list records that there is no evidence.
     *
     * @param  list<string>  $kinds
     */
    public static function ensureEvidence(array $kinds): void
    {
        if (array_diff($kinds, self::EVIDENCE_KINDS) !== [] || count(array_unique($kinds)) !== count($kinds)) {
            throw new InvalidArgumentException('Invalid evidence kinds.');
        }
    }

    public static function ensureWindow(UnplannedOrigin $origin, DateTimeImmutable $scheduledAt, DateTimeImmutable $now): void
    {
        $hours = ($scheduledAt->getTimestamp() - $now->getTimestamp()) / 3600;
        if ($hours < -self::PAST_HOURS || $hours > self::FUTURE_HOURS[$origin->value]) {
            throw new InvalidArgumentException('The unplanned service is outside the admitted dates.');
        }
    }

    public static function ensureLinkableDate(string $serviceDate, string $routeDate): void
    {
        if ($serviceDate !== $routeDate) {
            throw new OperationStateConflict('route_date_mismatch');
        }
    }
}
