<?php

declare(strict_types=1);

namespace Apollo\Platform\Owner;

use RuntimeException;
use Throwable;

final class UnixOwnerPolicyReader implements NativeOwnerPolicyReader
{
    public function read(string $principalId, string $absolutePolicyFile): array
    {
        $opened = [];
        try {
            if (PHP_SAPI !== 'cli' || PHP_OS_FAMILY !== 'Linux' || ! function_exists('posix_geteuid') ||
                $principalId !== 'unix:'.posix_geteuid() || ! str_starts_with($absolutePolicyFile, '/') ||
                str_contains($absolutePolicyFile, '\\') || preg_match('/[\x00-\x1f\x7f]/', $absolutePolicyFile) ||
                basename($absolutePolicyFile) !== 'owner-policy.json') {
                self::fail();
            }
            $parts = explode('/', substr($absolutePolicyFile, 1));
            if (count($parts) < 2 || array_intersect($parts, ['', '.', '..']) !== []) {
                self::fail();
            }
            $root = dirname($absolutePolicyFile);
            $uid = posix_geteuid();
            $path = '';
            $directories = ['/'];
            foreach (array_slice($parts, 0, -1) as $part) {
                $path .= '/'.$part;
                $directories[] = $path;
            }
            foreach ($directories as $directory) {
                $entry = $this->open($directory, true);
                $opened[] = $entry;
                $stat = $entry['stat'];
                if (! in_array($stat['uid'], [0, $uid], true) ||
                    (($stat['mode'] & 0022) !== 0 && ! ($stat['uid'] === 0 && ($stat['mode'] & 01000) !== 0))) {
                    self::fail();
                }
                if ($directory === $root && ($stat['uid'] !== $uid || ($stat['mode'] & 07777) !== 0700)) {
                    self::fail();
                }
            }
            $delivery = $root.'/delivery';
            $entry = $this->open($delivery, true);
            $opened[] = $entry;
            if ($entry['stat']['uid'] !== $uid || ($entry['stat']['mode'] & 07777) !== 0700) {
                self::fail();
            }
            $entry = $this->open($absolutePolicyFile, false);
            $opened[] = $entry;
            if ($entry['stat']['uid'] !== $uid || ($entry['stat']['mode'] & 07777) !== 0600 ||
                $entry['stat']['nlink'] !== 1 || $entry['stat']['size'] < 1 || $entry['stat']['size'] > 16384) {
                self::fail();
            }
            $bytes = stream_get_contents($entry['stream'], 16385);
            if (! is_string($bytes) || strlen($bytes) !== $entry['stat']['size'] || ! feof($entry['stream'])) {
                self::fail();
            }
            // PHP does not expose openat/O_NOFOLLOW here. Recheck held descriptor
            // identity and the protected hierarchy; same UID/root remain trusted.
            foreach ($opened as $held) {
                clearstatcache(true, $held['path']);
                $now = @lstat($held['path']);
                $descriptor = fstat($held['stream']);
                if (! is_array($now) || ! is_array($descriptor) || ! $this->same($held['stat'], $descriptor) ||
                    ! $this->same($descriptor, $now) || realpath($held['path']) !== $held['path']) {
                    self::fail();
                }
            }

            return ['principal_id'   => $principalId, 'policy_file' => $absolutePolicyFile,
                'delivery_directory' => $delivery, 'policy_bytes' => $bytes];
        } catch (Throwable) {
            self::fail();
        } finally {
            foreach (array_reverse($opened) as $entry) {
                fclose($entry['stream']);
            }
        }
    }

    /** @return array{path: string, stream: resource, stat: array<string|int, int>} */
    private function open(string $path, bool $directory): array
    {
        clearstatcache(true, $path);
        $before = @lstat($path);
        $type = $directory ? 0040000 : 0100000;
        if (! is_array($before) || ($before['mode'] & 0170000) !== $type || realpath($path) !== $path) {
            self::fail();
        }
        $stream = @fopen($path, 'rb');
        if (! is_resource($stream)) {
            self::fail();
        }
        $after = fstat($stream);
        if (! is_array($after) || ! $this->same($before, $after)) {
            fclose($stream);
            self::fail();
        }

        return ['path' => $path, 'stream' => $stream, 'stat' => $after];
    }

    /** @param array<string|int, int> $a
     * @param  array<string|int, int>  $b
     */
    private function same(array $a, array $b): bool
    {
        $fields = ['dev', 'ino', 'mode', 'uid', 'gid'];
        // Unrelated siblings legitimately change directory timestamps, size and
        // link count. File contents and its single-link guarantee remain strict.
        if (($a['mode'] & 0170000) === 0100000) {
            $fields = [...$fields, 'nlink', 'size', 'mtime', 'ctime'];
        }
        foreach ($fields as $field) {
            if ($a[$field] !== $b[$field]) {
                return false;
            }
        }

        return true;
    }

    private static function fail(): never
    {
        throw new RuntimeException('Native owner policy unavailable.');
    }
}
