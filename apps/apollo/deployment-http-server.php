<?php

declare(strict_types=1);

// Fixed CLI launcher for two-account systemd HTTP units (ADR-0027):
// generate APOLLO_HTTP_INSTANCE once per start before php -S serves requests.
if (PHP_SAPI !== 'cli' || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
    fwrite(STDERR, "Deployment HTTP server unavailable.\n");
    exit(1);
}

try {
    $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, flags: JSON_THROW_ON_ERROR);
    if (! is_array($descriptor)) {
        throw new RuntimeException;
    }
    $origin = $descriptor['trusted_origin'] ?? '';
    if (! is_string($origin)) {
        throw new RuntimeException;
    }
    $scheme = parse_url($origin, PHP_URL_SCHEME);
    $host = parse_url($origin, PHP_URL_HOST);
    $port = parse_url($origin, PHP_URL_PORT);
    if ($scheme !== 'http' || $host !== '127.0.0.1' || ! is_int($port) || $port < 1 || $port > 65535) {
        throw new RuntimeException;
    }

    $instance = getenv('APOLLO_HTTP_INSTANCE');
    if ($instance === false) {
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0F) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3F) | 0x80);
        $instance = vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
    }
    if (! is_string($instance) || ! preg_match('/\A[a-f0-9-]{36}\z/', $instance)) {
        throw new RuntimeException;
    }

    $environment = getenv();
    $environment['APOLLO_HTTP_INSTANCE'] = $instance;
    $arguments = [
        '-d', 'display_errors=0',
        '-d', 'log_errors=0',
        '-S', '127.0.0.1:'.$port,
        '-t', __DIR__,
        __DIR__.'/deployment-router.php',
    ];

    if (function_exists('pcntl_exec')) {
        pcntl_exec(PHP_BINARY, $arguments, $environment);
        throw new RuntimeException;
    }

    $process = proc_open(
        [PHP_BINARY, ...$arguments],
        [0 => STDIN, 1 => STDOUT, 2 => STDERR],
        $pipes,
        null,
        $environment,
    );
    if (! is_resource($process)) {
        throw new RuntimeException;
    }
    exit(proc_close($process));
} catch (Throwable) {
    fwrite(STDERR, "Deployment HTTP server unavailable.\n");
    exit(1);
}
