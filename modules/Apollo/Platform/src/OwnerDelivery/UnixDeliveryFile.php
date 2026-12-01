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
        $pending = $this->pending($path);
        $mask = umask(0077);
        try {
            $stream = @fopen($pending, 'x+b');
        } finally {
            umask($mask);
        }
        try {
            if (! is_resource($stream)) {
                self::fail();
            }
            $this->regular($pending, $stream);
            if (! flock($stream, LOCK_EX | LOCK_NB) || fwrite($stream, $bytes) !== strlen($bytes) || ! fflush($stream) || ! fsync($stream)) {
                self::fail();
            }
            $this->revalidateDirectory($directory);
            $this->regular($pending, $stream);
            if (! @link($pending, $path)) {
                self::fail();
            }
            // The receipt is consumable only once its temporary alias is gone; otherwise report the delivery as uncertain.
            if (! @unlink($pending)) {
                self::fail();
            }
        } finally {
            if (is_resource($stream)) {
                // Keep the writer lock until the temporary name disappears.
                if ($this->sameFile($pending, $stream)) {
                    @unlink($pending);
                }
                fclose($stream);
            }
            fclose($directory);
        }
    }

    public function take(string $operation, callable $validate): array
    {
        $directory = $this->directory();
        $path = $this->path($operation);
        try {
            $stream = $this->open($path, $directory);
            try {
                $data = $validate($this->read($path, $stream));
                $this->revalidateDirectory($directory);
                $this->regular($path, $stream);
                if (! unlink($path)) {
                    self::fail();
                }

                return $data;
            } finally {
                fclose($stream);
            }
        } finally {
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
                if (! preg_match('/^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.(grant|pending)$/D', $name, $match)) {
                    self::fail();
                }
                $path = $this->path($match[1]);
                if ($match[2] === 'pending') {
                    $count += (int) $this->discardPending($this->pending($path), $directory);

                    continue;
                }
                $stream = $this->open($path, $directory);
                try {
                    if ($expired($this->read($path, $stream), $match[1])) {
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

    private function pending(string $grant): string
    {
        return substr($grant, 0, -strlen('.grant')).'.pending';
    }

    /** @param resource $directory */
    private function discardPending(string $path, $directory): bool
    {
        $cutoff = time() - 600;
        clearstatcache(true, $path);
        $stat = @lstat($path);
        if (! is_array($stat) || ($stat['mode'] & 0177777) !== 0100600 || $stat['uid'] !== posix_geteuid() ||
            $stat['nlink'] !== 1 || $stat['size'] > 4096 || $stat['mtime'] > $cutoff) {
            return false;
        }
        $stream = @fopen($path, 'r+b');
        if (! is_resource($stream)) {
            return false;
        }
        try {
            if (! flock($stream, LOCK_EX | LOCK_NB) || ! $this->sameFile($path, $stream)) {
                return false;
            }
            $held = fstat($stream);
            if (! is_array($held) || $held['mtime'] > $cutoff) {
                return false;
            }
            $this->regular($path, $stream);
            $this->revalidateDirectory($directory);
            $this->regular($path, $stream);

            // An eligible stale file that cannot be removed is a cleanup failure, not an ordinary skip.
            if (! unlink($path)) {
                self::fail();
            }

            return true;
        } finally {
            fclose($stream);
        }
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

    /**
     * @param  resource  $directory
     * @return resource
     */
    private function open(string $path, $directory)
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
            $held = fstat($stream);
            $pending = $this->pending($path);
            if (is_array($held) && $held['nlink'] === 2 && $this->sameFile($pending, $stream)) {
                // A stopped publisher may have linked the flushed file before dropping its temporary name.
                $this->regular($path, $stream, 2);
                $this->revalidateDirectory($directory);
                $this->regular($pending, $stream, 2);
                if (! unlink($pending)) {
                    self::fail();
                }
            }
            $this->regular($path, $stream);
        } catch (\Throwable $error) {
            fclose($stream);
            throw $error;
        }

        return $stream;
    }

    /** @param resource $stream */
    private function regular(string $path, $stream, int $links = 1): void
    {
        clearstatcache(true, $path);
        $named = @lstat($path);
        $held = fstat($stream);
        if (! is_array($held) || ! is_array($named) || $held['dev'] !== $named['dev'] || $held['ino'] !== $named['ino'] ||
            ($held['mode'] & 0177777) !== 0100600 || $held['uid'] !== posix_geteuid() || $held['nlink'] !== $links ||
            $named['nlink'] !== $links || $held['size'] > 4096 || realpath($path) !== $path) {
            self::fail();
        }
    }

    /** @param resource $stream */
    private function sameFile(string $path, $stream): bool
    {
        clearstatcache(true, $path);
        $named = @lstat($path);
        $held = fstat($stream);

        return is_array($named) && is_array($held) && $named['dev'] === $held['dev'] && $named['ino'] === $held['ino'];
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
