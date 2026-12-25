<?php

declare(strict_types=1);

namespace Apollo\Reservations\Infrastructure;

use Apollo\Reservations\Application\VoucherLogos;

final readonly class GdVoucherLogos implements VoucherLogos
{
    private const MAX_PIXELS = 4_000_000;

    private const MAX_WIDTH = 320;

    private const MAX_HEIGHT = 320;

    public function normalize(string $bytes): ?string
    {
        if (strlen($bytes) > self::MAX_BYTES) {
            return null;
        }
        // The size is read from the header, so an oversized image is never decoded.
        [$width, $height, $type] = @getimagesizefromstring($bytes) ?: [0, 0, 0];
        $source = in_array($type, [IMAGETYPE_PNG, IMAGETYPE_JPEG], true) && $width * $height > 0 && $width * $height <= self::MAX_PIXELS
            ? @imagecreatefromstring($bytes) : false;
        if ($source === false) {
            return null;
        }
        // Supplied logos carry wide empty margins: flatten on white, trim and shrink to print size.
        $logo = imagecreatetruecolor($width, $height);
        $white = (int) imagecolorallocate($logo, 255, 255, 255);
        imagefill($logo, 0, 0, $white);
        imagecopy($logo, $source, 0, 0, 0, 0, $width, $height);
        $logo = imagecropauto($logo, IMG_CROP_THRESHOLD, 0.05, $white) ?: $logo;
        $scale = min(1, self::MAX_WIDTH / imagesx($logo), self::MAX_HEIGHT / imagesy($logo));
        $logo = imagescale($logo, max(1, (int) round(imagesx($logo) * $scale)), max(1, (int) round(imagesy($logo) * $scale))) ?: $logo;
        ob_start();
        imagepng($logo);

        return (string) ob_get_clean();
    }
}
