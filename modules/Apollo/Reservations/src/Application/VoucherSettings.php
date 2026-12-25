<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Identity\Contracts\AccessDenied;
use Apollo\Identity\Contracts\ActorNames;
use Apollo\Identity\Contracts\AuthorizedActor;
use Apollo\Identity\Contracts\OperatorAccess;
use Apollo\Reservations\Contracts\CompanyDetails;
use Apollo\Reservations\Domain\VoucherBrand;

/** Company details, logo and guidance texts printed on vouchers. Only administrators of the whole operator manage them. */
final readonly class VoucherSettings implements CompanyDetails
{
    private const MANAGE = ['reservations.voucher_settings'];

    public function __construct(
        private OperatorAccess $access,
        private ReservationStore $store,
        private VoucherSettingsStore $settings,
        private VoucherDefaults $defaults,
        private VoucherLogos $logos,
        private ActorNames $actors,
    ) {}

    /** Settings belong to the whole operator, so a branch membership never manages them. */
    public function authorize(): AuthorizedActor
    {
        $actor = $this->access->authorizeAny(self::MANAGE);
        if ($actor->branchId !== null) {
            throw new AccessDenied;
        }

        return $actor;
    }

    /** @return array{brand: VoucherBrand, logo: ?string} What the next voucher of the operator prints. */
    public function printed(string $operator): array
    {
        $current = $this->settings->current($operator);

        return $current === null
            ? ['brand' => $this->defaults->brand(), 'logo' => $this->defaults->logo()]
            : ['brand' => $current['brand'], 'logo' => $current['logo']];
    }

    public function of(string $operator): array
    {
        ['brand' => $brand, 'logo' => $logo] = $this->printed($operator);

        return ['company' => $brand->company, 'logo' => $logo];
    }

    /** @return array<string, mixed> Revision 0 are the values of the installation. */
    public function show(): array
    {
        $operator = $this->authorize()->operatorId;

        return $this->view($this->settings->current($operator)
            ?? ['revision' => 0, ...$this->printed($operator), 'saved_at' => null]);
    }

    /** @return array<string, mixed> */
    public function save(VoucherSettingsCommand $command): array
    {
        $actor = $this->authorize();
        $operator = $actor->operatorId;
        $logo = $command->logo === null ? null : $this->logos->normalize($command->logo);
        if ($command->logo !== null && $logo === null) {
            throw new ReservationFieldInvalid('logo');
        }

        // One lock for the operator: two administrators saving at once cannot both start from the same revision.
        return $this->store->atomic($operator, 'voucher-settings', function () use ($actor, $operator, $command, $logo): array {
            if ($actor != $this->authorize()) {
                throw new AccessDenied;
            }
            $previous = $this->settings->saved($operator, $command->operationId);
            if ($previous !== null) {
                if (! hash_equals($previous['fingerprint'], $command->fingerprint())
                    || $previous['actor_user_id'] !== $actor->userId || $previous['actor_membership_id'] !== $actor->membershipId) {
                    throw new ReservationConflict;
                }

                return $this->view($previous['settings']);
            }
            $current = $this->settings->current($operator);
            if (($current['revision'] ?? 0) !== $command->expectedRevision) {
                throw new ReservationConflict;
            }
            if ($command->logo === null && ! $command->removeLogo) {
                $logo = $current === null ? $this->defaults->logo() : $current['logo'];
            }

            return $this->view($this->settings->add($actor, $command, $logo));
        });
    }

    /** @return array{data: list<array<string, mixed>>, page: int, has_more: bool} */
    public function history(int $page): array
    {
        $result = $this->settings->history($this->authorize()->operatorId, $page);
        $names = $this->actors->lookup(array_values(array_unique(array_column($result['data'], 'actor_user_id'))));
        $result['data'] = array_map(
            static fn (array $change): array => [...$change, 'actor_name' => $names[$change['actor_user_id']] ?? null],
            $result['data'],
        );

        return $result;
    }

    /** @param array{revision: int, brand: VoucherBrand, logo: ?string, saved_at: ?string} $settings @return array<string, mixed> */
    private function view(array $settings): array
    {
        return [
            'revision'     => $settings['revision'],
            'company'      => $settings['brand']->company,
            'instructions' => $settings['brand']->instructions,
            'logo'         => $settings['logo'] === null ? null : base64_encode($settings['logo']),
            'saved_at'     => $settings['saved_at'],
        ];
    }
}
