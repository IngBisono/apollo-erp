<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\ReservationText;
use Apollo\Reservations\Domain\VoucherBrand;
use InvalidArgumentException;

final readonly class VoucherSettingsCommand
{
    /** @param ?string $logo Bytes of a new logo. @param bool $removeLogo Without either, the printed logo stays. */
    public function __construct(
        public string $operationId,
        public int $expectedRevision,
        public VoucherBrand $brand,
        public ?string $logo = null,
        public bool $removeLogo = false,
    ) {
        if (! ReservationText::isId($operationId) || $expectedRevision < 0 || ($logo !== null && $removeLogo)) {
            throw new InvalidArgumentException('Invalid voucher settings.');
        }
        $invalid = $brand->invalidField();
        if ($invalid !== null) {
            throw new ReservationFieldInvalid($invalid);
        }
    }

    public function fingerprint(): string
    {
        return hash('sha256', json_encode([
            $this->expectedRevision, $this->brand, $this->removeLogo, $this->logo === null ? null : hash('sha256', $this->logo),
        ], JSON_THROW_ON_ERROR));
    }
}
