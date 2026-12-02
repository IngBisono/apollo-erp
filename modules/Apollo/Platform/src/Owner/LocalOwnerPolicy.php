<?php

declare(strict_types=1);

namespace Apollo\Platform\Owner;

use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\VerifiedLocalOwnerPolicy;
use RuntimeException;
use Throwable;

final class LocalOwnerPolicy implements LocalOwnerPolicyAuthority
{
    public function __construct(
        private readonly OwnerPolicyRegistry $registry,
        private readonly string $absolutePolicyFile,
        private readonly NativeOwnerPolicyReader $reader,
    ) {}

    public static function forHost(OwnerPolicyRegistry $registry, string $absolutePolicyFile): self
    {
        return new self($registry, $absolutePolicyFile, match (PHP_OS_FAMILY) {
            'Windows' => new WindowsOwnerPolicyReader,
            'Linux'   => new UnixOwnerPolicyReader,
            default   => throw new RuntimeException('Local owner policy unavailable.'),
        });
    }

    public function current(): VerifiedLocalOwnerPolicy
    {
        try {
            $this->validatePath();
            $registration = $this->registry->current();
            $result = $this->reader->read($registration->principalId, $this->absolutePolicyFile);
            self::validateNativeResult($result);
            if ($result['principal_id'] !== $registration->principalId ||
                ! self::samePath($result['policy_file'], $this->absolutePolicyFile) ||
                ! self::samePath($result['delivery_directory'], dirname($result['policy_file']).DIRECTORY_SEPARATOR.'delivery') ||
                strlen($result['policy_bytes']) < 1 || strlen($result['policy_bytes']) > 16384 ||
                ! hash_equals($registration->policySha256, hash('sha256', $result['policy_bytes']))) {
                self::fail();
            }
            $data = json_decode($result['policy_bytes'], true, 8, JSON_THROW_ON_ERROR);
            if (! is_array($data)) {
                self::fail();
            }
            ksort($data);
            $expected = ['schema_version' => 1, 'operator_id' => $registration->operatorId,
                'installation_id'         => $registration->installationId, 'principal_id' => $registration->principalId,
                'owner_reference'         => $registration->ownerReference];
            ksort($expected);
            if ($data !== $expected || get_object_vars($this->registry->current()) !== get_object_vars($registration)) {
                self::fail();
            }

            return new VerifiedLocalOwnerPolicy($registration, $result['policy_file'], $result['delivery_directory']);
        } catch (Throwable) {
            self::fail();
        }
    }

    /** @param array<string, mixed> $result */
    private static function validateNativeResult(array $result): void
    {
        // PHP does not enforce array shapes at runtime. Validate this adapter
        // boundary without weakening the reader's published return contract.
        $keys = array_keys($result);
        sort($keys);
        if ($keys !== ['delivery_directory', 'policy_bytes', 'policy_file', 'principal_id']) {
            self::fail();
        }
        foreach ($result as $value) {
            if (! is_string($value) || ! mb_check_encoding($value, 'UTF-8')) {
                self::fail();
            }
        }
    }

    private function validatePath(): void
    {
        $path = $this->absolutePolicyFile;
        if ($path === '' || strlen($path) > 4096 || ! mb_check_encoding($path, 'UTF-8') ||
            preg_match('/[\x00-\x1f\x7f]/', $path) || basename($path) !== 'owner-policy.json') {
            self::fail();
        }
        if (PHP_OS_FAMILY === 'Windows') {
            if (! preg_match('/^[A-Za-z]:\\\\[^\\\\]/D', $path) || str_contains(substr($path, 2), ':') || str_contains($path, '/')) {
                self::fail();
            }
            $parts = explode('\\', substr($path, 3));
        } else {
            if (! str_starts_with($path, '/') || str_contains($path, '\\')) {
                self::fail();
            }
            $parts = explode('/', substr($path, 1));
        }
        if (count($parts) < 2 || array_intersect($parts, ['', '.', '..']) !== []) {
            self::fail();
        }
        $checkout = dirname(__DIR__, 5).DIRECTORY_SEPARATOR;
        if (str_starts_with(self::comparable($path), self::comparable($checkout))) {
            self::fail();
        }
    }

    private static function samePath(string $a, string $b): bool
    {
        return self::comparable($a) === self::comparable($b);
    }

    private static function comparable(string $path): string
    {
        return PHP_OS_FAMILY === 'Windows' ? mb_strtolower($path, 'UTF-8') : $path;
    }

    private static function fail(): never
    {
        throw new RuntimeException('Local owner policy unavailable.');
    }
}
