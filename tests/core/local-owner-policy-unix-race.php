<?php

declare(strict_types=1);

namespace Apollo\Platform\Owner;

use Closure;
use RuntimeException;

// Inject an event at the real descriptor boundary, not substitute stat values.
function fstat($stream): array|false
{
    $snapshot = \fstat($stream);
    $uri = stream_get_meta_data($stream)['uri'];
    if ($uri === ($GLOBALS['policyRaceFile'] ?? null) && ($GLOBALS['policyRaceMutation'] ?? null) instanceof Closure) {
        $mutation = $GLOBALS['policyRaceMutation'];
        $GLOBALS['policyRaceMutation'] = null;
        $GLOBALS['policyRaceMutationRan'] = false;
        $mutation();
        $GLOBALS['policyRaceMutationRan'] = true;
    }

    return $snapshot;
}

if (PHP_SAPI !== 'cli' || PHP_OS_FAMILY !== 'Linux' || ! function_exists('posix_geteuid')) {
    throw new RuntimeException('Linux host required for policy race verification.');
}
require dirname(__DIR__, 2).'/modules/Apollo/Platform/src/Owner/NativeOwnerPolicyReader.php';
require dirname(__DIR__, 2).'/modules/Apollo/Platform/src/Owner/UnixOwnerPolicyReader.php';

function raceExpect(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Synthetic policy race verification failed.');
    }
}

$parent = realpath(sys_get_temp_dir());
$root = $parent.'/apollo-owner-race-'.bin2hex(random_bytes(12));
$sibling = $parent.'/apollo-owner-sibling-'.bin2hex(random_bytes(12));
$file = $root.'/owner-policy.json';
$GLOBALS['policyRaceFile'] = $file;
raceExpect(mkdir($root, 0700));
try {
    raceExpect(mkdir($root.'/delivery', 0700));
    $bytes = "{\"synthetic\":true}\n";
    raceExpect(file_put_contents($file, $bytes) === strlen($bytes));
    raceExpect(chmod($file, 0600));
    $reader = new UnixOwnerPolicyReader;
    $principal = 'unix:'.posix_geteuid();
    raceExpect($reader->read($principal, $file)['policy_bytes'] === $bytes);

    $GLOBALS['policyRaceMutation'] = function () use ($parent, $sibling): void {
        clearstatcache(true, $parent);
        $before = lstat($parent);
        // Cross filesystem timestamp resolution before changing our own sibling.
        usleep(1100000);
        raceExpect(mkdir($sibling, 0700));
        clearstatcache(true, $parent);
        $after = lstat($parent);
        raceExpect($before['ino'] === $after['ino'] && $before['mode'] === $after['mode']);
        raceExpect($before['nlink'] !== $after['nlink'] || $before['size'] !== $after['size'] ||
            $before['mtime'] !== $after['mtime'] || $before['ctime'] !== $after['ctime']);
    };
    raceExpect($reader->read($principal, $file)['policy_bytes'] === $bytes);
    raceExpect($GLOBALS['policyRaceMutation'] === null && $GLOBALS['policyRaceMutationRan']);

    foreach (['permissions', 'directory-permissions', 'contents', 'timestamp', 'hardlink', 'replacement'] as $change) {
        $GLOBALS['policyRaceMutation'] = function () use ($change, $file, $bytes, $root): void {
            match ($change) {
                'permissions'           => raceExpect(chmod($file, 0644)),
                'directory-permissions' => raceExpect(chmod($root, 0755)),
                'contents'              => raceExpect(file_put_contents($file, 'changed', FILE_APPEND) === 7),
                'timestamp'             => raceExpect(touch($file, time() + 2)),
                'hardlink'              => raceExpect(link($file, $file.'.link')),
                'replacement'           => (function () use ($file, $bytes): void {
                    raceExpect(rename($file, $file.'.saved'));
                    raceExpect(file_put_contents($file, $bytes) === strlen($bytes));
                    raceExpect(chmod($file, 0600));
                })(),
            };
        };
        $denied = false;
        try {
            $reader->read($principal, $file);
        } catch (RuntimeException $error) {
            raceExpect($error->getMessage() === 'Native owner policy unavailable.');
            $denied = true;
        }
        raceExpect($denied && $GLOBALS['policyRaceMutation'] === null && $GLOBALS['policyRaceMutationRan']);
        if (file_exists($file.'.saved')) {
            raceExpect(unlink($file));
            raceExpect(rename($file.'.saved', $file));
        }
        raceExpect(file_put_contents($file, $bytes) === strlen($bytes));
        raceExpect(chmod($file, 0600));
        raceExpect(chmod($root, 0700));
        if (file_exists($file.'.link')) {
            raceExpect(unlink($file.'.link'));
        }
        raceExpect($reader->read($principal, $file)['policy_bytes'] === $bytes);
    }
    echo "Apollo Unix policy sibling churn and integrity verified\n";
} finally {
    $GLOBALS['policyRaceMutation'] = null;
    // Only exact paths created by this test; never recursively remove /tmp.
    foreach ([$file, $file.'.saved', $file.'.link'] as $ownedFile) {
        if (file_exists($ownedFile)) {
            raceExpect(unlink($ownedFile));
        }
    }
    raceExpect(rmdir($root.'/delivery'));
    raceExpect(rmdir($root));
    if (is_dir($sibling)) {
        raceExpect(rmdir($sibling));
    }
}
