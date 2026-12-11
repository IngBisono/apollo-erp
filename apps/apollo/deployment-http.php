<?php

declare(strict_types=1);

use Apollo\Platform\Runtime\RuntimeBootstrap;
use Apollo\Platform\Runtime\RuntimeFailureResponse;
use Illuminate\Contracts\Debug\ExceptionHandler;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;

try {
    if (PHP_SAPI !== 'cli-server' || getenv('APOLLO_RUNTIME_CONTEXT') === false) {
        throw new RuntimeException;
    }
    $descriptor = json_decode((string) getenv('APOLLO_RUNTIME_CONTEXT'), true, flags: JSON_THROW_ON_ERROR);
    $instance = getenv('APOLLO_HTTP_INSTANCE');
    if ($instance === false && PHP_OS_FAMILY === 'Linux' && is_array($descriptor) &&
        ! array_key_exists('release_sha', $descriptor)) {
        // Two-account systemd units omit dynamic per-process state from ExecStart;
        // generate and retain the listener instance inside this process (ADR-0027).
        $bytes = random_bytes(16);
        $bytes[6] = chr((ord($bytes[6]) & 0x0F) | 0x40);
        $bytes[8] = chr((ord($bytes[8]) & 0x3F) | 0x80);
        $instance = vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($bytes), 4));
        putenv('APOLLO_HTTP_INSTANCE='.$instance);
    }
    if (! is_string($instance) || ! preg_match('/\A[a-f0-9-]{36}\z/', $instance)) {
        throw new RuntimeException;
    }
    header('X-Apollo-Listener: '.$instance);
    $origin = $descriptor['trusted_origin'] ?? '';
    $host = parse_url($origin, PHP_URL_HOST);
    $port = parse_url($origin, PHP_URL_PORT);
    $authority = $host.($port === null ? '' : ':'.$port);
    if (parse_url($origin, PHP_URL_SCHEME) !== 'http' || $host !== '127.0.0.1' ||
        ($_SERVER['HTTP_HOST'] ?? '') !== $authority) {
        throw new RuntimeException;
    }
    $path = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
    if (! is_string($path) || ! preg_match('~\A/api/apollo/v1/[A-Za-z0-9/_-]*\z~', $path)) {
        http_response_code(404);
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        echo '{"error":{"code":"not_found","message":"Recurso no encontrado."}}';
        exit;
    }
    // Aureus trusts proxies by default. This direct loopback-only listener has
    // no trusted reverse proxy: discard forwarding claims before Request::capture.
    foreach (array_keys($_SERVER) as $key) {
        if ($key === 'HTTP_FORWARDED' || str_starts_with($key, 'HTTP_X_FORWARDED_')) {
            unset($_SERVER[$key]);
        }
    }
    // API-only listener: unauthenticated navigation must not try an upstream
    // HTML login redirect (whose panel is intentionally not installed here).
    $_SERVER['HTTP_ACCEPT'] = 'application/json';
    $app = require __DIR__.'/bootstrap.php';
    if (! $app->bound(RuntimeBootstrap::class)) {
        throw new RuntimeException;
    }
    $request = Request::capture();
    $kernel = $app->make(Kernel::class);
    $response = $kernel->handle($request);
    if ($response->getStatusCode() >= 500) {
        // Bootstrap can fail before route/global boundaries run. Upstream's
        // preview exception renderer must not publish SQL, class or file data.
        $response = RuntimeFailureResponse::sanitize($response);
    }
    $response->headers->set('Cache-Control', 'no-store, private');
    $response->headers->set('X-Content-Type-Options', 'nosniff');
    $response->headers->set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    $response->send();
    $kernel->terminate($request, $response);
} catch (Throwable $error) {
    if (headers_sent()) {
        // A termination failure cannot replace or append to a sent API body.
        $app->make(ExceptionHandler::class)->report($error);
        exit;
    }
    http_response_code(503);
    header('Content-Type: application/json');
    header('Cache-Control: no-store');
    echo '{"error":{"code":"service_unavailable","message":"El servicio no está disponible temporalmente."}}';
}
