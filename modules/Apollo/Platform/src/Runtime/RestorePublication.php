<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use InvalidArgumentException;

/** Binding persisted in the import transaction and in the private restore journal. */
final readonly class RestorePublication
{
    private function __construct(
        public string $manifestSha256,
        public string $candidateDevice,
        public string $candidateInode,
    ) {}

    public static function fromJson(string $json): self
    {
        if (strlen($json) > 256) {
            throw new InvalidArgumentException('Invalid restore publication binding.');
        }
        $binding = json_decode($json, true, flags: JSON_THROW_ON_ERROR);
        if (! is_array($binding) || count($binding) !== 3
            || ! is_string($binding['manifest_sha256'] ?? null)
            || ! preg_match('/\A[a-f0-9]{64}\z/', $binding['manifest_sha256'])
            || ! self::unsigned64($binding['candidate_device'] ?? null)
            || ! self::unsigned64($binding['candidate_inode'] ?? null)
            || $binding['candidate_inode'] === '0') {
            throw new InvalidArgumentException('Invalid restore publication binding.');
        }

        return new self($binding['manifest_sha256'], $binding['candidate_device'], $binding['candidate_inode']);
    }

    private static function unsigned64(mixed $value): bool
    {
        return is_string($value)
            && preg_match('/\A(?:0|[1-9][0-9]{0,19})\z/', $value) === 1
            && (strlen($value) < 20 || strcmp($value, '18446744073709551615') <= 0);
    }

    public function json(): string
    {
        return json_encode([
            'manifest_sha256'  => $this->manifestSha256,
            'candidate_device' => $this->candidateDevice,
            'candidate_inode'  => $this->candidateInode,
        ], JSON_THROW_ON_ERROR);
    }
}
