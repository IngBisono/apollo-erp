<?php

declare(strict_types=1);

namespace Apollo\Platform\OwnerDelivery;

use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\VerifiedLocalOwnerPolicy;
use RuntimeException;
use SensitiveParameter;

final class UnixDeliveryFile
{
    public function __construct(private readonly LocalOwnerPolicyAuthority $authority, private readonly VerifiedLocalOwnerPolicy $context) {}

    public function publish(string $operation, #[SensitiveParameter] string $bytes): void
    {
        $directory = $this->directory();
        $path = $this->path($operation);
        $mask = umask(0077);
        try {
            $stream = @fopen($path, 'x+b');
        } finally {
            umask($mask);
        }
        try {
            if (! is_resource($stream)) {
                self::fail();
            }
            $this->regular($path, $stream);
            if (! flock($stream, LOCK_EX | LOCK_NB) || fwrite($stream, $bytes) !== strlen($bytes) || ! fflush($stream) || ! fsync($stream)) {
                self::fail();
            }
            $this->regular($path, $stream);
            $this->revalidateDirectory($directory);
        } finally {
            if (is_resource($stream)) {
                fclose($stream);
            }
            fclose($directory);
        }
    }

    public function take(string $operation, callable $validate): array
    {
        $directory = $this->directory();
        $path = $this->path($operation);
        $stream = $this->open($path);
        try {
            $data = $validate($this->read($path, $stream));
            $this->revalidateDirectory($directory);
            $this->regular($path, $stream);
            if (! unlink($path)) {
                self::fail();
            }

            // The exclusive lock remains held until the name has disappeared.
            return $data;
        } finally {
            fclose($stream);
            fclose($directory);
        }
    }

    public function cleanup(callable $expired): int
    {
        $directory = $this->directory();
        try {
            $count = 0;
            $names = scandir($this->context->deliveryDirectory);
            if (! is_array($names) || count($names) > 1026) {
                self::fail();
            }
            foreach ($names as $name) {
                if ($name === '.' || $name === '..') {
                    continue;
                }
                if (! preg_match('/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.grant$/D', $name, $match)) {
                    self::fail();
                }
                $path = $this->path($match[1]);
                $stream = $this->open($path);
                try {
                    if ($expired($this->read($path, $stream))) {
                        $this->revalidateDirectory($directory);
                        $this->regular($path, $stream);
                        if (! unlink($path)) {
                            self::fail();
                        }
                        $count++;
                    }
                } finally {
                    fclose($stream);
                }
            }

            return $count;
        } finally {
            fclose($directory);
        }
    }

    private function path(string $operation): string
    {
        OwnerRecoveryDelivery::operation($operation);

        return $this->context->deliveryDirectory.'/'.$operation.'.grant';
    }

    /** @return resource */
    private function directory()
    {
        $current = $this->authority->current();
        if (get_object_vars($current->registration) !== get_object_vars($this->context->registration) ||
            $current->deliveryDirectory !== $this->context->deliveryDirectory || PHP_OS_FAMILY !== 'Linux') {
            self::fail();
        }
        $stream = @fopen($current->deliveryDirectory, 'rb');
        if (! is_resource($stream)) {
            self::fail();
        }
        try {
            $this->revalidateDirectory($stream);
        } catch (\Throwable $error) {
            fclose($stream);
            throw $error;
        }

        return $stream;
    }

    /** @param resource $stream */
    private function revalidateDirectory($stream): void
    {
        $now = $this->authority->current();
        $path = $this->context->deliveryDirectory;
        clearstatcache(true, $path);
        $stat = fstat($stream);
        $named = @lstat($path);
        if ($now->deliveryDirectory !== $path || get_object_vars($now->registration) !== get_object_vars($this->context->registration) ||
            ! is_array($stat) || ! is_array($named) || $stat['dev'] !== $named['dev'] || $stat['ino'] !== $named['ino'] ||
            ($stat['mode'] & 0177777) !== 0040700 || $stat['uid'] !== posix_geteuid() || realpath($path) !== $path) {
            self::fail();
        }
    }

    /** @return resource */
    private function open(string $path)
    {
        clearstatcache(true, $path);
        $before = @lstat($path);
        if (! is_array($before) || ($before['mode'] & 0170000) !== 0100000) {
            self::fail();
        }
        $stream = @fopen($path, 'r+b');
        if (! is_resource($stream)) {
            self::fail();
        }
        try {
            if (! flock($stream, LOCK_EX | LOCK_NB)) {
                self::fail();
            }
            $this->regular($path, $stream);
        } catch (\Throwable $error) {
            fclose($stream);
            throw $error;
        }

        return $stream;
    }

    /** @param resource $stream */
    private function regular(string $path, $stream): void
    {
        clearstatcache(true, $path);
        $named = @lstat($path);
        $held = fstat($stream);
        if (! is_array($held) || ! is_array($named) || $held['dev'] !== $named['dev'] || $held['ino'] !== $named['ino'] ||
            ($held['mode'] & 0177777) !== 0100600 || $held['uid'] !== posix_geteuid() || $held['nlink'] !== 1 ||
            $named['nlink'] !== 1 || $held['size'] > 4096 || realpath($path) !== $path) {
            self::fail();
        }
    }

    /** @param resource $stream */
    private function read(string $path, $stream): string
    {
        $this->regular($path, $stream);
        $bytes = stream_get_contents($stream, 4097);
        if (! is_string($bytes) || strlen($bytes) < 1 || strlen($bytes) > 4096 || ! feof($stream)) {
            self::fail();
        }
        $this->regular($path, $stream);

        return $bytes;
    }

    private static function fail(): never
    {
        throw new RuntimeException('Private owner delivery unavailable.');
    }
}
