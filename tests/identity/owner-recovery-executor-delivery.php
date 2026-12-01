<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\LocalOwnerPolicyAuthority;
use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\RegisteredOwnerPolicy;
use Apollo\Platform\Contracts\VerifiedLocalOwnerPolicy;
use Apollo\Platform\Owner\LocalOwnerPolicy;
use Apollo\Platform\OwnerDelivery\OwnerRecoveryDelivery;
use Apollo\Platform\OwnerDelivery\WindowsDeliveryFile;

// Direct real-host filesystem proof. The registry double is explicit; the
// separate composition test must supply DatabaseOwnerPolicyRegistry and PDO.
$root = dirname(__DIR__, 2);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
function demand(bool $value): void
{
    if (! $value) {
        throw new RuntimeException('Synthetic delivery assertion failed.');
    }
}
$input = json_decode(stream_get_contents(STDIN, 16385), true, 8, JSON_THROW_ON_ERROR);
$registry = new class($input) implements OwnerPolicyRegistry
{
    public function __construct(private array $input) {}

    public function current(): RegisteredOwnerPolicy
    {
        return new RegisteredOwnerPolicy(...$this->input['registration']);
    }
};
$authority = LocalOwnerPolicy::forHost($registry, $input['policy']);
$delivery = new OwnerRecoveryDelivery($authority);
$operation = '77777777-7777-4777-8777-777777777777';
$receipt = ['user_id'     => 11, 'revision' => 1, 'expires_at' => gmdate('Y-m-d\TH:i:s', time() + 300).'.000000Z',
    'authorization_token' => bin2hex(random_bytes(32)), 'replayed' => false];
$delivery->publish($operation, $receipt);
demand($delivery->take($operation)['authorization_token'] === $receipt['authorization_token']);
try {
    $delivery->take($operation);
    throw new LogicException;
} catch (RuntimeException) {
}
// Replay must never recreate the vanished artifact or disclose a second token.
$delivery->publish($operation, [...$receipt, 'authorization_token' => null, 'replayed' => true]);
demand(! file_exists($authority->current()->deliveryDirectory.'/'.$operation.'.grant'));
$delivery->publish($operation, $receipt);
try {
    $delivery->publish($operation, [...$receipt, 'authorization_token' => str_repeat('a', 64)]);
    throw new LogicException;
} catch (RuntimeException) {
}
$retryAuthority = new class($authority) implements LocalOwnerPolicyAuthority
{
    private int $calls = 0;

    public function __construct(private LocalOwnerPolicyAuthority $inner) {}

    public function current(): VerifiedLocalOwnerPolicy
    {
        if (++$this->calls === 4) {
            throw new RuntimeException('SYNTHETIC-TRANSIENT-AUTHORITY');
        }

        return $this->inner->current();
    }
};
$retryable = new OwnerRecoveryDelivery($retryAuthority);
try {
    $retryable->take($operation);
    throw new LogicException;
} catch (RuntimeException) {
}
if (PHP_OS_FAMILY === 'Windows') {
    $contender = new WindowsDeliveryFile($authority, $authority->current());
    $winner = null;
    try {
        // Pause the first take after reading, while the second validates and claims.
        $contender->take($operation, function (string $bytes) use ($retryable, $operation, &$winner): array {
            $winner = $retryable->take($operation);

            return json_decode($bytes, true, 8, JSON_THROW_ON_ERROR);
        });
        throw new LogicException;
    } catch (RuntimeException) {
    }
    demand($winner !== null && $winner['authorization_token'] === $receipt['authorization_token']);
} else {
    demand($retryable->take($operation)['authorization_token'] === $receipt['authorization_token']);
}
try {
    $delivery->publish($operation, [...$receipt, 'expires_at' => '2000-01-01T00:00:00.000000Z']);
    throw new LogicException;
} catch (RuntimeException) {
}
// Inability to revalidate the destination must precede any write/consumption.
$denied = new class implements LocalOwnerPolicyAuthority
{
    public function current(): VerifiedLocalOwnerPolicy
    {
        throw new RuntimeException('SYNTHETIC-PRIVATE-DIAGNOSTIC');
    }
};
try {
    (new OwnerRecoveryDelivery($denied))->publish($operation, $receipt);
    throw new LogicException;
} catch (RuntimeException $error) {
    demand($error->getMessage() === 'Private owner delivery unavailable.' && $error->getPrevious() === null);
}
demand($delivery->cleanup() === 0);
$expiryOperation = '88888888-8888-4888-8888-888888888888';
$liveOperation = '99999999-9999-4999-8999-999999999999';
$delivery->publish($expiryOperation, $receipt);
$delivery->publish($liveOperation, $receipt);
// Own synthetic artifact models a grant left across its expiry. Production
// publication never accepts a past date and cleanup does not revoke the MFA fence.
$expiredPath = $authority->current()->deliveryDirectory.'/'.$expiryOperation.'.grant';
$expired = json_decode(file_get_contents($expiredPath), true, 8, JSON_THROW_ON_ERROR);
$expired['expires_at'] = '2000-01-01T00:00:00.000000Z';
file_put_contents($expiredPath, json_encode($expired, JSON_THROW_ON_ERROR));
$renamed = $authority->current()->deliveryDirectory.'/77777777-7777-4777-8777-777777777777.grant';
demand(rename($expiredPath, $renamed));
try {
    $delivery->cleanup();
    throw new LogicException;
} catch (RuntimeException) {
}
demand(is_file($renamed) && rename($renamed, $expiredPath));
demand($delivery->cleanup() === 1);
demand(! file_exists($expiredPath));
demand($delivery->take($liveOperation)['authorization_token'] === $receipt['authorization_token']);
demand($delivery->cleanup() === 0);
echo "Apollo owner private delivery host verified\n";
