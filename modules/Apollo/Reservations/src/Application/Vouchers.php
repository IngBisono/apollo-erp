<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Catalog\Contracts\CatalogDirectory;
use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Parties\Contracts\AgencyDirectory;
use Apollo\Reservations\Domain\ReservationStatus;
use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\VoucherBrand;
use Apollo\Reservations\Domain\VoucherProjection;

final readonly class Vouchers
{
    private const READ = ['reservations.view'];

    /** Raise it when the printed design changes, so the next download is issued again. */
    private const TEMPLATE = 1;

    public function __construct(
        private OperatorAccess $access,
        private Reservations $reservations,
        private ReservationStore $store,
        private VoucherIssueStore $issues,
        private VoucherSettings $settings,
        private VoucherRenderer $renderer,
        private CatalogDirectory $catalog,
        private AgencyDirectory $agencies,
        private ActorNames $actors,
    ) {}

    /** @return array<string, mixed> The same content the PDF prints. */
    public function preview(string $id): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;

        return $this->content($operator, $this->reservations->find($id), $this->settings->printed($operator)['brand']);
    }

    /**
     * Records the voucher of the current revision. Unchanged content returns its earlier issue,
     * and every request is recorded with who made it.
     *
     * @return array<string, mixed>
     */
    public function issue(VoucherIssueCommand $command): array
    {
        $actor = $this->access->authorizeAny(self::READ);
        $operator = $actor->operatorId;
        $issue = $this->store->atomic($operator, $command->operationId, function () use ($actor, $operator, $command): array {
            if ($actor != $this->access->authorizeAny(self::READ)) {
                throw new AccessDenied;
            }
            $this->issues->lockReservation($operator, $command->reservationId);
            $reservation = $this->validReservation($command->reservationId);
            $previous = $this->issues->requested($operator, $command->operationId);
            if ($previous !== null) {
                $issue = $previous['issue'];
                if ($issue['reservation_id'] !== $command->reservationId || $issue['revision'] !== $command->expectedRevision
                    || $previous['actor_user_id'] !== $actor->userId || $previous['actor_membership_id'] !== $actor->membershipId) {
                    throw new ReservationConflict;
                }

                return $issue;
            }
            if ($reservation['revision'] !== $command->expectedRevision) {
                throw new ReservationConflict;
            }
            ['brand' => $brand, 'logo' => $logo] = $this->settings->printed($operator);
            $content = $this->content($operator, $reservation, $brand);
            $fingerprint = hash('sha256', json_encode([self::TEMPLATE, $content, $logo === null ? null : hash('sha256', $logo)], JSON_THROW_ON_ERROR));

            $issue = $this->issues->sameContent($operator, $command->reservationId, $fingerprint)
                ?? $this->issues->add($actor, $command, $fingerprint, $content, $this->renderer->render($content, $logo));
            $this->issues->addRequest($actor, $command->operationId, $issue['id']);

            return $issue;
        });

        return [
            'id'             => $issue['id'],
            'reservation_id' => $issue['reservation_id'],
            'revision'       => $issue['revision'],
            'issued_at'      => $issue['issued_at'],
        ];
    }

    /** @return array{filename: string, pdf: string} The recorded document, whatever changed since. */
    public function download(string $id, string $issueId): array
    {
        $operator = $this->access->authorizeAny(self::READ)->operatorId;
        $reservation = $this->reservations->find($id);
        $issue = ReservationText::isId($issueId) ? $this->issues->find($operator, $issueId) : null;
        if ($issue === null || $issue['reservation_id'] !== $id) {
            throw new ReservationNotFound;
        }
        $this->requireActive($reservation);

        return ['filename' => "voucher-{$reservation['code']}.pdf", 'pdf' => $this->issues->pdf($operator, $issueId)];
    }

    /** @return array<string, mixed> */
    private function validReservation(string $id): array
    {
        $reservation = $this->reservations->find($id);
        $this->requireActive($reservation);

        return $reservation;
    }

    /** @param array<string, mixed> $reservation */
    private function requireActive(array $reservation): void
    {
        // A suspended or cancelled reservation must never hand out something that looks like a valid voucher.
        if ($reservation['status'] !== ReservationStatus::Active->value) {
            throw new ReservationConflict('voucher_unavailable');
        }
    }

    /** @param array<string, mixed> $reservation @return array<string, mixed> */
    private function content(string $operator, array $reservation, VoucherBrand $brand): array
    {
        $places = [];
        foreach ($reservation['routes'] ?? [] as $index => $route) {
            $places["$index.origin"] = [$route['origin_id'], $route['business_date']];
            $places["$index.destination"] = [$route['destination_id'], $route['business_date']];
        }
        if (isset($reservation['excursion']['lodging_id'])) {
            $places['pickup'] = [$reservation['excursion']['lodging_id'], $reservation['excursion']['service_date']];
        }
        $zoneIds = $known = [];
        foreach ($places as $key => [$placeId, $date]) {
            $zoneIds[$key] = $known[$placeId.$date] ??= $this->catalog->placeOn($operator, $placeId, $date)['zone_id'] ?? '';
        }
        $names = $this->catalog->zoneNames($operator, array_values(array_unique(array_filter($zoneIds))));

        $creation = $this->store->creation($operator, $reservation['id']);
        $representativeId = $reservation['representative_user_id'];
        $contactId = $reservation['contact_id'];
        $people = $this->actors->lookup(array_values(array_unique(array_filter([$creation['actor_user_id'], $representativeId]))));

        return VoucherProjection::fromReservation(
            $reservation,
            [
                'created_by_name'     => $people[$creation['actor_user_id']] ?? null,
                'created_at'          => $creation['occurred_at'],
                'representative_name' => match (true) {
                    $representativeId !== null => $people[$representativeId] ?? null,
                    $contactId !== null        => $this->agencies->contactNames($operator, $reservation['agency_id'], [$contactId])[$contactId] ?? null,
                    default                    => null,
                },
                'zones' => array_map(static fn (string $zoneId): ?string => $names[$zoneId] ?? null, $zoneIds),
            ],
            $brand->company,
            $brand->guidance($reservation['type']),
        );
    }
}
