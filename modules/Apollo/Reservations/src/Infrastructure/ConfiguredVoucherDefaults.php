<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Reservations\Application\VoucherDefaults;
use Apollo\Reservations\Application\VoucherLogos;
use Apollo\Reservations\Domain\VoucherBrand;

/** Company details and texts from the server configuration. */
final readonly class ConfiguredVoucherDefaults implements VoucherDefaults
{
    /** @param array<string, mixed> $config */
    public function __construct(private array $config, private VoucherLogos $logos) {}

    public function brand(): VoucherBrand
    {
        $company = [];
        foreach (array_keys(VoucherBrand::COMPANY) as $field) {
            $company[$field] = (string) $this->config[$field];
        }

        return new VoucherBrand($company, array_map(array_values(...), $this->config['instructions']));
    }

    public function logo(): ?string
    {
        $path = $this->config['logo_path'];

        return is_string($path) && is_file($path) && is_readable($path) && filesize($path) <= VoucherLogos::MAX_BYTES
            ? $this->logos->normalize((string) file_get_contents($path)) : null;
    }
}
