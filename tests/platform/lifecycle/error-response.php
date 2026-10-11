<?php

declare(strict_types=1);

use Apollo\Platform\Runtime\RuntimeFailureResponse;
use Illuminate\Http\JsonResponse;

$root = dirname(__DIR__, 3);
$loader = require $root.'/apps/core/vendor/autoload.php';
$loader->addPsr4('Apollo\\Platform\\', $root.'/modules/Apollo/Platform/src');
$trace = '85adb49c-a391-4b71-b14a-aea0c2ca87f2';
$response = new JsonResponse(['error' => ['code' => 'server_error', 'message' => 'SYNTHETIC-PRIVATE'],
    'exception'                       => 'SYNTHETIC-CLASS', 'password' => 'SYNTHETIC-PASSWORD'], 500);
$response->headers->set('X-Apollo-Trace', $trace);
$response->headers->set('X-Debug-Private', 'SYNTHETIC-PASSWORD');
$failure = RuntimeFailureResponse::sanitize($response);
if ($failure->getData(true) !== ['error' => ['code' => 'server_error', 'message' => 'No fue posible completar la solicitud.']] ||
    $failure->headers->get('X-Apollo-Trace') !== $trace || $failure->headers->has('X-Debug-Private') ||
    str_contains((string) $failure->getContent(), 'SYNTHETIC')) {
    throw new RuntimeException('Finite runtime error contract failed.');
}
foreach (['SYNTHETIC-PERSON@example.invalid', '85ADB49C-A391-4B71-B14A-AEA0C2CA87F2', 'invalid'] as $value) {
    $response->headers->set('X-Apollo-Trace', $value);
    if (RuntimeFailureResponse::sanitize($response)->headers->has('X-Apollo-Trace')) {
        throw new RuntimeException('Invalid trace cannot be forwarded.');
    }
}
$unavailable = RuntimeFailureResponse::sanitize(new JsonResponse(['private' => 'SYNTHETIC'], 503));
if ($unavailable->getData(true) !== ['error' => ['code' => 'service_unavailable', 'message' => 'El servicio no está disponible temporalmente.']] ||
    $unavailable->headers->has('X-Apollo-Trace')) {
    throw new RuntimeException('Bootstrap runtime error contract failed.');
}
echo "Finite runtime response and safe correlation verified\n";
