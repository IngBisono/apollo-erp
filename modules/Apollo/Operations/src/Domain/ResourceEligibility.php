<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;

/**
 * Single source of the own-fleet rules. Baggage, zone, language, shift and legal rest are not evaluated:
 * there is no data or business decision for them yet.
 */
final class ResourceEligibility
{
    /**
     * PROVISIONAL: the real duration of a service is unknown, so two open services of the same driver or
     * vehicle that start less than this many minutes apart are treated as overlapping.
     */
    public const OVERLAP_MINUTES = 60;

    public const OVERLAP = 'resource_overlap';

    public const LICENSE_MISSING = 'license_missing';

    /**
     * @param  array<string, mixed>  $driver
     * @param  list<DateTimeImmutable>  $otherServices  Start of the other open services of this driver.
     * @return array{eligibility: 'eligible'|'reason_required'|'blocked', reasons: list<string>, warnings: list<string>}
     */
    public static function driver(array $driver, DateTimeImmutable $serviceAt, array $otherServices): array
    {
        $blocking = self::commonBlocks($driver, $serviceAt);
        $expiry = $driver['license_expires_on'];
        // The license is still valid during its expiry date in America/Santo_Domingo.
        if ($expiry !== null && $expiry < substr(OperationText::formatBusinessInstant($serviceAt), 0, 10)) {
            $blocking[] = 'license_expired';
        }

        return self::result($blocking, $serviceAt, $otherServices, $expiry === null ? [self::LICENSE_MISSING] : []);
    }

    /**
     * @param  array<string, mixed>  $vehicle
     * @param  list<DateTimeImmutable>  $otherServices  Start of the other open services of this vehicle.
     * @return array{eligibility: 'eligible'|'reason_required'|'blocked', reasons: list<string>, warnings: list<string>}
     */
    public static function vehicle(array $vehicle, int $passengers, DateTimeImmutable $serviceAt, array $otherServices): array
    {
        $blocking = self::commonBlocks($vehicle, $serviceAt);
        if ($passengers > $vehicle['passenger_capacity']) {
            $blocking[] = 'capacity_exceeded';
        }

        return self::result($blocking, $serviceAt, $otherServices, []);
    }

    /**
     * @param  array<string, mixed>  $resource
     * @return list<string>
     */
    private static function commonBlocks(array $resource, DateTimeImmutable $serviceAt): array
    {
        $blocking = $resource['active'] ? [] : ['resource_inactive'];
        foreach ($resource['unavailability'] as $period) {
            if (new DateTimeImmutable($period['starts_at']) <= $serviceAt && $serviceAt < new DateTimeImmutable($period['ends_at'])) {
                $blocking[] = 'resource_unavailable';
                break;
            }
        }

        return $blocking;
    }

    /**
     * @param  list<string>  $blocking
     * @param  list<DateTimeImmutable>  $otherServices
     * @param  list<string>  $warnings
     * @return array{eligibility: 'eligible'|'reason_required'|'blocked', reasons: list<string>, warnings: list<string>}
     */
    private static function result(array $blocking, DateTimeImmutable $serviceAt, array $otherServices, array $warnings): array
    {
        $overlaps = false;
        foreach ($otherServices as $other) {
            $overlaps = $overlaps || abs($other->getTimestamp() - $serviceAt->getTimestamp()) < self::OVERLAP_MINUTES * 60;
        }

        return [
            'eligibility' => $blocking !== [] ? 'blocked' : ($overlaps ? 'reason_required' : 'eligible'),
            'reasons'     => $overlaps ? [...$blocking, self::OVERLAP] : $blocking,
            'warnings'    => $warnings,
        ];
    }
}
