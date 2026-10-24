<?php

declare(strict_types=1);

namespace Apollo\Platform\OwnerDelivery;

use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\VerifiedLocalOwnerPolicy;
use DateTimeImmutable;
use DateTimeZone;
use RuntimeException;
use SensitiveParameter;
use Throwable;

/** Temporary owner-only transport, distinct from the canonical grant's one-use consumption. */
final class OwnerRecoveryDelivery
{
    public function __construct(private readonly LocalOwnerPolicyAuthority $authority) {}

    /** @param array<string,mixed> $receipt */
    public function publish(string $operation, #[SensitiveParameter] array $receipt): void
    {
        $this->safely(function () use ($operation, $receipt): void {
            self::operation($operation);
            $context = $this->authority->current();
            if (($receipt['replayed'] ?? null) === true && ($receipt['authorization_token'] ?? null) === null) {
                return; // Metadata-only reconciliation can never recreate delivery.
            }
            if (($receipt['replayed'] ?? null) !== false) {
                self::fail();
            }
            unset($receipt['replayed']);
            $data = ['operation_id' => $operation, ...$receipt];
            self::receipt($data);
            $bytes = json_encode($data, JSON_THROW_ON_ERROR);
            $this->file($context)->publish($operation, $bytes);
            $this->unchanged($context);
        });
    }

    /** Trusted local consumer only. Never return this value to a console, log or HTTP response.
     * @return array<string,mixed>
     */
    public function take(string $operation): array
    {
        return $this->safely(function () use ($operation): array {
            self::operation($operation);
            $context = $this->authority->current();

            return $this->file($context)->take($operation, function (string $bytes) use ($context, $operation): array {
                $data = json_decode($bytes, true, 8, JSON_THROW_ON_ERROR);
                if (! is_array($data) || ($data['operation_id'] ?? null) !== $operation) {
                    self::fail();
                }
                self::receipt($data);
                $this->unchanged($context);

                return $data;
            });
        });
    }

    public function cleanup(): int
    {
        return $this->safely(function (): int {
            $context = $this->authority->current();

            return $this->file($context)->cleanup(function (string $bytes) use ($context): bool {
                $data = json_decode($bytes, true, 8, JSON_THROW_ON_ERROR);
                if (! is_array($data)) {
                    self::fail();
                }
                self::receipt($data, false);
                $this->unchanged($context);

                return new DateTimeImmutable($data['expires_at']) <= new DateTimeImmutable;
            });
        });
    }

    private function unchanged(VerifiedLocalOwnerPolicy $before): void
    {
        $after = $this->authority->current();
        if (get_object_vars($before->registration) !== get_object_vars($after->registration) ||
            $before->policyFile !== $after->policyFile || $before->deliveryDirectory !== $after->deliveryDirectory) {
            self::fail();
        }
    }

    private function file(VerifiedLocalOwnerPolicy $context): UnixDeliveryFile|WindowsDeliveryFile
    {
        return match (PHP_OS_FAMILY) {
            'Linux'   => new UnixDeliveryFile($this->authority, $context),
            'Windows' => new WindowsDeliveryFile($this->authority, $context),
            default   => throw new RuntimeException('Private owner delivery unavailable.'),
        };
    }

    /** @param array<string,mixed> $data */
    private static function receipt(array $data, bool $live = true): void
    {
        $keys = array_keys($data);
        sort($keys);
        if ($keys !== ['authorization_token', 'expires_at', 'operation_id', 'revision', 'user_id'] ||
            ! is_string($data['operation_id']) || ! is_int($data['user_id']) || $data['user_id'] < 1 || $data['user_id'] > 2147483647 ||
            ! is_int($data['revision']) || $data['revision'] < 1 || $data['revision'] > 2147483647 ||
            ! is_string($data['authorization_token']) || ! preg_match('/^[a-f0-9]{64}$/D', $data['authorization_token']) ||
            ! is_string($data['expires_at'])) {
            self::fail();
        }
        self::operation($data['operation_id']);
        $date = DateTimeImmutable::createFromFormat('!Y-m-d\TH:i:s.u\Z', $data['expires_at'], new DateTimeZone('UTC'));
        if ($date === false || $date->format('Y-m-d\TH:i:s.u\Z') !== $data['expires_at'] ||
            ($live && ($date <= new DateTimeImmutable || $date > (new DateTimeImmutable)->modify('+600 seconds')))) {
            self::fail();
        }
    }

    public static function operation(string $operation): void
    {
        if (! preg_match('/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/D', $operation)) {
            self::fail();
        }
    }

    private function safely(callable $operation): mixed
    {
        try {
            return $operation();
        } catch (Throwable) {
            self::fail();
        }
    }

    private static function fail(): never
    {
        throw new RuntimeException('Private owner delivery unavailable.');
    }
}
