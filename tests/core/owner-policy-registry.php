<?php

declare(strict_types=1);

use Apollo\Platform\Contracts\OwnerPolicyRegistry;
use Apollo\Platform\Runtime\DatabaseOwnerPolicyRegistry;

if (PHP_SAPI !== 'cli' || ! preg_match('/^apollo-binding-[a-f0-9-]{36}$/D', (string) getenv('APOLLO_OWNER_REGISTRY_TEST'))) {
    exit(1);
}

try {
    $input = fgets(STDIN, 16385);
    $data = json_decode((string) $input, true, 8, JSON_THROW_ON_ERROR);
    if (! is_array($data) || $data['host'] !== '127.0.0.1' ||
        ! preg_match('/^[a-z_][a-z0-9_]{0,62}$/D', $data['database_name']) ||
        ! preg_match('/^[a-z_][a-z0-9_]{0,62}$/D', $data['role']) ||
        ! is_int($data['port']) || $data['port'] < 1 || $data['port'] > 65535) {
        throw new RuntimeException;
    }
    $loader = require dirname(__DIR__, 2).'/apps/core/vendor/autoload.php';
    $loader->addPsr4('Apollo\\Platform\\', dirname(__DIR__, 2).'/modules/Apollo/Platform/src');
    $connection = new PDO('pgsql:host=127.0.0.1;port='.$data['port'].';dbname='.$data['database_name'],
        $data['role'], $data['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $registry = new DatabaseOwnerPolicyRegistry($connection, [
        'database_name'   => $data['database_name'], 'operator_id' => $data['operator_id'],
        'installation_id' => $data['installation_id'],
    ]);
    if (! $registry instanceof OwnerPolicyRegistry) {
        throw new RuntimeException;
    }
    $owner = $registry->current();
    if (($data['action'] ?? '') === 'revalidate') {
        echo "READY\n";
        fflush(STDOUT);
        if (fgets(STDIN, 16) !== "continue\n") {
            throw new RuntimeException;
        }
        $owner = $registry->current();
    }
    echo json_encode(get_object_vars($owner), JSON_THROW_ON_ERROR)."\n";
} catch (Throwable) {
    fwrite(STDERR, "Synthetic owner registry unavailable.\n");
    exit(1);
}
