<?php

declare(strict_types=1);

namespace Apollo\Lab\Domain;

final readonly class ZoneInput
{
    private const EDGE_WHITESPACE = '\x{0009}-\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}';

    public function __construct(public string $code, public string $name)
    {
        // UTF-16 length matches the experimental TypeScript contract, including emoji.
        $length = strlen(mb_convert_encoding($name, 'UTF-16LE', 'UTF-8')) / 2;
        if (! preg_match('/^[A-Z0-9-]{2,12}$/D', $code)
            || preg_match('/^['.self::EDGE_WHITESPACE.']|['.self::EDGE_WHITESPACE.']$/u', $name)
            || $length < 2 || $length > 80) {
            throw new \InvalidArgumentException('Revisa el código y el nombre de la zona.');
        }
    }
}
