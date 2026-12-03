<?php

declare(strict_types=1);

namespace Apollo\Platform\Runtime;

use RuntimeException;

final class ExecutableCache
{
    public const FILES = [
        'getCachedConfigPath'   => 'config.php',
        'getCachedPackagesPath' => 'packages.php',
        'getCachedServicesPath' => 'services.php',
        'getCachedRoutesPath'   => 'routes-v7.php',
        'getCachedEventsPath'   => 'events.php',
    ];

    public static function assertComplete(string $root): void
    {
        clearstatcache(true);
        $directory = $root.'/bootstrap-cache';
        $runtime = @lstat($root);
        $cache = @lstat($directory);
        if (! is_array($runtime) || ! is_array($cache) || realpath($directory) !== $directory ||
            ($runtime['mode'] & 0177777) !== 0040750 || ($cache['mode'] & 0177777) !== 0040750 ||
            $runtime['uid'] !== $cache['uid'] || $runtime['gid'] !== $cache['gid']) {
            self::fail();
        }
        foreach (self::FILES as $name) {
            $path = $directory.'/'.$name;
            $info = @lstat($path);
            if (! is_array($info) || ($info['mode'] & 0177777) !== 0100640 ||
                $info['nlink'] !== 1 || $info['uid'] !== $cache['uid'] || $info['gid'] !== $cache['gid']) {
                self::fail();
            }
        }
    }

    private static function fail(): never
    {
        throw new RuntimeException('Deployment executable cache unavailable.');
    }
}
