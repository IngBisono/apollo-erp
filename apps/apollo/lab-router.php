<?php

declare(strict_types=1);
use Illuminate\Http\Request;

// A dedicated local entry point: never dispatch to the upstream HTTP kernel or serve files.
if (PHP_SAPI !== 'cli-server' || getenv('APOLLO_LAB_ENABLED') !== '1' || getenv('APP_ENV') !== 'testing') {
    http_response_code(404);
    exit;
}
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 4096) {
    http_response_code(413);
    header('Content-Type: application/json');
    echo '{"error":{"message":"Solicitud demasiado grande."}}';
    exit;
}
try {
    $handler = require __DIR__.'/lab-bootstrap.php';
    $handler->handle(Request::capture())->send();
} catch (Throwable $exception) {
    error_log('Apollo lab bootstrap failed: '.$exception::class);
    http_response_code(503);
    header('Content-Type: application/json');
    echo '{"error":{"message":"Laboratorio no disponible."}}';
}
