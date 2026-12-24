<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\ExcursionReservationInput;
use Apollo\Reservations\Domain\ReservationHeaderInput;
use Apollo\Reservations\Domain\ReservationRouteInput;
use Apollo\Reservations\Domain\ReservationText;
use InvalidArgumentException;

final readonly class ReservationCommand
{
    public const MAX_ROUTES = 20;

    /** @var list<ReservationRouteInput> */
    public array $routes;

    /** @param array<ReservationRouteInput> $routes */
    public function __construct(
        public string $id,
        public string $operationId,
        public int $expectedRevision,
        public ReservationHeaderInput $header,
        array $routes,
        public ?ExcursionReservationInput $excursion = null,
        public bool $implicitTransfer = false,
        public bool $reactivate = false,
        public ?ReservationRestoreCommand $restore = null,
    ) {
        if (! array_is_list($routes) || count($routes) > self::MAX_ROUTES
            || (($excursion !== null) === ($routes !== []))
            || ($excursion !== null && $implicitTransfer)
            || ($reactivate && $restore !== null)) {
            throw new InvalidArgumentException('Invalid transfer routes list.');
        }
        if ($excursion !== null && $header->email === null && $header->phone === null) {
            throw new ReservationFieldInvalid('email');
        }
        if ($expectedRevision === 0 && $excursion?->rateChoice->choice === 'keep') {
            throw new InvalidArgumentException('Keep rate choice requires an existing excursion.');
        }
        $ids = [];
        foreach ($routes as $route) {
            if ($route->rateChoice->units !== null) {
                throw new InvalidArgumentException('Transfer rates have no units.');
            }
            if ($route->id === null) {
                continue;
            }
            if ($expectedRevision === 0 || isset($ids[$route->id])) {
                throw new InvalidArgumentException('Unexpected or duplicate route identifier.');
            }
            $ids[$route->id] = true;
        }
        if (! ReservationText::isId($id) || ! ReservationText::isId($operationId)
            || $expectedRevision < 0 || $expectedRevision >= 2147483647
            || ($expectedRevision === 0 && ($id !== $operationId || $reactivate || $restore !== null))
            || ($restore !== null && ($restore->id !== $id || $restore->operationId !== $operationId || $restore->expectedRevision !== $expectedRevision))) {
            throw new InvalidArgumentException('Invalid reservation command.');
        }
        $this->routes = $routes;
    }

    public function type(): string
    {
        return $this->excursion === null ? 'transfer' : 'excursion';
    }

    public function matchesFingerprint(string $stored, ?string $legacyRouteId): bool
    {
        if (hash_equals($stored, $this->fingerprint())) {
            return true;
        }

        if ($this->reactivate || $this->restore !== null || $legacyRouteId === null || count($this->routes) !== 1) {
            return false;
        }
        $route = $this->routes[0];
        if (($route->id !== null && $route->id !== $legacyRouteId)
            || array_filter($route->overrides(), static fn (mixed $value): bool => $value !== null) !== []) {
            return false;
        }

        // The original single-route command hashed the route directly and had no overrides.
        $legacyRoute = array_diff_key($route->fingerprintData(), ['id' => null, ...$route->overrides()]);

        return hash_equals($stored, $this->hashIntent($legacyRoute));
    }

    public function fingerprint(): string
    {
        if ($this->restore !== null) {
            return $this->restore->fingerprint();
        }
        if ($this->excursion !== null) {
            return $this->hashIntent(['excursion' => $this->excursion->fingerprintData()]);
        }

        return $this->hashIntent(array_map(static fn (ReservationRouteInput $route): array => $route->fingerprintData(), $this->routes));
    }

    /** @param array<array-key, mixed> $routes */
    private function hashIntent(array $routes): string
    {
        $intent = [
            $this->id,
            $this->expectedRevision,
            $this->header->fingerprintData(),
            $routes,
        ];

        return hash('sha256', json_encode($this->reactivate ? ['reactivate' => $intent] : $intent, JSON_THROW_ON_ERROR));
    }
}
