<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

use Apollo\Reservations\Domain\VoucherBrand;

/** What a voucher prints until its operator saves its own settings. */
interface VoucherDefaults
{
    public function brand(): VoucherBrand;

    /** Normalized PNG bytes, or null without a usable logo. */
    public function logo(): ?string;
}
