<?php

declare(strict_types=1);

namespace Apollo\Operations\Domain;

use DateTimeImmutable;
use DateTimeZone;

/** Reads what was declared for an unplanned service and compares it with the reservation that regularized it. */
final class UnplannedServiceProjection
{
    private const PASSENGERS = ['adults', 'children', 'infants'];

    /**
     * Operational detail of a service that still has no reservation, with the shape of a reserved route.
     *
     * @param  array<string, mixed>  $declared
     * @return array<string, mixed>
     */
    public static function detail(array $declared): array
    {
        $scheduledAt = new DateTimeImmutable((string) $declared['scheduled_at']);

        return [
            'code'             => null,
            'holder_name'      => null,
            'lead_name'        => $declared['lead_name'],
            'kind'             => $declared['kind'],
            'adults'           => $declared['adults'],
            'children'         => $declared['children'],
            'infants'          => $declared['infants'],
            'language'         => $declared['language'],
            'phone'            => $declared['phone'],
            'public_notes'     => null,
            'internal_notes'   => $declared['internal_note'],
            'origin_id'        => $declared['origin_id'],
            'destination_id'   => $declared['destination_id'],
            'origin_name'      => null,
            'destination_name' => null,
            'scheduled_at'     => OperationText::formatBusinessInstant($scheduledAt),
            'sort_instant'     => $scheduledAt->setTimezone(new DateTimeZone('UTC'))->format('Y-m-d\TH:i:s.u\Z'),
            'business_date'    => $declared['business_date'],
            'mode'             => $declared['mode'],
            'flight'           => $declared['flight'],
        ];
    }

    /**
     * Fields, named as in mission events, in which two details of the same service differ.
     *
     * @param  array<string, mixed>  $from
     * @param  array<string, mixed>  $to
     * @return list<string>
     */
    public static function changedFields(array $from, array $to): array
    {
        $changed = [];
        foreach ([
            'origin'       => ['origin_id'],
            'destination'  => ['destination_id'],
            'scheduled_at' => ['sort_instant'],
            'mode'         => ['mode'],
            'passengers'   => self::PASSENGERS,
            'flight'       => ['flight'],
            'lead_name'    => ['lead_name'],
        ] as $field => $keys) {
            foreach ($keys as $key) {
                if ($from[$key] !== $to[$key]) {
                    $changed[] = $field;
                    break;
                }
            }
        }

        return $changed;
    }

    /**
     * Instant at which a service takes place: once started, what was declared is what was performed.
     *
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $detail
     */
    public static function operationalInstant(array $service, string $executionStatus, array $detail): DateTimeImmutable
    {
        $declared = $service['unplanned'] ?? null;

        return new DateTimeImmutable((string) ($declared === null || $executionStatus === 'pending'
            ? $detail['sort_instant'] : $declared['scheduled_at']));
    }

    /**
     * @param  array<string, mixed>  $service
     * @param  array<string, mixed>  $detail
     * @param  array<string, string>  $placeNames
     * @return array<string, mixed>
     */
    public static function project(array $service, string $executionStatus, array $detail, array $placeNames): array
    {
        $declared = $service['unplanned'];
        $regularization = $service['regularization'];

        return [
            'declared' => [
                'lead_name'        => $declared['lead_name'],
                'adults'           => $declared['adults'],
                'children'         => $declared['children'],
                'infants'          => $declared['infants'],
                'origin_name'      => $placeNames[$declared['origin_id']] ?? null,
                'destination_name' => $placeNames[$declared['destination_id']] ?? null,
                'scheduled_at'     => OperationText::formatBusinessInstant(new DateTimeImmutable((string) $declared['scheduled_at'])),
                'mode'             => $declared['mode'],
                'flight'           => $declared['flight'],
                'phone'            => $declared['phone'],
                'language'         => $declared['language'],
                'internal_note'    => $declared['internal_note'],
            ],
            'declared_applies'      => $executionStatus !== 'pending',
            'differences'           => array_values(array_intersect(
                self::changedFields(self::detail($declared), $detail), ['origin', 'destination', 'scheduled_at', 'passengers'],
            )),
            'claimed_agency' => $declared['claimed_agency_name'] === null
                ? null
                : ['name' => $declared['claimed_agency_name'], 'verified' => false],
            'authorization' => ['authorized_by' => $declared['authorized_by'], 'reason' => $declared['authorization_reason']],
            'evidence'      => [
                'available' => $declared['evidence_kinds'] !== [],
                'kinds'     => $declared['evidence_kinds'],
                'note'      => $declared['evidence_note'],
            ],
            'regularization' => [
                'status'     => $regularization['status'],
                'resolution' => $regularization['resolution'],
                'revision'   => $regularization['revision'],
            ],
        ];
    }
}
