<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

interface VoucherLogos
{
    public const MAX_BYTES = 5_000_000;

    /** Trimmed PNG at print size, or null unless the content is a PNG or JPEG within the limits. */
    public function normalize(string $bytes): ?string;
}
