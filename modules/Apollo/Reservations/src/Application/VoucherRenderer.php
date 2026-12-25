<?php

declare(strict_types=1);

namespace Apollo\Reservations\Application;

interface VoucherRenderer
{
    /** @param array<string, mixed> $voucher @param ?string $logo PNG bytes @return string PDF bytes */
    public function render(array $voucher, ?string $logo): string;
}
