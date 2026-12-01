<?php

declare(strict_types=1);

namespace Apollo\Platform\OwnerDelivery;

use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\VerifiedLocalOwnerPolicy;
use RuntimeException;
use SensitiveParameter;

final class WindowsDeliveryFile
{
    public function __construct(private readonly LocalOwnerPolicyAuthority $authority, private readonly VerifiedLocalOwnerPolicy $context) {}

    public function publish(string $operation, #[SensitiveParameter] string $bytes): void
    {
        $this->native('publish', $operation, $bytes);
    }

    public function take(string $operation, callable $validate): array
    {
        $path = $this->context->deliveryDirectory.DIRECTORY_SEPARATOR.$operation.'.grant';
        [$bytes, $fingerprint] = $this->read($path, $operation, 'grant');
        $data = $validate($bytes);
        // Only the caller that deletes the validated bytes under an exclusive
        // native handle can return a token.
        $this->native('erase-grant', $operation, $fingerprint);

        return $data;
    }

    public function cleanup(callable $expired): int
    {
        $this->fresh();
        $names = scandir($this->context->deliveryDirectory);
        if (! is_array($names) || count($names) > 1026) {
            self::fail();
        }
        $count = 0;
        foreach ($names as $name) {
            if ($name === '.' || $name === '..') {
                continue;
            }
            if (! preg_match('/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(grant|taken|pending)$/D', $name, $match)) {
                self::fail();
            }
            if ($match[2] === 'pending') {
                $count += (int) ($this->native('cleanup-pending', $match[1]) === 'OK');

                continue;
            }
            $path = $this->context->deliveryDirectory.DIRECTORY_SEPARATOR.$name;
            [$bytes, $fingerprint] = $this->read($path, $match[1], $match[2]);
            if ($expired($bytes, $match[1])) {
                $this->native('erase-'.$match[2], $match[1], $fingerprint);
                $count++;
            }
        }

        return $count;
    }

    /** @return array{string,string} */
    private function read(string $path, string $operation, string $extension): array
    {
        $before = $this->native('inspect-'.$extension, $operation);
        $stream = @fopen($path, 'rb');
        if (! is_resource($stream)) {
            self::fail();
        }
        try {
            $bytes = stream_get_contents($stream, 4097);
        } finally {
            fclose($stream);
        }
        if (! is_string($bytes) || strlen($bytes) < 1 || strlen($bytes) > 4096 ||
            ! hash_equals(substr($before, 24), hash('sha256', $bytes)) || $this->native('inspect-'.$extension, $operation) !== $before) {
            self::fail();
        }

        return [$bytes, $before];
    }

    private function fresh(): void
    {
        $now = $this->authority->current();
        if (get_object_vars($now->registration) !== get_object_vars($this->context->registration) ||
            $now->policyFile !== $this->context->policyFile || $now->deliveryDirectory !== $this->context->deliveryDirectory) {
            self::fail();
        }
    }

    private function native(string $action, string $operation, #[SensitiveParameter] string $payload = ''): string
    {
        OwnerRecoveryDelivery::operation($operation);
        $this->fresh();
        $script = dirname(__DIR__, 2).'/native/owner-recovery-windows.ps1';
        $command = ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-File', $script];
        $pipes = [];
        $process = null;
        try {
            $process = @proc_open($command, [0          => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['file', 'NUL', 'w']], $pipes,
                dirname($script), null, ['bypass_shell' => true, 'suppress_errors' => true]);
            if (! is_resource($process)) {
                self::fail();
            }
            $input = json_encode(['mode' => 'delivery', 'principal' => $this->context->registration->principalId,
                'policy'                 => $this->context->policyFile, 'action' => $action, 'operation' => $operation, 'payload' => $payload], JSON_THROW_ON_ERROR);
            if (fwrite($pipes[0], $input) !== strlen($input)) {
                self::fail();
            }
            fclose($pipes[0]);
            unset($pipes[0]);
            $output = stream_get_contents($pipes[1], 256);
            fclose($pipes[1]);
            unset($pipes[1]);
            $code = proc_close($process);
            $process = null;
            $expected = match (true) {
                str_starts_with($action, 'inspect-') => '/^[a-f0-9]{88}$/D',
                $action === 'cleanup-pending'        => '/^(?:OK|SKIP)$/D',
                default                              => '/^OK$/D',
            };
            if ($code !== 0 || ! is_string($output) || ! preg_match($expected, $output)) {
                self::fail();
            }

            return $output;
        } finally {
            foreach ($pipes as $pipe) {
                if (is_resource($pipe)) {
                    fclose($pipe);
                }
            }
            if (is_resource($process)) {
                proc_terminate($process);
                proc_close($process);
            }
        }
    }

    private static function fail(): never
    {
        throw new RuntimeException('Private owner delivery unavailable.');
    }
}
