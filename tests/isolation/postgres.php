<?php

declare(strict_types=1);

// Exercise the published endpoint used by the PHP runtime. The container's
// internal loopback may use different authentication rules.
try {
    $input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
    if (PHP_SAPI !== 'cli' || ! is_int($input['port']) || $input['port'] < 1 || $input['port'] > 65535 ||
        ! preg_match('/\Aapollo_isolation_[ab]\z/', $input['database']) ||
        ! preg_match('/\Aisolation_[ab]_runtime\z/', $input['role']) ||
        ! preg_match('/\A[a-f0-9]{64}\z/', $input['password'])) {
        throw new RuntimeException;
    }
    $pdo = new PDO('pgsql:host=127.0.0.1;port='.$input['port'].';dbname='.$input['database'].';connect_timeout=4;sslmode=disable',
        $input['role'], $input['password']);
    echo $pdo->query('SELECT operator_id FROM apollo_platform.installation_binding')->fetchColumn();
} catch (PDOException $error) {
    if (preg_match('/FATAL:\s+password authentication failed for user/', $error->getMessage())) {
        echo 'authentication_denied';
        exit(2);
    }
    exit(1);
} catch (Throwable) {
    exit(1);
}
