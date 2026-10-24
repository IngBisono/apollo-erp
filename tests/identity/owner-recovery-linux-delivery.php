<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\RegisteredOwnerPolicy;
use Apollo\Platform\Owner\LocalOwnerPolicy;
use Apollo\Platform\OwnerDelivery\OwnerRecoveryDelivery;

ini_set('display_errors', '0');
ini_set('log_errors', '0');
$stage = 'setup';
$directory = null;
$root = dirname(__DIR__, 2);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
function requireDelivery(bool $condition): void
{
    if (! $condition) {
        throw new RuntimeException('Synthetic Linux delivery assertion failed.');
    }
}
function deniedDelivery(callable $operation): void
{
    try {
        $operation();
    } catch (RuntimeException $error) {
        requireDelivery($error->getMessage() === 'Private owner delivery unavailable.' && $error->getPrevious() === null);

        return;
    }
    throw new RuntimeException('Expected Linux delivery refusal.');
}
try {
    requireDelivery(PHP_OS_FAMILY === 'Linux' && posix_geteuid() !== 0);
    $parent = realpath(sys_get_temp_dir());
    requireDelivery($parent === '/tmp');
    $directory = $parent.'/apollo-owner-delivery-'.bin2hex(random_bytes(16));
    requireDelivery(mkdir($directory, 0700));
    $marker = bin2hex(random_bytes(16));
    file_put_contents($directory.'/.fixture-owner', $marker);
    $deliveryDirectory = $directory.'/delivery';
    requireDelivery(mkdir($deliveryDirectory, 0700));
    $policyFile = $directory.'/owner-policy.json';
    $installation = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    $policy = ['schema_version' => 1, 'operator_id' => 'operator-owner', 'installation_id' => $installation,
        'principal_id'          => 'unix:'.posix_geteuid(), 'owner_reference' => 'SYNTHETIC-LINUX-OWNER'];
    file_put_contents($policyFile, json_encode($policy, JSON_THROW_ON_ERROR));
    chmod($policyFile, 0600);
    $registration = new RegisteredOwnerPolicy($policy['operator_id'], $installation, $policy['principal_id'],
        $policy['owner_reference'], hash_file('sha256', $policyFile), 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
    $registry = new class($registration) implements OwnerPolicyRegistry
    {
        public function __construct(public RegisteredOwnerPolicy $registration) {}

        public function current(): RegisteredOwnerPolicy
        {
            return $this->registration;
        }
    };
    $authority = LocalOwnerPolicy::forHost($registry, $policyFile);
    $delivery = new OwnerRecoveryDelivery($authority);
    $receipt = ['user_id'     => 11, 'revision' => 1, 'expires_at' => gmdate('Y-m-d\TH:i:s', time() + 300).'.000000Z',
        'authorization_token' => bin2hex(random_bytes(32)), 'replayed' => false];
    $operation = '77777777-7777-4777-8777-777777777777';
    $path = $deliveryDirectory.'/'.$operation.'.grant';
    $stage = 'positive';
    $delivery->publish($operation, $receipt);
    clearstatcache(true, $path);
    requireDelivery((fileperms($path) & 07777) === 0600 && fileowner($path) === posix_geteuid());
    deniedDelivery(fn () => $delivery->publish($operation, $receipt));
    requireDelivery($delivery->take($operation)['authorization_token'] === $receipt['authorization_token']);
    deniedDelivery(fn () => $delivery->take($operation));
    $delivery->publish($operation, [...$receipt, 'authorization_token' => null, 'replayed' => true]);
    requireDelivery(! file_exists($path));
    deniedDelivery(fn () => $delivery->publish($operation, [...$receipt, 'expires_at' => '2000-01-01T00:00:00.000000Z']));

    $stage = 'authority';
    $registry->registration = new RegisteredOwnerPolicy($registration->operatorId, $installation, 'unix:0',
        $registration->ownerReference, $registration->policySha256, $registration->registrationId);
    deniedDelivery(fn () => $delivery->publish($operation, $receipt));
    $registry->registration = $registration;
    foreach ([$directory, $deliveryDirectory, $policyFile] as $target) {
        chmod($target, is_dir($target) ? 0755 : 0644);
        try {
            deniedDelivery(fn () => $delivery->publish($operation, $receipt));
        } finally {
            chmod($target, is_dir($target) ? 0700 : 0600);
        }
        requireDelivery(! file_exists($path));
    }
    $delivery->publish($operation, $receipt);
    $original = file_get_contents($path);
    $stage = 'artifact-mode';
    chmod($path, 0644);
    try {
        deniedDelivery(fn () => $delivery->take($operation));
    } finally {
        chmod($path, 0600);
    }
    requireDelivery(file_get_contents($path) === $original);
    $stage = 'hardlink';
    $alias = $directory.'/alias';
    requireDelivery(link($path, $alias));
    try {
        deniedDelivery(fn () => $delivery->take($operation));
    } finally {
        unlink($alias);
    }
    requireDelivery(file_get_contents($path) === $original);
    $stage = 'lock';
    $held = fopen($path, 'r+b');
    requireDelivery(is_resource($held) && flock($held, LOCK_EX | LOCK_NB));
    try {
        deniedDelivery(fn () => $delivery->take($operation));
    } finally {
        fclose($held);
    }
    requireDelivery($delivery->take($operation)['authorization_token'] === $receipt['authorization_token']);

    $neighbor = $directory.'/neighbor';
    file_put_contents($neighbor, 'synthetic-neighbor');
    chmod($neighbor, 0600);
    $stage = 'symlink';
    requireDelivery(symlink($neighbor, $path));
    try {
        deniedDelivery(fn () => $delivery->take($operation));
    } finally {
        unlink($path);
    }
    requireDelivery(file_get_contents($neighbor) === 'synthetic-neighbor');
    $stage = 'fifo';
    requireDelivery(posix_mkfifo($path, 0600));
    try {
        deniedDelivery(fn () => $delivery->take($operation));
    } finally {
        unlink($path);
    }
    $stage = 'invalid-artifact';
    file_put_contents($path, '{');
    chmod($path, 0600);
    deniedDelivery(fn () => $delivery->take($operation));
    requireDelivery(file_get_contents($path) === '{');
    unlink($path);
    $stage = 'unknown-cleanup-entry';
    $unknown = $deliveryDirectory.'/unexpected';
    file_put_contents($unknown, 'synthetic-neighbor');
    chmod($unknown, 0600);
    try {
        deniedDelivery(fn () => $delivery->cleanup());
        requireDelivery(file_get_contents($unknown) === 'synthetic-neighbor');
    } finally {
        unlink($unknown);
    }
    $stage = 'expiry';
    $live = '99999999-9999-4999-8999-999999999999';
    $delivery->publish($operation, $receipt);
    $delivery->publish($live, $receipt);
    $expired = json_decode(file_get_contents($path), true, 8, JSON_THROW_ON_ERROR);
    $expired['expires_at'] = '2000-01-01T00:00:00.000000Z';
    file_put_contents($path, json_encode($expired, JSON_THROW_ON_ERROR));
    deniedDelivery(fn () => $delivery->take($operation));
    requireDelivery($delivery->cleanup() === 1 && ! file_exists($path));
    requireDelivery($delivery->take($live)['authorization_token'] === $receipt['authorization_token']);
    requireDelivery($delivery->cleanup() === 0 && file_get_contents($neighbor) === 'synthetic-neighbor');
    $stage = 'complete';
} catch (Throwable) {
    // Finite stage only: no token, receipt, policy bytes or diagnostic traces.
    fwrite(STDERR, 'Linux delivery refused at '.$stage."\n");
} finally {
    if ($directory !== null) {
        requireDelivery(dirname($directory) === '/tmp' && realpath($directory) === $directory && ! is_link($directory) &&
            file_get_contents($directory.'/.fixture-owner') === $marker);
        // Unlink only names in this freshly-created, marked fixture; never recurse.
        foreach (scandir($directory.'/delivery') as $name) {
            if ($name === '.' || $name === '..') {
                continue;
            }
            requireDelivery((bool) preg_match('/^[a-f0-9-]{36}\.grant$/D', $name));
            unlink($directory.'/delivery/'.$name);
        }
        rmdir($directory.'/delivery');
        foreach (['owner-policy.json', 'neighbor', 'alias', '.fixture-owner'] as $name) {
            if (file_exists($directory.'/'.$name) || is_link($directory.'/'.$name)) {
                unlink($directory.'/'.$name);
            }
        }
        requireDelivery(rmdir($directory));
    }
}
if ($stage !== 'complete') {
    exit(1);
}
echo "Apollo owner private delivery Linux verified\n";
