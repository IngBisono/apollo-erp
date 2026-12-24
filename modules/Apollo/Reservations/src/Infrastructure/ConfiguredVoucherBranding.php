<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Reservations\Application\VoucherBranding;

/** Company details and texts from the server configuration, until they can be edited in Apollo. */
final readonly class ConfiguredVoucherBranding implements VoucherBranding
{
    private const MAX_LOGO_BYTES = 5_000_000;

    private const MAX_LOGO_PIXELS = 16_000_000;

    private const LOGO_WIDTH = 320;

    /** @param array<string, mixed> $config */
    public function __construct(private array $config) {}

    public function company(): array
    {
        $company = [];
        foreach (['trade_name', 'legal_name', 'tax_id', 'address', 'phone', 'email', 'website'] as $field) {
            $company[$field] = (string) $this->config[$field];
        }

        return $company;
    }

    public function instructions(string $type): array
    {
        return array_map(
            fn (string $line): string => str_replace('{phone}', (string) $this->config['phone'], $line),
            array_values($this->config['instructions'][$type]),
        );
    }

    public function logo(): ?string
    {
        $path = $this->config['logo_path'];
        if (! is_string($path) || ! is_file($path) || ! is_readable($path) || filesize($path) > self::MAX_LOGO_BYTES) {
            return null;
        }
        $bytes = (string) file_get_contents($path);
        [$width, $height] = @getimagesizefromstring($bytes) ?: [0, 0];
        $source = $width * $height > 0 && $width * $height <= self::MAX_LOGO_PIXELS ? @imagecreatefromstring($bytes) : false;
        if ($source === false) {
            return null;
        }
        // Supplied logos carry wide empty margins: flatten on white, trim and shrink to print size.
        $logo = imagecreatetruecolor($width, $height);
        $white = (int) imagecolorallocate($logo, 255, 255, 255);
        imagefill($logo, 0, 0, $white);
        imagecopy($logo, $source, 0, 0, 0, 0, $width, $height);
        $logo = imagecropauto($logo, IMG_CROP_THRESHOLD, 0.05, $white) ?: $logo;
        $logo = imagescale($logo, min(self::LOGO_WIDTH, imagesx($logo))) ?: $logo;
        ob_start();
        imagepng($logo);

        return (string) ob_get_clean();
    }
}
