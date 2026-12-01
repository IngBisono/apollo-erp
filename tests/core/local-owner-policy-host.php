<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Contracts\RegisteredOwnerPolicy;
use Apollo\Platform\Owner\LocalOwnerPolicy;

if (PHP_SAPI !== 'cli' || getenv('APOLLO_OWNER_POLICY_HOST_TEST') !== 'synthetic') {
    exit(1);
}

try {
    $data = json_decode((string) fgets(STDIN, 16385), true, 8, JSON_THROW_ON_ERROR);
    $loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
    $loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');
    // OS/file reader is real; registration is an explicit double. Database
    // binding and control-plane permissions have a separate real PG suite.
    $registry = new class($data) implements OwnerPolicyRegistry
    {
        public function __construct(private readonly array $data) {}

        public function current(): RegisteredOwnerPolicy
        {
            return new RegisteredOwnerPolicy('operator-owner', $this->data['installation_id'], $this->data['principal_id'],
                $this->data['owner_reference'], $this->data['sha256'], 'e9d92662-24c0-4c5e-a4dc-42ff2aee5128');
        }
    };
    $context = LocalOwnerPolicy::forHost($registry, $data['policy_file'])->current();
    if ($context->registration->principalId !== $data['principal_id'] || $context->deliveryDirectory !== $data['delivery_directory']) {
        throw new RuntimeException;
    }
    echo "Synthetic local owner policy accepted.\n";
} catch (Throwable) {
    fwrite(STDERR, "Synthetic local owner policy unavailable.\n");
    exit(1);
}
